import { env } from "../env";
import { createLogger } from "../logger";
import { ElevenLabsTtsProvider } from "./elevenlabs";
import { FalImageProvider } from "./fal";
import { HiggsfieldVideoProvider } from "./higgsfield";
import { MockImageProvider, type ImageProvider } from "./image";
import { MockLlmProvider } from "./mock";
import { MockMusicProvider, type MusicProvider } from "./music";
import { OpenAiProvider } from "./openai";
import {
  AutoTtsProvider,
  MockTtsProvider,
  SayTtsProvider,
  type TtsProvider,
} from "./tts";
import type { LlmProvider } from "./types";

const log = createLogger("providers");

let llm: LlmProvider | null = null;
let tts: TtsProvider | null = null;
let image: ImageProvider | null = null;
let music: MusicProvider | null = null;
let motion: HiggsfieldVideoProvider | null = null;

/**
 * Provider selection, in one place.
 *
 * Swapping vendors — the whole point of the bake-off — is a config change here,
 * never a change to a handler. Every capability keeps a deterministic `mock`
 * so the pipeline is testable without keys or network.
 */
export function llmProvider(): LlmProvider {
  if (llm) return llm;
  llm = env.LLM_PROVIDER === "openai" ? new OpenAiProvider() : new MockLlmProvider();
  log.info(`llm=${llm.name} model=${llm.model}`);
  return llm;
}

export function ttsProvider(): TtsProvider {
  if (tts) return tts;

  switch (env.TTS_PROVIDER) {
    case "elevenlabs":
      tts = new ElevenLabsTtsProvider();
      break;
    case "say":
      tts = new AutoTtsProvider(new SayTtsProvider());
      break;
    default:
      tts = new MockTtsProvider();
  }

  log.info(`tts=${tts.name} model=${tts.model}`);
  return tts;
}

export function imageProvider(): ImageProvider {
  if (image) return image;
  image =
    env.IMAGE_PROVIDER === "fal" ? new FalImageProvider() : new MockImageProvider();
  log.info(`image=${image.name} model=${image.model} tier=${env.IMAGE_TIER}`);
  return image;
}

export function musicProvider(): MusicProvider {
  if (music) return music;
  music = new MockMusicProvider();
  log.info(`music=${music.name} model=${music.model}`);
  return music;
}

/** Null when motion is disabled, so handlers can skip rather than fail. */
export function videoMotionProvider(): HiggsfieldVideoProvider | null {
  if (env.VIDEO_MOTION !== "higgsfield") return null;
  motion ??= new HiggsfieldVideoProvider();
  log.info(`motion=${motion.name} model=${motion.model}`);
  return motion;
}

export * from "./types";
export type { CallOptions } from "./types";
export type { TtsProvider } from "./tts";
export type { ImageProvider } from "./image";
export type { MusicProvider } from "./music";
export type { MotionRequest, MotionResult } from "./higgsfield";
