import type { AspectRatio, DurationFormat, Platform } from "./enums";

/**
 * How fast the narrator speaks, in words per second. THE ONE NUMBER to change
 * when calibrating a real voice: every script length target below, the prompts,
 * the mock generator and the on-screen estimates all derive from it.
 *
 * 1.95 words/sec (117 words per minute) is MEASURED for Bahasa Indonesia, not
 * guessed: three real narration scenes (35 words) through ElevenLabs gave
 * 1.98 (Flash v2.5), 1.96 (Flash v2.5, another voice) and 1.89 (Multilingual v2)
 * words/sec, with the natural pauses between sentences included. That is well
 * below the 2.2–2.3 that English guides quote, because Indonesian words are longer.
 *
 * To recalibrate (new voice, model or speed): voice a real project, read the
 * "Measured speaking speed" line on the voice step, and put that value here.
 * `measureWordsPerSecond` computes the same figure from voiced scenes.
 */
export const WORDS_PER_SECOND = 1.95;

/** Script length may land this far under / over the exact target (±8%). */
const WORD_RANGE_SPREAD = 0.08;

/** The word range that should fill `seconds` of narration at the current speed. */
export function narrationWordRange(seconds: number): readonly [number, number] {
  const exact = seconds * WORDS_PER_SECOND;
  return [
    Math.round(exact * (1 - WORD_RANGE_SPREAD)),
    Math.round(exact * (1 + WORD_RANGE_SPREAD)),
  ];
}

/** Whitespace-separated word count — the same rule everywhere. */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/**
 * Seconds of narration for a piece of text at the planned speaking speed.
 * Always computed from the real word count: a language model cannot count its own
 * words reliably (it wrote 42 words and reported ~34), so its own timing is never
 * stored.
 */
export function estSecondsForNarration(text: string): number {
  return Math.round((countWords(text) / WORDS_PER_SECOND) * 10) / 10;
}

/**
 * Is a script close enough to its word budget to accept? Allows `slack` (default
 * 10%) beyond either end of the format's range, since models miss by a few words.
 */
export function scriptLengthWithinSlack(
  words: number,
  format: DurationFormat,
  slack = 0.1,
): boolean {
  const [min, max] = FORMAT_SPECS[format].narrationWords;
  return words >= min * (1 - slack) && words <= max * (1 + slack);
}

/**
 * Real speaking speed from voiced scenes: total words ÷ total real audio seconds.
 * Only scenes that already have real audio count, so a half-voiced project
 * still gives an honest number. Returns null until at least one scene is voiced.
 */
export function measureWordsPerSecond(
  scenes: ReadonlyArray<{ narration: string; actualSeconds: number | null }>,
): { wordsPerSecond: number; words: number; seconds: number; scenes: number } | null {
  let words = 0;
  let seconds = 0;
  let voiced = 0;
  for (const scene of scenes) {
    if (!scene.actualSeconds || scene.actualSeconds <= 0) continue;
    words += countWords(scene.narration);
    seconds += scene.actualSeconds;
    voiced += 1;
  }
  if (voiced === 0 || seconds <= 0) return null;
  return { wordsPerSecond: words / seconds, words, seconds, scenes: voiced };
}

/**
 * Duration is the spine of the whole app: it sets narration budget, scene count,
 * structure and default aspect ratio. Kept as data so prompts, validation and
 * UI all read the same numbers instead of hardcoding them in three places.
 */

export interface FormatSpec {
  readonly format: DurationFormat;
  readonly label: string;
  /** Target wall-clock length. */
  readonly seconds: number;
  /** Inclusive soft range for narration words. */
  readonly narrationWords: readonly [number, number];
  /** Inclusive target range for scene count. */
  readonly scenes: readonly [number, number];
  readonly structure: string;
  readonly defaultPlatforms: readonly Platform[];
  readonly defaultAspectRatio: AspectRatio;
  /** Long-form formats get a chapter outline before scene expansion. */
  readonly usesChapters: boolean;
}

