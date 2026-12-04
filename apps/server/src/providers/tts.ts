import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type {
  Language,
  Usage,
  VoiceListResponse,
  VoiceModelOption,
  VoiceSettings,
  WordTiming,
} from "@cg/shared";
import { createLogger } from "../logger";
import { readWavInfo, synthesizeSpeechLike } from "../media/wav";
import type { CallOptions } from "./types";

const execFileAsync = promisify(execFile);
const log = createLogger("tts");

export interface TtsRequest {
  text: string;
  language: Language;
  /** Provider-specific voice handle. */
  voiceId?: string | null;
  /** Voice model and credit price in force (saved settings over `.env`). */
  config?: VoiceSettings;
}

export interface VoiceListQuery {
  /** `account` = voices already available to you, `library` = the public library. */
  scope: "account" | "library";
  /** Two-letter language code, for example `id`. Library only. */
  language?: string;
  search?: string;
  page?: number;
}

export interface TtsResult {
  audio: Buffer;
  mimeType: string;
  words: WordTiming[];
  durationMs: number;
  usage: Usage;
}

export interface TtsProvider {
  readonly name: string;
  readonly model: string;
  /** Pre-flight cost estimate; omitted by providers that are free. */
  estimateUsd?(request: TtsRequest): number;
  /** Narrators to choose from, for the voice picker. */
  listVoices?(query: VoiceListQuery): Promise<VoiceListResponse>;
  /** Voice models and their credit cost, for the settings screen. */
  listModels?(): Promise<VoiceModelOption[]>;
  synthesize(request: TtsRequest, options?: CallOptions): Promise<TtsResult>;
}

/**
 * Local macOS speech, via `say`.
 *
 * Not a cloud vendor, but it produces real, intelligible narration in the right
 * language (Damayanti for Indonesian) which makes the render genuinely testable.
 * `say` returns no word timings, so they are distributed across the real audio
 * duration rather than invented independently of it.
 */
export class SayTtsProvider implements TtsProvider {
  readonly name = "say";
  readonly model = "macos-say";

  async synthesize(request: TtsRequest, _options?: CallOptions): Promise<TtsResult> {
    const voice = request.voiceId ?? (request.language === "id" ? "Damayanti" : "Samantha");
    const dir = await mkdtemp(join(tmpdir(), "cg-tts-"));
    const wavPath = join(dir, "voice.wav");

    try {
      await execFileAsync("say", [
        "-v",
        voice,
        "--data-format=LEI16@22050",
        "-o",
        wavPath,
        request.text,
      ]);

      let audio: Buffer;
      try {
        audio = await readFile(wavPath);
      } catch {
        throw new Error(`say produced no audio for voice ${voice}`);
      }

      const info = readWavInfo(audio);
      if (!info) throw new Error("say produced an unreadable wav");

      return {
        audio,
        mimeType: "audio/wav",
        words: distribute(audio.length ? info.durationMs : 0, request.text),
        durationMs: info.durationMs,
        usage: {
          provider: this.name,
          model: `${this.model}:${voice}`,
          units: request.text.length,
          unitType: "characters",
          costUsd: 0,
        },
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

function distribute(durationMs: number, text: string): WordTiming[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || durationMs <= 0) return [];

  const gap = 40;
  const weights = words.map((word) => Math.max(1, word.replace(/\W/g, "").length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const speakable = Math.max(1, durationMs - gap * (words.length - 1));

  let cursor = 0;
  return words.map((word, index) => {
    const span = Math.max(60, Math.round((speakable * (weights[index] ?? 1)) / total));
    const startMs = cursor;
    cursor += span + gap;
    return { word, startMs, endMs: Math.min(durationMs, startMs + span) };
  });
}

/** Pure-TypeScript stand-in: works anywhere, needs no OS voice. */
export class MockTtsProvider implements TtsProvider {
  readonly name = "mock";
  readonly model = "sine-syllables-v1";

  /** Fake narrators so the picker can be tried with no key. */
  async listVoices(query: VoiceListQuery): Promise<VoiceListResponse> {
    const all = [
      { id: "mock-sari", name: "Sari (mock)", gender: "female", description: "Placeholder voice, plays no sample" },
      { id: "mock-budi", name: "Budi (mock)", gender: "male", description: "Placeholder voice, plays no sample" },
      { id: "mock-dewi", name: "Dewi (mock)", gender: "female", description: "Placeholder voice, plays no sample" },
    ];
    const needle = query.search?.trim().toLowerCase() ?? "";
    return {
      voices: all
        .filter((voice) => !needle || voice.name.toLowerCase().includes(needle))
        .map((voice) => ({
          ...voice,
          accent: null,
          age: null,
          useCase: null,
          language: "id",
          previewUrl: null,
          source: query.scope,
        })),
      hasMore: false,
      note: "Mock voices. Add ELEVENLABS_API_KEY to .env to see real ones.",
    };
  }

  async listModels(): Promise<VoiceModelOption[]> {
    return [
      { id: "mock", name: "Mock voice", creditFactor: 0, supportsIndonesian: true, languageCount: 1 },
    ];
  }

  async synthesize(request: TtsRequest, _options?: CallOptions): Promise<TtsResult> {
    const { buffer, durationMs, words } = synthesizeSpeechLike(request.text);
    return {
      audio: buffer,
      mimeType: "audio/wav",
      words,
      durationMs,
      usage: {
        provider: this.name,
        model: this.model,
        units: request.text.length,
        unitType: "characters",
        costUsd: 0,
      },
    };
  }
}

/**
 * `say` only exists on macOS. Falling back keeps the pipeline runnable in a
 * Linux container instead of failing every voice job.
 */
export class AutoTtsProvider implements TtsProvider {
  readonly name: string;
  readonly model: string;
  private readonly primary: TtsProvider;
  private readonly fallback = new MockTtsProvider();

  constructor(primary: TtsProvider) {
    this.primary = primary;
    this.name = primary.name;
    this.model = primary.model;
  }

  estimateUsd(request: TtsRequest): number {
    return this.primary.estimateUsd?.(request) ?? 0;
  }

  async synthesize(request: TtsRequest, options?: CallOptions): Promise<TtsResult> {
    try {
      return await this.primary.synthesize(request, options);
    } catch (error) {
      log.warn(
        `${this.primary.name} unavailable (${error instanceof Error ? error.message : String(error)}); falling back to ${this.fallback.name}`,
      );
      return this.fallback.synthesize(request, options);
    }
  }
}

export const _internal = { writeFile };
