import { fal } from "@fal-ai/client";
import type { Usage } from "@cg/shared";
import { and, eq } from "drizzle-orm";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getImageSettings, getVoiceSettings } from "../config";
import { closeDb, db } from "../db/client";
import { projects, users } from "../db/schema";
import { env } from "../env";
import { ElevenLabsTtsProvider } from "../providers/elevenlabs";
import { BilledFailureError, paidCall, spentUsd } from "../spend";

/**
 * Phase 4a spike: one paid look at three pictures, a voice line and one Seedance clip.
 *
 * Everything the test says (the character prompt, the spoken line, the voice, the clip
 * prompt) is read from the gitignored `.spike/input.json`. Nothing about any workflow is
 * written in this file. Every paid call goes through `paidCall`, so each cost lands in
 * the usage ledger and on the Spend page, under a project called "Spike 4a".
 *
 *   pnpm --filter @cg/server exec tsx src/scripts/spike-4a.ts check
 *   pnpm --filter @cg/server exec tsx src/scripts/spike-4a.ts pictures
 *   pnpm --filter @cg/server exec tsx src/scripts/spike-4a.ts clip gpt-image-2-medium.png
 *
 * `check` is free: it only proves an upload to fal works. `pictures` spends about $0.25
 * (three pictures and one voice line). `clip` spends about $0.55 (one 5 second 480p clip).
 */

const ROOT = join(import.meta.dirname, "..", "..", "..", "..");
const SPIKE = join(ROOT, ".spike");
/** SPIKE_NAME=brand reads .spike/input-brand.json and writes to .spike/out-brand. */
const NAME = process.env.SPIKE_NAME ? `-${process.env.SPIKE_NAME}` : "";
const OUT = join(SPIKE, `out${NAME}`);
mkdirSync(OUT, { recursive: true });

/** The spike refuses to spend past this in total, whatever it is asked to do. */
const SPIKE_BUDGET_USD = 1.75;

interface SpikeInput {
  projectTopic: string;
  language: "id" | "en";
  voiceId: string;
  line: string;
  characterPrompt: string;
  clipPrompt: string;
  /** Length of the Seedance clip in whole seconds (4 to 15). Defaults to 5. */
  clipSeconds?: number;
}
const input = JSON.parse(readFileSync(join(SPIKE, `input${NAME}.json`), "utf8")) as SpikeInput;

const QUEUE = "https://queue.fal.run";
const SEEDANCE = "bytedance/seedance-2.0/fast/reference-to-video";
/**
 * Seedance 2.0 Fast on fal is billed in tokens: width x height x seconds x 24 / 1024 tokens at
 * $0.0112 per 1,000 (fal.ai/pricing). Checked against the fal dashboard: the 5.04 s, 496x864
 * clip was billed $0.567146 and this gives $0.5672. The output size is not exactly the size
 * asked for (480p 9:16 came back 496x864, 121 frames), so the estimate uses that size.
 */
function seedanceUsd(width: number, height: number, seconds: number): number {
  return Number((((width * height * seconds * 24) / 1024 / 1000) * 0.0112).toFixed(6));
}
/** fal's own per-image table for gpt-image-2 at 1024x1536 (fal.ai/models/openai/gpt-image-2). */
const GPT_IMAGE_USD = { medium: 0.042, high: 0.165 } as const;

function requireFalKey(): string {
  if (!env.FAL_KEY) throw new Error("FAL_KEY is empty.");
  return env.FAL_KEY;
}

interface QueueResult {
  requestId: string;
  body: Record<string, unknown>;
  seconds: number;
}

