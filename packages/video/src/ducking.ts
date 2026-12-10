import type { VideoProps } from "@cg/shared";
import { sceneOffsets } from "./timing";

/**
 * Music ducking.
 *
 * The music bed plays at the project's mix level while nobody speaks and drops to a fraction
 * of it under speech, so a voice is never fighting the music. Pure frame math with no React
 * or Remotion import, so the same numbers drive the browser preview, the export and the tests.
 */

/** How much of the mix level is left under speech. */
export const DUCK_LEVEL = 0.35;
/** Seconds to fall to the ducked level before speech starts. */
export const DUCK_ATTACK_SECONDS = 0.15;
/** Seconds to come back up after speech ends. */
export const DUCK_RELEASE_SECONDS = 0.5;
/** Pauses shorter than this inside speech do not let the music swell back. */
export const DUCK_MERGE_GAP_SECONDS = 0.45;

export type FrameRange = readonly [startFrame: number, endFrame: number];

type DuckInput = Pick<VideoProps, "scenes" | "format">;

/**
 * Where someone speaks, in composition frames: the spoken words of a voiced scene (or the
 * whole scene when its voice has no word timings), and the whole of a talking clip. Close
 * ranges are merged, so the music does not pump between words.
 */
export function speechRanges(props: DuckInput): FrameRange[] {
  const { fps } = props.format;
  const offsets = sceneOffsets(props);
  const raw: Array<[number, number]> = [];

  for (const [index, scene] of props.scenes.entries()) {
    const offset = offsets[index];
    if (!offset) continue;
    // A scene turned right down does not speak over the music.
    if (scene.volume <= 0.01) continue;
    const end = offset.from + offset.durationInFrames;

    if (scene.clipHasAudio && scene.clipUrl) {
      raw.push([offset.from, end]);
    } else if (scene.audioUrl) {
      if (scene.words.length === 0) {
        raw.push([offset.from, end]);
      } else {
        for (const word of scene.words) {
          const start = offset.from + (word.startMs / 1000) * fps;
          const stop = offset.from + (word.endMs / 1000) * fps;
          raw.push([Math.min(start, end), Math.min(Math.max(stop, start), end)]);
        }
      }
    }
  }

  raw.sort((a, b) => a[0] - b[0]);
  const gap = DUCK_MERGE_GAP_SECONDS * fps;
  const merged: Array<[number, number]> = [];
  for (const range of raw) {
    const last = merged[merged.length - 1];
    if (last && range[0] - last[1] <= gap) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}

/**
 * The music gain at a frame, 1 when no one speaks and DUCK_LEVEL under speech, with short
 * ramps in and out. Multiply by the mix level.
 */
export function duckFactor(frame: number, ranges: readonly FrameRange[], fps: number): number {
  const attack = Math.max(1, DUCK_ATTACK_SECONDS * fps);
  const release = Math.max(1, DUCK_RELEASE_SECONDS * fps);
  let factor = 1;

  for (const [start, end] of ranges) {
    // Ranges are sorted, so nothing after this one can affect an earlier frame.
    if (start - attack > frame) break;
    if (end + release < frame) continue;

    let dip: number;
    if (frame < start) dip = 1 - (1 - DUCK_LEVEL) * ((frame - (start - attack)) / attack);
    else if (frame <= end) dip = DUCK_LEVEL;
    else dip = DUCK_LEVEL + (1 - DUCK_LEVEL) * ((frame - end) / release);

    if (dip < factor) factor = dip;
  }
  return Math.max(DUCK_LEVEL, Math.min(1, factor));
}