export const FORMAT_SPECS: Readonly<Record<DurationFormat, FormatSpec>> = {
  "15s": {
    format: "15s",
    label: "15 seconds",
    seconds: 15,
    narrationWords: narrationWordRange(15),
    scenes: [3, 5],
    structure: "Hook → payoff",
    defaultPlatforms: ["tiktok", "reels", "shorts"],
    defaultAspectRatio: "9:16",
    usesChapters: false,
  },
  "30s": {
    format: "30s",
    label: "30 seconds",
    seconds: 30,
    narrationWords: narrationWordRange(30),
    scenes: [5, 8],
    structure: "Hook → 1–2 points → CTA",
    defaultPlatforms: ["tiktok", "reels", "shorts"],
    defaultAspectRatio: "9:16",
    usesChapters: false,
  },
  "60s": {
    format: "60s",
    label: "60 seconds",
    seconds: 60,
    narrationWords: narrationWordRange(60),
    scenes: [8, 14],
    structure: "Hook → 3 points → CTA",
    defaultPlatforms: ["tiktok", "reels", "shorts", "facebook"],
    defaultAspectRatio: "9:16",
    usesChapters: false,
  },
  "3m": {
    format: "3m",
    label: "3 minutes",
    seconds: 180,
    narrationWords: narrationWordRange(180),
    scenes: [25, 40],
    structure: "Intro → 3–4 chapters → outro",
    defaultPlatforms: ["youtube", "facebook"],
    defaultAspectRatio: "16:9",
    usesChapters: true,
  },
  "5m": {
    format: "5m",
    label: "5 minutes",
    seconds: 300,
    narrationWords: narrationWordRange(300),
    scenes: [40, 60],
    structure: "Intro → 4–6 chapters → outro",
    defaultPlatforms: ["youtube"],
    defaultAspectRatio: "16:9",
    usesChapters: true,
  },
};

/** Defaults for a freshly created project. */
export const DEFAULT_FORMAT: DurationFormat = "60s";

export function formatSpec(format: DurationFormat): FormatSpec {
  return FORMAT_SPECS[format];
}

/** Seconds implied by a word count at the standard speaking rate. */
export function estimateSecondsFromWords(words: number): number {
  return words / WORDS_PER_SECOND;
}

/** Words implied by a target duration. */
export function estimateWordsFromSeconds(seconds: number): number {
  return Math.round(seconds * WORDS_PER_SECOND);
}

/**
 * Step 4 is "done" when estimated duration lands within ±10% of target.
 * Returns the tolerance window in seconds so the UI and the API agree.
 */
export function durationTolerance(seconds: number, tolerance = 0.1) {
  return {
    min: seconds * (1 - tolerance),
    max: seconds * (1 + tolerance),
  };
}

export function isDurationOnTarget(
  estimatedSeconds: number,
  format: DurationFormat,
  tolerance = 0.1,
): boolean {
  const window = durationTolerance(FORMAT_SPECS[format].seconds, tolerance);
  return estimatedSeconds >= window.min && estimatedSeconds <= window.max;
}

/** Quick mode is the default for short-form; guided for 3 and 5 minute videos. */
export function defaultModeFor(format: DurationFormat): "guided" | "quick" {
  return FORMAT_SPECS[format].seconds >= 180 ? "guided" : "quick";
}

/** "60-second", "3-minute" — for prose, where "60 seconds video" reads wrong. */
export function formatAdjective(format: DurationFormat): string {
  const spec = FORMAT_SPECS[format];
  const unit = spec.seconds < 60 ? "second" : "minute";
  return `${spec.seconds < 60 ? spec.seconds : spec.seconds / 60}-${unit}`;
}

/** Display labels — slugs stay lowercase in data, never in the UI. */
export const PLATFORM_LABELS: Readonly<Record<Platform, string>> = {
  tiktok: "TikTok",
  reels: "Reels",
  shorts: "Shorts",
  youtube: "YouTube",
  facebook: "Facebook",
};

export function platformLabel(platform: Platform): string {
  return PLATFORM_LABELS[platform];
}

export const COMPOSITION_FPS = 30;

/** Pixel dimensions for an aspect ratio at 1080p-class output. */
export function dimensionsFor(aspectRatio: AspectRatio): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case "9:16":
      return { width: 1080, height: 1920 };
    case "16:9":
      return { width: 1920, height: 1080 };
    case "1:1":
      return { width: 1080, height: 1080 };
  }
}