/** Submits to fal's queue, polls, and reads the result. Same pattern as providers/fal.ts. */
async function runQueue(endpoint: string, body: unknown, timeoutMs = 600_000): Promise<QueueResult> {
  const key = requireFalKey();
  const started = Date.now();
  const submit = await fetch(`${QUEUE}/${endpoint}`, {
    method: "POST",
    headers: { authorization: `Key ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!submit.ok) throw new Error(`fal submit failed ${submit.status}: ${(await submit.text()).slice(0, 400)}`);
  const queued = (await submit.json()) as { request_id?: string; status_url?: string; response_url?: string };
  if (!queued.request_id || !queued.status_url || !queued.response_url) throw new Error("fal returned no queue URLs");

  const deadline = Date.now() + timeoutMs;
  let delay = 1_000;
  for (;;) {
    if (Date.now() > deadline) throw new Error(`fal ${endpoint} timed out`);
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(4_000, Math.round(delay * 1.4));
    const status = await fetch(queued.status_url, { headers: { authorization: `Key ${key}` } });
    if (!status.ok) continue;
    const state = String(((await status.json()) as { status?: string }).status ?? "").toUpperCase();
    if (state === "COMPLETED") break;
    if (["FAILED", "ERROR", "CANCELLED"].includes(state)) throw new Error(`fal ${endpoint} ${state}`);
  }

  const result = await fetch(queued.response_url, { headers: { authorization: `Key ${key}` } });
  if (!result.ok) {
    // Finished, so billed. The caller turns this into a BilledFailureError.
    const error = new Error(`fal result failed ${result.status}: ${(await result.text()).slice(0, 400)}`);
    (error as Error & { billed?: boolean }).billed = true;
    throw error;
  }
  return {
    requestId: queued.request_id,
    body: (await result.json()) as Record<string, unknown>,
    seconds: (Date.now() - started) / 1000,
  };
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`download failed ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

// --- Ledger ---------------------------------------------------------------------------

async function spikeContext() {
  const [owner] = await db.select().from(users).where(eq(users.role, "owner")).limit(1);
  if (!owner) throw new Error("no owner account");
  let [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.ownerId, owner.id), eq(projects.topic, input.projectTopic)))
    .limit(1);
  if (!project) {
    [project] = await db
      .insert(projects)
      .values({
        ownerId: owner.id,
        topic: input.projectTopic,
        notes: "Phase 4a spike: costs only. Not a real video.",
        durationFormat: "15s",
        platform: "tiktok",
        aspectRatio: "9:16",
        language: input.language,
      })
      .returning();
  }
  if (!project) throw new Error("could not create the spike project");
  return { ownerId: owner.id, projectId: project.id };
}

const runId = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);

interface Row {
  call: string;
  provider: string;
  model: string;
  costUsd: number;
  seconds: number;
  requestId?: string;
  file?: string;
  note?: string;
}
const resultsFile = join(OUT, "results.json");
function record(row: Row): void {
  const rows: Row[] = existsSync(resultsFile) ? (JSON.parse(readFileSync(resultsFile, "utf8")) as Row[]) : [];
  rows.push({ ...row });
  writeFileSync(resultsFile, JSON.stringify(rows, null, 2));
  console.log(`  ${row.call}: $${row.costUsd.toFixed(4)} in ${row.seconds.toFixed(1)}s${row.file ? ` -> ${row.file}` : ""}`);
}

async function guardedCall<T>(
  ctx: { ownerId: string; projectId: string },
  capability: "image" | "tts" | "video",
  discriminator: string,
  estimatedUsd: number,
  run: () => Promise<{ data: T; usage: Usage }>,
): Promise<T> {
  const spent = await spentUsd(ctx.projectId);
  if (spent + estimatedUsd > SPIKE_BUDGET_USD) {
    throw new Error(`spike budget: $${spent.toFixed(2)} spent, this needs $${estimatedUsd.toFixed(2)}, cap $${SPIKE_BUDGET_USD}`);
  }
  const outcome = await paidCall({
    capability,
    projectId: ctx.projectId,
    userId: ctx.ownerId,
    jobId: null,
    discriminator: `${runId}:${discriminator}`,
    estimatedUsd,
    run,
  });
  return outcome.data;
}

// --- Phases ---------------------------------------------------------------------------

/** Free: uploads a tiny image and a tiny sound to fal and reads them back. */
async function check(): Promise<void> {
  fal.config({ credentials: requireFalKey() });
  // A 1x1 PNG and a 0.1 s silent WAV.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const wav = Buffer.alloc(44 + 1600);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + 1600, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(1600, 40);

  for (const [name, buffer, type] of [["test.png", png, "image/png"], ["test.wav", wav, "audio/wav"]] as const) {
    const url = await fal.storage.upload(new File([buffer], name, { type }));
    const back = await fetch(url);
    const bytes = Buffer.from(await back.arrayBuffer());
    console.log(`  upload ${name}: ${url} -> fetch ${back.status}, ${bytes.length} bytes, same bytes: ${bytes.equals(buffer)}, type ${back.headers.get("content-type")}`);
  }
}

async function pictures(): Promise<void> {
  const ctx = await spikeContext();
  const { settings: image } = await getImageSettings();
  const size = { width: 1024, height: 1536 };
  const megapixels = (size.width * size.height) / 1_000_000;

  // FLUX dev, priced at the per-megapixel price saved in Settings for the final tier.
  const fluxUsd = Number((megapixels * image.finalUsdPerMegapixel).toFixed(6));
  const flux = await guardedCall(ctx, "image", "flux-dev", fluxUsd + 0.01, async () => {
    const result = await runQueue("fal-ai/flux/dev", {
      prompt: input.characterPrompt,
      image_size: size,
      num_images: 1,
      enable_safety_checker: true,
    });
    const usage: Usage = { provider: "fal", model: "fal-ai/flux/dev", units: 1, unitType: "images", costUsd: fluxUsd };
    const url = ((result.body.images as Array<{ url?: string }> | undefined) ?? [])[0]?.url;
    if (!url) throw new BilledFailureError("fal returned no image", usage);
    return { data: { buffer: await download(url), result }, usage };
  });
  writeFileSync(join(OUT, "flux-dev.png"), flux.buffer);
  record({ call: "FLUX dev", provider: "fal", model: "fal-ai/flux/dev", costUsd: fluxUsd, seconds: flux.result.seconds, requestId: flux.result.requestId, file: "flux-dev.png" });

  for (const quality of ["medium", "high"] as const) {
    const usd = GPT_IMAGE_USD[quality];
    const made = await guardedCall(ctx, "image", `gpt-image-2-${quality}`, usd + 0.01, async () => {
      const result = await runQueue("openai/gpt-image-2", {
        prompt: input.characterPrompt,
        image_size: size,
        quality,
        num_images: 1,
        output_format: "png",
      });
      const usage: Usage = { provider: "fal", model: `openai/gpt-image-2:${quality}`, units: 1, unitType: "images", costUsd: usd };
      const url = ((result.body.images as Array<{ url?: string }> | undefined) ?? [])[0]?.url;
      if (!url) throw new BilledFailureError("fal returned no image", usage);
      return { data: { buffer: await download(url), result }, usage };
    });
    const file = `gpt-image-2-${quality}.png`;
    writeFileSync(join(OUT, file), made.buffer);
    record({ call: `GPT Image 2 ${quality}`, provider: "fal", model: `openai/gpt-image-2:${quality}`, costUsd: usd, seconds: made.result.seconds, requestId: made.result.requestId, file });
  }

  // The voice line, once, from the chosen voice.
  const { settings: voice } = await getVoiceSettings();
  const tts = new ElevenLabsTtsProvider();
  const request = { text: input.line, language: input.language, voiceId: input.voiceId, config: voice };
  const started = Date.now();
  const speech = await guardedCall(ctx, "tts", "voice-line", tts.estimateUsd(request) + 0.005, async () => {
    const result = await tts.synthesize(request);
    return { data: result, usage: result.usage };
  });
  const audioFile = speech.mimeType.includes("wav") ? "voice-line.wav" : "voice-line.mp3";
  writeFileSync(join(OUT, audioFile), speech.audio);
  record({ call: "ElevenLabs line", provider: "elevenlabs", model: speech.usage.model, costUsd: speech.usage.costUsd, seconds: (Date.now() - started) / 1000, file: audioFile, note: `${(speech.durationMs / 1000).toFixed(1)} s of audio, ${speech.mimeType}` });
}

async function clip(pictureFile: string): Promise<void> {
  const ctx = await spikeContext();
  fal.config({ credentials: requireFalKey() });
  const imagePath = join(OUT, pictureFile);
  const audioFile = existsSync(join(OUT, "voice-line.mp3")) ? "voice-line.mp3" : "voice-line.wav";
  if (!existsSync(imagePath)) throw new Error(`no such picture: ${imagePath}`);

  const seconds = input.clipSeconds ?? 5;
  // fal returned 496x864 and 24 x seconds + 1 frames for 480p 9:16 (121 frames for 5 seconds).
  const costUsd = seedanceUsd(496, 864, (24 * seconds + 1) / 24);
  const imageUrl = await fal.storage.upload(new File([readFileSync(imagePath)], pictureFile, { type: "image/png" }));
  const audioUrl = await fal.storage.upload(new File([readFileSync(join(OUT, audioFile))], audioFile, { type: audioFile.endsWith("wav") ? "audio/wav" : "audio/mpeg" }));
  console.log(`  uploaded ${pictureFile} and ${audioFile}`);

  const made = await guardedCall(ctx, "video", "seedance-clip", costUsd + 0.15, async () => {
    const result = await runQueue(SEEDANCE, {
      prompt: input.clipPrompt,
      image_urls: [imageUrl],
      audio_urls: [audioUrl],
      resolution: "480p",
      duration: String(seconds),
      aspect_ratio: "9:16",
      generate_audio: true,
    });
    const usage: Usage = { provider: "fal", model: SEEDANCE, units: seconds, unitType: "seconds", costUsd };
    const url = (result.body.video as { url?: string } | undefined)?.url;
    if (!url) throw new BilledFailureError("fal returned no video", usage);
    return { data: { buffer: await download(url), result }, usage };
  });
  writeFileSync(join(OUT, "clip.mp4"), made.buffer);
  record({ call: `Seedance 2.0 fast, ${seconds} s, 480p`, provider: "fal", model: SEEDANCE, costUsd, seconds: made.result.seconds, requestId: made.result.requestId, file: "clip.mp4", note: `picture ${pictureFile}; price from fal's token formula, matched to the dashboard` });
}

/**
 * Three ways to give the existing clip a more natural voice, tried on the same clip:
 * two lip-sync models that redraw the mouth to the ElevenLabs line, and ElevenLabs' voice
 * changer applied to the audio Seedance made (which keeps Seedance's timing).
 * About $0.28 in all. `voice-padded.wav` is the ElevenLabs line placed where Seedance
 * starts speaking and padded to the clip length (made with ffmpeg beforehand).
 */
async function fix(): Promise<void> {
  const ctx = await spikeContext();
  fal.config({ credentials: requireFalKey() });
  const upload = async (file: string, type: string) => fal.storage.upload(new File([readFileSync(join(OUT, file))], file, { type }));
  const videoUrl = await upload("clip.mp4", "video/mp4");
  const audioUrl = await upload("voice-padded.wav", "audio/wav");
  const clipSeconds = 5.04;

  const models = [
    { name: "latentsync", endpoint: "fal-ai/latentsync", usd: 0.2, file: "test-D-lipsync-latentsync.mp4" },
    // fal: $0.7 per minute.
    { name: "sync-lipsync", endpoint: "fal-ai/sync-lipsync", usd: Number(((0.7 / 60) * clipSeconds).toFixed(4)), file: "test-E-lipsync-sync19.mp4" },
  ];
  for (const model of models) {
    const made = await guardedCall(ctx, "video", `fix-${model.name}`, model.usd + 0.02, async () => {
      const result = await runQueue(model.endpoint, { video_url: videoUrl, audio_url: audioUrl });
      const usage: Usage = { provider: "fal", model: model.endpoint, units: clipSeconds, unitType: "seconds", costUsd: model.usd };
      const url = (result.body.video as { url?: string } | undefined)?.url;
      if (!url) throw new BilledFailureError("fal returned no video", usage);
      return { data: { buffer: await download(url), result }, usage };
    });
    writeFileSync(join(OUT, model.file), made.buffer);
    record({ call: `Lip-sync ${model.name}`, provider: "fal", model: model.endpoint, costUsd: model.usd, seconds: made.result.seconds, requestId: made.result.requestId, file: model.file, note: "price from fal's page; check the usage page" });
  }

  // ElevenLabs voice changer on the audio inside the Seedance clip.
  const { settings: voice } = await getVoiceSettings();
  const credits = Math.round((clipSeconds * 1000) / 60);
  const stsUsd = Number(((credits / 1000) * voice.usdPer1kCredits).toFixed(4));
  const started = Date.now();
  const changed = await guardedCall(ctx, "tts", "fix-voice-changer", stsUsd + 0.01, async () => {
    const form = new FormData();
    form.append("audio", new Blob([readFileSync(join(OUT, "clip-audio.wav"))], { type: "audio/wav" }), "clip-audio.wav");
    form.append("model_id", "eleven_multilingual_sts_v2");
    const response = await fetch(`https://api.elevenlabs.io/v1/voice-changer/${encodeURIComponent(input.voiceId)}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": env.ELEVENLABS_API_KEY },
      body: form,
    });
    if (!response.ok) throw new Error(`elevenlabs voice changer ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const usage: Usage = { provider: "elevenlabs", model: `eleven_multilingual_sts_v2:${input.voiceId}`, units: credits, unitType: "characters", costUsd: stsUsd };
    return { data: Buffer.from(await response.arrayBuffer()), usage };
  });
  writeFileSync(join(OUT, "test-C-voicechanger.mp3"), changed);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", join(OUT, "clip.mp4"), "-i", join(OUT, "test-C-voicechanger.mp3"), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", join(OUT, "test-C-voicechanger.mp4")]);
  record({ call: "ElevenLabs voice changer", provider: "elevenlabs", model: "eleven_multilingual_sts_v2", costUsd: stsUsd, seconds: (Date.now() - started) / 1000, file: "test-C-voicechanger.mp4", note: "billed 1,000 characters per minute of audio; check the ElevenLabs usage page" });
}

