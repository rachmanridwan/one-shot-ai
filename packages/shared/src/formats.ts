import type { AspectRatio, DurationFormat, Platform } from "./enums";

/**
 * Duration is the spine of the whole app: it sets narration budget, scene count,
 * structure and default aspect ratio. Kept as data so prompts, validation and
 * UI all read the same numbers instead of hardcoding them in three places.
 *
 * Word counts come from the PRD, measured at ~2.3 spoken words/sec in Bahasa
 * Indonesia and English (both land close enough at that rate).
 */
export const WORDS_PER_SECOND = 2.3;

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
    narrationWords: [30, 40],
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
    narrationWords: [60, 70],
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
    narrationWords: [120, 140],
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
    narrationWords: [380, 420],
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
    narrationWords: [650, 700],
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
