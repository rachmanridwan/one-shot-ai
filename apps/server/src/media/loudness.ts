import { execFile } from "node:child_process";
import { EXPORT_TARGET_LUFS, type RenderLoudness } from "@cg/shared";
import { RenderInternals } from "@remotion/renderer";

/**
 * Loudness levelling for exports.
 *
 * Videos are scored by the platform against a loudness target, and a music bed plus a voice
 * rarely lands on it by chance. Two passes of ffmpeg's EBU R128 `loudnorm`: the first measures,
 * the second applies the exact gain with the video stream copied untouched. Free (local CPU).
 * Any problem, or a video with no sound, keeps the original file and says why.
 */

const TRUE_PEAK_DB = -1;
const LOUDNESS_RANGE = 11;
const FFMPEG_TIMEOUT_MS = 5 * 60_000;

/** The ffmpeg that ships with Remotion, so no separate install is needed in the container. */
export function ffmpegPath(): string {
  return RenderInternals.getExecutablePath({
    type: "ffmpeg",
    indent: false,
    logLevel: "error",
    binariesDirectory: null,
  });
}

export interface LoudnormMeasurement {
  inputI: number;
  inputTp: number;
  inputLra: number;
  inputThresh: number;
  targetOffset: number;
  /** Present in the second pass: how loud the result is. */
  outputI: number | null;
}

/** Reads the JSON block `loudnorm` prints at the end of its log. Null when there is none. */
export function parseLoudnormJson(log: string): LoudnormMeasurement | null {
  const end = log.lastIndexOf("}");
  const start = end >= 0 ? log.lastIndexOf("{", end) : -1;
  if (start < 0) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(log.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const num = (key: string): number => Number(raw[key]);
  const measurement: LoudnormMeasurement = {
    inputI: num("input_i"),
    inputTp: num("input_tp"),
    inputLra: num("input_lra"),
    inputThresh: num("input_thresh"),
    targetOffset: num("target_offset"),
    outputI: raw.output_i === undefined ? null : num("output_i"),
  };
  // "-inf" (silence) and missing keys both come out as non-finite numbers.
  return Number.isFinite(measurement.inputI) &&
    Number.isFinite(measurement.inputTp) &&
    Number.isFinite(measurement.inputLra) &&
    Number.isFinite(measurement.inputThresh) &&
    Number.isFinite(measurement.targetOffset)
    ? measurement
    : null;
}

function runFfmpeg(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      ffmpegPath(),
      ["-hide_banner", "-nostats", "-y", ...args],
      { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (error, _stdout, stderr) => {
        if (error) reject(new Error(`ffmpeg failed: ${String(stderr).slice(-400) || error.message}`));
        else resolve(String(stderr));
      },
    );
  });
}

/**
 * Writes a levelled copy of `inputPath` to `outputPath`. When it returns `normalized: false`
 * nothing was written to `outputPath` and the caller keeps using the input.
 */
export async function normaliseLoudness(
  inputPath: string,
  outputPath: string,
  options: { audioBitrate: string; targetLufs?: number },
): Promise<RenderLoudness> {
  const target = options.targetLufs ?? EXPORT_TARGET_LUFS;
  const base = `I=${target}:TP=${TRUE_PEAK_DB}:LRA=${LOUDNESS_RANGE}`;
  const skipped = (reason: string, inputLufs: number | null = null): RenderLoudness => ({
    normalized: false,
    inputLufs,
    outputLufs: null,
    reason,
  });

  let measured: LoudnormMeasurement | null;
  try {
    const log = await runFfmpeg(["-i", inputPath, "-vn", "-af", `loudnorm=${base}:print_format=json`, "-f", "null", "-"]);
    measured = parseLoudnormJson(log);
  } catch {
    // No audio stream is the usual cause: a video made only of silent stills.
    return skipped("the video has no sound");
  }
  if (!measured) return skipped("the video is silent");

  try {
    const log = await runFfmpeg([
      "-i", inputPath,
      "-map", "0:v", "-map", "0:a",
      "-c:v", "copy",
      "-af",
      `loudnorm=${base}:measured_I=${measured.inputI}:measured_TP=${measured.inputTp}:measured_LRA=${measured.inputLra}` +
        `:measured_thresh=${measured.inputThresh}:offset=${measured.targetOffset}:linear=true:print_format=json`,
      "-c:a", "aac", "-b:a", options.audioBitrate, "-ar", "48000",
      "-movflags", "+faststart",
      outputPath,
    ]);
    const after = parseLoudnormJson(log);
    return {
      normalized: true,
      inputLufs: round1(measured.inputI),
      outputLufs: after?.outputI != null && Number.isFinite(after.outputI) ? round1(after.outputI) : null,
      reason: null,
    };
  } catch (error) {
    return skipped(error instanceof Error ? error.message : "levelling failed", round1(measured.inputI));
  }
}

const round1 = (value: number) => Math.round(value * 10) / 10;