/** One picture (GPT Image 2 medium) and the spoken line, for a new test. About $0.06. */
async function prep(voiceOnly = false): Promise<void> {
  const ctx = await spikeContext();
  const size = { width: 1024, height: 1536 };
  const usd = GPT_IMAGE_USD.medium;
  if (!voiceOnly) {
  const made = await guardedCall(ctx, "image", `picture-${Date.now()}`, usd + 0.01, async () => {
    const result = await runQueue("openai/gpt-image-2", { prompt: input.characterPrompt, image_size: size, quality: "medium", num_images: 1, output_format: "png" });
    const usage: Usage = { provider: "fal", model: "openai/gpt-image-2:medium", units: 1, unitType: "images", costUsd: usd };
    const url = ((result.body.images as Array<{ url?: string }> | undefined) ?? [])[0]?.url;
    if (!url) throw new BilledFailureError("fal returned no image", usage);
    return { data: { buffer: await download(url), result }, usage };
  });
  const file = `picture-${runId}.png`;
  writeFileSync(join(OUT, file), made.buffer);
  record({ call: "GPT Image 2 medium", provider: "fal", model: "openai/gpt-image-2:medium", costUsd: usd, seconds: made.result.seconds, requestId: made.result.requestId, file });
  }

  if (!voiceOnly && existsSync(join(OUT, "voice-line.mp3"))) return;
  const { settings: voice } = await getVoiceSettings();
  const tts = new ElevenLabsTtsProvider();
  const request = { text: input.line, language: input.language, voiceId: input.voiceId, config: voice };
  const started = Date.now();
  const speech = await guardedCall(ctx, "tts", `voice-line-${Date.now()}`, tts.estimateUsd(request) + 0.005, async () => {
    const result = await tts.synthesize(request);
    return { data: result, usage: result.usage };
  });
  writeFileSync(join(OUT, "voice-line.mp3"), speech.audio);
  record({ call: "ElevenLabs line", provider: "elevenlabs", model: speech.usage.model, costUsd: speech.usage.costUsd, seconds: (Date.now() - started) / 1000, file: "voice-line.mp3", note: `${(speech.durationMs / 1000).toFixed(1)} s of audio` });
}

