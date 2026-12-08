import { fal } from "@fal-ai/client";
import type { Usage } from "@cg/shared";
import { and, eq } from "drizzle-orm";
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
const OUT = join(SPIKE, "out");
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
}
const input = JSON.parse(readFileSync(join(SPIKE, "input.json"), "utf8")) as SpikeInput;

const QUEUE = "https://queue.fal.run";
const SEEDANCE = "bytedance/seedance-2.0/fast/reference-to-video";
/**
 * Seedance 2.0 Fast on fal: $0.0112 per 1,000 tokens (fal.ai/pricing), which fal's model
 * page states as $0.2419 per second at 720p. 480p is not priced on any page, so this is
 * that same rate scaled by pixels (854x480 against 1280x720). It is an estimate to be
 * checked against the fal usage page.
 */
const SEEDANCE_480P_USD_PER_SECOND = 0.1076;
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

  const seconds = 5;
  const costUsd = Number((seconds * SEEDANCE_480P_USD_PER_SECOND).toFixed(4));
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
  record({ call: "Seedance 2.0 fast, 5 s, 480p", provider: "fal", model: SEEDANCE, costUsd, seconds: made.result.seconds, requestId: made.result.requestId, file: "clip.mp4", note: `picture ${pictureFile}; price is an estimate (480p is not on fal's price pages)` });
}

try {
  const [phase, argument] = process.argv.slice(2);
  if (phase === "check") await check();
  else if (phase === "pictures") await pictures();
  else if (phase === "clip" && argument) await clip(argument);
  else throw new Error("usage: spike-4a.ts check | pictures | clip <picture file in .spike/out>");
  if (phase !== "check") {
    const ctx = await spikeContext();
    console.log(`recorded for the Spike 4a project so far: ${(await spentUsd(ctx.projectId)).toFixed(4)}`);
  }
} finally {
  await closeDb();
}
