import { env } from "../env";
import { createLogger } from "../logger";
import { ElevenLabsTtsProvider } from "./elevenlabs";
import { FalImageProvider } from "./fal";
import { FalReferencePictureProvider, SeedanceProvider } from "./fal-video";
import {
  MockClipProvider,
  MockReferencePictureProvider,
  type ClipProvider,
  type ReferencePictureProvider,
} from "./clip";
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
import type { ClipProviderName, ImageProviderName, LlmProviderName, VoiceProviderName } from "@cg/shared";

const log = createLogger("providers");

let music: MusicProvider | null = null;
let motion: HiggsfieldVideoProvider | null = null;

/**
 * Provider selection, in one place.
 *
 * Swapping vendors — the whole point of the bake-off — is a config change here,
 * never a change to a handler. Every capability keeps a deterministic `mock`
 * so the pipeline is testable without keys or network.
 */
/**
 * The writer / narrator to use RIGHT NOW. Chosen per job from the settings (saved
 * in the app, else .env), not once at startup, so switching on the Settings page
 * takes effect on the next job without a restart.
 */
const llmByName = new Map<string, LlmProvider>();
export function llmProviderFor(name: LlmProviderName): LlmProvider {
  let provider = llmByName.get(name);
  if (!provider) {
    provider = name === "openai" ? new OpenAiProvider() : new MockLlmProvider();
    llmByName.set(name, provider);
    log.info(`llm=${provider.name} model=${provider.model}`);
  }
  return provider;
}

const ttsByName = new Map<string, TtsProvider>();
export function ttsProviderFor(name: VoiceProviderName | "say"): TtsProvider {
  let provider = ttsByName.get(name);
  if (!provider) {
    provider =
      name === "elevenlabs"
        ? new ElevenLabsTtsProvider()
        : name === "say"
          ? new AutoTtsProvider(new SayTtsProvider())
          : new MockTtsProvider();
    ttsByName.set(name, provider);
    log.info(`tts=${provider.name} model=${provider.model}`);
  }
  return provider;
}

const imageByName = new Map<string, ImageProvider>();
export function imageProviderFor(name: ImageProviderName): ImageProvider {
  let provider = imageByName.get(name);
  if (!provider) {
    provider = name === "fal" ? new FalImageProvider() : new MockImageProvider();
    imageByName.set(name, provider);
    log.info(`image=${provider.name}`);
  }
  return provider;
}

const clipByName = new Map<string, ClipProvider>();
export function clipProviderFor(name: ClipProviderName): ClipProvider {
  let provider = clipByName.get(name);
  if (!provider) {
    provider = name === "fal" ? new SeedanceProvider() : new MockClipProvider();
    clipByName.set(name, provider);
    log.info(`clips=${provider.name}`);
  }
  return provider;
}

const referenceByName = new Map<string, ReferencePictureProvider>();
export function referencePictureProviderFor(name: ClipProviderName): ReferencePictureProvider {
  let provider = referenceByName.get(name);
  if (!provider) {
    provider = name === "fal" ? new FalReferencePictureProvider() : new MockReferencePictureProvider();
    referenceByName.set(name, provider);
  }
  return provider;
}

export function musicProvider(): MusicProvider {
  if (music) return music;
  music = new MockMusicProvider();
  log.info(`music=${music.name} model=${music.model}`);
  return music;
}

/**
 * Providers used only to LIST things (models, voices) for the settings screen.
 * They use the real service whenever its key is in .env, even while the active
 * provider is still `mock`: so you can browse and choose a voice or model before
 * switching anything on, and nothing here ever generates (or costs) anything.
 */
export function llmCatalogProvider(): LlmProvider {
  return env.LLM_API_KEY ? new OpenAiProvider() : new MockLlmProvider();
}

export function voiceCatalogProvider(): TtsProvider {
  return env.ELEVENLABS_API_KEY ? new ElevenLabsTtsProvider() : new MockTtsProvider();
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
export type { ClipProvider, ReferencePictureProvider } from "./clip";