/**
 * ElevenLabs voice changer on the audio of a clip, put back on the clip as a new video.
 * It keeps the source's timing and delivery and swaps the voice. Billed 1,000 characters per
 * minute of audio. `audioFile` should be the clip's own audio at full quality.
 */
async function voiceChange(opts: { videoFile: string; audioFile: string; voiceId: string; label: string; outFile: string; seconds: number; stability?: number; removeNoise?: boolean }): Promise<void> {
  const ctx = await spikeContext();
  const { settings: voice } = await getVoiceSettings();
  const credits = Math.round((opts.seconds * 1000) / 60);
  const usd = Number(((credits / 1000) * voice.usdPer1kCredits).toFixed(4));
  const started = Date.now();
  const audio = await guardedCall(ctx, "tts", `sts-${opts.label}-${Date.now()}`, usd + 0.01, async () => {
    const form = new FormData();
    form.append("audio", new Blob([readFileSync(join(OUT, opts.audioFile))], { type: "audio/wav" }), opts.audioFile);
    form.append("model_id", "eleven_multilingual_sts_v2");
    if (opts.removeNoise) form.append("remove_background_noise", "true");
    if (opts.stability !== undefined) form.append("voice_settings", JSON.stringify({ stability: opts.stability, similarity_boost: 0.75 }));
    const response = await fetch(`https://api.elevenlabs.io/v1/voice-changer/${encodeURIComponent(opts.voiceId)}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": env.ELEVENLABS_API_KEY },
      body: form,
    });
    if (!response.ok) throw new Error(`elevenlabs voice changer ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const usage: Usage = { provider: "elevenlabs", model: `eleven_multilingual_sts_v2:${opts.voiceId}`, units: credits, unitType: "characters", costUsd: usd };
    return { data: Buffer.from(await response.arrayBuffer()), usage };
  });
  const mp3 = opts.outFile.replace(/\.mp4$/, ".mp3");
  writeFileSync(join(OUT, mp3), audio);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", join(OUT, opts.videoFile), "-i", join(OUT, mp3), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", join(OUT, opts.outFile)]);
  record({ call: `Voice changer ${opts.label}`, provider: "elevenlabs", model: "eleven_multilingual_sts_v2", costUsd: usd, seconds: (Date.now() - started) / 1000, file: opts.outFile, note: `voice ${opts.voiceId}${opts.stability !== undefined ? `, stability ${opts.stability}` : ""}${opts.removeNoise ? ", noise removed" : ""}` });
}

