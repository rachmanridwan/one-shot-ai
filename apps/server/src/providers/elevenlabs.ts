import type { Language, Usage, WordTiming } from "@cg/shared";
import { env } from "../env";
import { createLogger } from "../logger";
import { BilledFailureError } from "../spend";
import type { TtsProvider, TtsRequest, TtsResult } from "./tts";
import type { CallOptions } from "./types";

const log = createLogger("tts:elevenlabs");

/**
 * ElevenLabs text-to-speech, with word timing.
 *
 * `with-timestamps` returns character-level alignment. Grouping characters into
 * words gives exact karaoke timings with no separate forced-alignment pass —
 * which is the single reason this provider is worth its price over a cheaper
 * one that returns audio only.
 *
 * `voice_settings.speed` is the lever that fixes duration drift: instead of
 * budgeting scripts at an assumed words-per-second, we ask the voice to speak
 * faster or slower until the real audio lands on the target.
 */

interface CharacterAlignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

interface TimestampsResponse {
  audio_base64?: string;
  alignment?: CharacterAlignment | null;
  normalized_alignment?: CharacterAlignment | null;
  detail?: unknown;
}

/** Groups character alignment into words, skipping whitespace. */
export function wordsFromAlignment(alignment: CharacterAlignment): WordTiming[] {
  const words: WordTiming[] = [];
  let current: WordTiming | null = null;

  for (let i = 0; i < alignment.characters.length; i += 1) {
    const char = alignment.characters[i] ?? "";
    const start = (alignment.character_start_times_seconds[i] ?? 0) * 1000;
    const end = (alignment.character_end_times_seconds[i] ?? 0) * 1000;

    if (/\s/.test(char)) {
      if (current) {
        words.push(current);
        current = null;
      }
      continue;
    }

    if (!current) {
      current = { word: char, startMs: Math.round(start), endMs: Math.round(end) };
    } else {
      current.word += char;
      current.endMs = Math.round(end);
    }
  }

  if (current) words.push(current);
  return words;
}

function lastEndMs(alignment: CharacterAlignment): number {
  const times = alignment.character_end_times_seconds;
  const last = times.length > 0 ? times[times.length - 1] : 0;
  return Math.round((last ?? 0) * 1000);
}

export class ElevenLabsTtsProvider implements TtsProvider {
  readonly name = "elevenlabs";
  readonly model = env.ELEVENLABS_MODEL_ID;

  /** Billed per character, so the estimate is exact before the call. */
  estimateUsd(request: TtsRequest): number {
    return Number(
      ((request.text.length / 1000) * env.ELEVENLABS_COST_PER_1K_CHARS).toFixed(6),
    );
  }

  async synthesize(request: TtsRequest, _options?: CallOptions): Promise<TtsResult> {
    // No documented idempotency header on this endpoint: the local ledger in
    // spend.ts is what keeps a retry from paying twice.
    if (!env.ELEVENLABS_API_KEY) {
      throw new Error(
        "ELEVENLABS_API_KEY is empty. Add it, or set TTS_PROVIDER=mock to run without a provider.",
      );
    }

    const voiceId = request.voiceId ?? env.ELEVENLABS_VOICE_ID;
    if (!voiceId) {
      throw new Error(
        "No voice selected. Set ELEVENLABS_VOICE_ID (or TTS_VOICE_ID) to a voice id from your ElevenLabs account.",
      );
    }

    const url =
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps` +
      `?output_format=${encodeURIComponent(env.ELEVENLABS_OUTPUT_FORMAT)}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120_000);

    try {
      const response = await fetch(url, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          "xi-api-key": env.ELEVENLABS_API_KEY,
        },
        body: JSON.stringify({
          text: request.text,
          model_id: env.ELEVENLABS_MODEL_ID,
          voice_settings: {
            stability: 0.5,
            similarity_boost: 0.75,
            // Only sent when it differs from 1, because some models reject it.
            ...(env.TTS_SPEED !== 1 ? { speed: env.TTS_SPEED } : {}),
          },
        }),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new Error(`elevenlabs returned ${response.status}: ${body.slice(0, 300)}`);
      }

      // The request was answered, so it was billed per character. Work the cost
      // out first: if the reply turns out to be unusable the money still counts.
      const usage: Usage = {
        provider: this.name,
        model: `${env.ELEVENLABS_MODEL_ID}:${voiceId}`,
        units: request.text.length,
        unitType: "characters",
        costUsd: Number(
          ((request.text.length / 1000) * env.ELEVENLABS_COST_PER_1K_CHARS).toFixed(6),
        ),
      };

      const payload = (await response.json()) as TimestampsResponse;
      if (!payload.audio_base64) {
        throw new BilledFailureError("elevenlabs returned no audio", usage);
      }

      const audio = Buffer.from(payload.audio_base64, "base64");

      // Prefer the normalized alignment: it accounts for how the model actually
      // spoke the text (number expansion, abbreviations), which is what the
      // captions must line up with.
      const alignment = payload.normalized_alignment ?? payload.alignment ?? null;
      const durationMs = alignment ? lastEndMs(alignment) : 0;

      // Without timings the scene would get a length of 0 (bumped to 0.5s) and the
      // narration would be cut off in the video. Fail loudly instead: the audio is
      // paid for, so the cost is recorded, and the job can be retried or the model
      // changed.
      if (!alignment || durationMs <= 0) {
        throw new BilledFailureError(
          "elevenlabs returned no word timings for this audio. Karaoke captions and " +
            "scene length need them; check the model supports /with-timestamps.",
          usage,
        );
      }

      const words = wordsFromAlignment(alignment);
      log.debug(`${request.text.length} chars → ${durationMs}ms, ${words.length} words`);

      return {
        audio,
        mimeType: mimeTypeFor(env.ELEVENLABS_OUTPUT_FORMAT),
        words,
        durationMs,
        usage,
      } satisfies TtsResult;
    } finally {
      clearTimeout(timeout);
    }
  }
}

function mimeTypeFor(outputFormat: string): string {
  if (outputFormat.startsWith("mp3")) return "audio/mpeg";
  if (outputFormat.startsWith("pcm")) return "audio/wav";
  if (outputFormat.startsWith("opus")) return "audio/ogg";
  return "audio/mpeg";
}

/** Kept for callers that want to assert language support before spending. */
export const ELEVENLABS_LANGUAGES: Language[] = ["id", "en"];
