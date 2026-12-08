import { z } from "zod";

/**
 * App settings: the non-secret choices (which AI model, what it costs, which voice
 * model) that used to live only in `.env`. API KEYS ARE NOT HERE and never leave
 * the server; the settings screen only learns whether a key is set.
 *
 * Every field has a default that matches `.env`, so a fresh install behaves
 * exactly as before and the screen only overrides what you change.
 */

export const REASONING_EFFORTS = [
  "",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

// --- AI writing (LLM) -----------------------------------------------------

export const LLM_PROVIDERS = ["mock", "openai"] as const;
export type LlmProviderName = (typeof LLM_PROVIDERS)[number];

export const llmSettingsSchema = z.object({
  /**
   * Who writes: `mock` is a built-in stand-in that returns canned text and costs
   * nothing; `openai` calls the real model (needs the key in .env).
   */
  provider: z.enum(LLM_PROVIDERS),
  model: z.string().trim().min(1, "choose a model"),
  /** USD per 1 million tokens we send. Copied from the provider's pricing page. */
  inputUsdPer1M: z.number().min(0).max(1000),
  /** USD per 1 million tokens the model writes. */
  outputUsdPer1M: z.number().min(0).max(1000),
  /** Hard cap on one reply; the budget guard reserves for exactly this size. */
  maxOutputTokens: z.number().int().min(256).max(128_000),
  /** "" = do not send it (models that think reject some values). */
  reasoningEffort: z.enum(REASONING_EFFORTS),
  /** 0–2, or null = do not send it. */
  temperature: z.number().min(0).max(2).nullable(),
});
export type LlmSettings = z.infer<typeof llmSettingsSchema>;

export const llmSettingsResponseSchema = z.object({
  baseUrl: z.string(),
  keySet: z.boolean(),
  /** What the app will actually use right now (saved settings over `.env`). */
  settings: llmSettingsSchema,
  /** False while nothing has been saved: the values come from `.env`. */
  saved: z.boolean(),
});
export type LlmSettingsResponse = z.infer<typeof llmSettingsResponseSchema>;

export const modelOptionSchema = z.object({
  id: z.string(),
});
export type ModelOption = z.infer<typeof modelOptionSchema>;

// --- Voice (text to speech) -----------------------------------------------

export const VOICE_PROVIDERS = ["mock", "elevenlabs"] as const;
export type VoiceProviderName = (typeof VOICE_PROVIDERS)[number];

export const voiceSettingsSchema = z.object({
  /**
   * Who speaks: `mock` makes placeholder beeps (free, ignores the narrator you
   * chose); `elevenlabs` makes the real narration and spends credits.
   */
  provider: z.enum(VOICE_PROVIDERS),
  /** Provider model id, for example `eleven_flash_v2_5`. */
  modelId: z.string().trim().min(1, "choose a voice model"),
  /**
   * What 1,000 credits are worth to you in USD (plan price ÷ plan credits × 1000;
   * Starter: $6 ÷ 30,000 credits = 0.20). Multiplied by the model's credit factor
   * to get the cost per 1,000 characters.
   */
  usdPer1kCredits: z.number().min(0).max(100),
  /** Credits one character costs on this model (Flash 0.5, Multilingual 1). */
  creditFactor: z.number().min(0).max(10),
});
export type VoiceSettings = z.infer<typeof voiceSettingsSchema>;

export const voiceSettingsResponseSchema = z.object({
  keySet: z.boolean(),
  settings: voiceSettingsSchema,
  saved: z.boolean(),
});
export type VoiceSettingsResponse = z.infer<typeof voiceSettingsResponseSchema>;

export const voiceModelOptionSchema = z.object({
  id: z.string(),
  name: z.string(),
  creditFactor: z.number(),
  supportsIndonesian: z.boolean(),
  languageCount: z.number().int(),
});
export type VoiceModelOption = z.infer<typeof voiceModelOptionSchema>;

/** One narrator the user can pick. */
export const voiceOptionSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().default(null),
  gender: z.string().nullable().default(null),
  accent: z.string().nullable().default(null),
  age: z.string().nullable().default(null),
  useCase: z.string().nullable().default(null),
  /** Language the voice is labelled with, when the provider says. */
  language: z.string().nullable().default(null),
  /** A short sample clip the browser can play. */
  previewUrl: z.string().nullable().default(null),
  /** `account` = already in your voices, `library` = the provider's public library. */
  source: z.enum(["account", "library"]),
});
export type VoiceOption = z.infer<typeof voiceOptionSchema>;