/** Round 1: the voice changer again on the first clip, with the clip's full quality audio. About $0.05. */
async function round1(): Promise<void> {
  const base = { videoFile: "clip.mp4", audioFile: "clip-audio-hq.wav", seconds: 5.04, removeNoise: true };
  await voiceChange({ ...base, voiceId: input.voiceId, label: "F-same-voice", outFile: "test-F-hq-nara.mp4" });
  await voiceChange({ ...base, voiceId: input.voiceId, label: "G-lower-stability", outFile: "test-G-hq-nara-stability03.mp4", stability: 0.3 });
  await voiceChange({ ...base, voiceId: "2KPPJrKH5OCdxifqqdZe", label: "H-reza", outFile: "test-H-hq-reza.mp4" });
}

try {
  const [phase, argument] = process.argv.slice(2);
  if (phase === "check") await check();
  else if (phase === "pictures") await pictures();
  else if (phase === "clip" && argument) await clip(argument);
  else if (phase === "fix") await fix();
  else if (phase === "prep") await prep();
  else if (phase === "voice") await prep(true);
  else if (phase === "round1") await round1();
  else if (phase === "brandvoice") {
    const seconds = (24 * (input.clipSeconds ?? 5) + 1) / 24;
    await voiceChange({ videoFile: "clip.mp4", audioFile: "clip-audio-hq.wav", voiceId: input.voiceId, label: "brand", outFile: "clip-voice-changed.mp4", seconds, removeNoise: true });
  }
  else throw new Error("usage: spike-4a.ts check | pictures | clip <picture file in .spike/out>");
  if (phase !== "check") {
    const ctx = await spikeContext();
    console.log(`recorded for the Spike 4a project so far: ${(await spentUsd(ctx.projectId)).toFixed(4)}`);
  }
} finally {
  await closeDb();
}