export const voiceListResponseSchema = z.object({
  voices: z.array(voiceOptionSchema),
  hasMore: z.boolean().default(false),
  /** Why the list may be empty (no key, mock provider). */
  note: z.string().nullable().default(null),
});
export type VoiceListResponse = z.infer<typeof voiceListResponseSchema>;

// --- Pictures ---------------------------------------------------------------

export const IMAGE_PROVIDERS = ["mock", "fal"] as const;
export type ImageProviderName = (typeof IMAGE_PROVIDERS)[number];

export const IMAGE_TIERS = ["draft", "final"] as const;
export type ImageTier = (typeof IMAGE_TIERS)[number];

export const imageSettingsSchema = z.object({
  /**
   * Who draws: `mock` makes flat placeholder art (free); `fal` makes real
   * pictures and is charged per picture (needs the key in .env).
   */
  provider: z.enum(IMAGE_PROVIDERS),
  /** `draft` uses the fast cheap model for every picture; `final` the better one. */
  tier: z.enum(IMAGE_TIERS),
  draftModel: z.string().trim().min(1, "enter the draft model"),
  finalModel: z.string().trim().min(1, "enter the final model"),
  /** USD per megapixel of picture, from the provider's pricing page. */
  draftUsdPerMegapixel: z.number().min(0).max(100),
  finalUsdPerMegapixel: z.number().min(0).max(100),
});
export type ImageSettings = z.infer<typeof imageSettingsSchema>;

export const imageSettingsResponseSchema = z.object({
  keySet: z.boolean(),
  settings: imageSettingsSchema,
  saved: z.boolean(),
});
export type ImageSettingsResponse = z.infer<typeof imageSettingsResponseSchema>;

// --- Generated clips ------------------------------------------------------------

export const CLIP_PROVIDERS = ["mock", "fal"] as const;
export type ClipProviderName = (typeof CLIP_PROVIDERS)[number];

export const clipSettingsSchema = z.object({
  /** `mock` makes a tiny placeholder clip for free; `fal` makes real clips and is billed per clip. */
  provider: z.enum(CLIP_PROVIDERS),
  /** The fal endpoint that makes the clip from references, audio and a prompt. */
  endpoint: z.string().trim().min(1, "enter the clip endpoint"),
  resolution: z.enum(["480p", "720p"]),
  /** USD per 1,000 tokens; a clip is width x height x seconds x 24 / 1024 tokens. */
  usdPer1kTokens: z.number().min(0).max(10),
  /** Longest clip this install makes, in seconds (the model allows 15). */
  maxClipSeconds: z.number().int().min(4).max(15),
  /** The picture model for reference pictures, its quality and its price per picture. */
  referenceModel: z.string().trim().min(1, "enter the picture model"),
  referenceQuality: z.enum(["low", "medium", "high"]),
  referenceUsdPerImage: z.number().min(0).max(5),
});
export type ClipSettings = z.infer<typeof clipSettingsSchema>;

export const clipSettingsResponseSchema = z.object({
  keySet: z.boolean(),
  settings: clipSettingsSchema,
  saved: z.boolean(),
});
export type ClipSettingsResponse = z.infer<typeof clipSettingsResponseSchema>;

// --- Budget -----------------------------------------------------------------

/**
 * Spending limits. Three different jobs, kept apart on purpose:
 *
 * - the per-video alert only asks before a click that would take a video past it, and
 *   never refuses anything;
 * - the monthly limits are the only thing that refuses deliberate work, per person and
 *   for the whole install;
 * - a job may never spend more than its own up-front price, which is what stops a
 *   runaway loop (that rule has no setting).
 */
export const budgetSettingsSchema = z.object({
  /** Ask for confirmation before a click that takes one video past this total. */
  perVideoAlertUsd: z.number().min(0).max(1000),
  /** Default most one person may spend per calendar month (UTC). */
  userMonthlyLimitUsd: z.number().min(0).max(100000),
  /** Most the whole install may spend per calendar month (UTC). */
  installMonthlyLimitUsd: z.number().min(0).max(100000),
});
export type BudgetSettings = z.infer<typeof budgetSettingsSchema>;

export const budgetSettingsResponseSchema = z.object({
  settings: budgetSettingsSchema,
  saved: z.boolean(),
});
export type BudgetSettingsResponse = z.infer<typeof budgetSettingsResponseSchema>;
