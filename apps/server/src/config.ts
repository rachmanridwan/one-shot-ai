import {
  budgetSettingsSchema,
  clipSettingsSchema,
  imageSettingsSchema,
  llmSettingsSchema,
  voiceSettingsSchema,
  type BudgetSettings,
  type ClipSettings,
  type ImageSettings,
  type LlmSettings,
  type VoiceSettings,
} from "@cg/shared";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { db } from "./db/client";
import { settings } from "./db/schema";
import { env } from "./env";
import { createLogger } from "./logger";

const log = createLogger("config");

/**
 * Runtime settings: what the Settings screen saves, layered over `.env`.
 *
 * Order of precedence for every field: saved in the app > `.env` > built-in
 * default. API keys are never part of this; they are read from `.env` only.
 */

export const SETTINGS_KEY = {
  llm: "llm",
  voice: "voice",
  images: "images",
  clips: "clips",
  budget: "budget",
} as const;

// --- Defaults from .env ---------------------------------------------------

export function envLlmSettings(): LlmSettings {
  return {
    provider: env.LLM_PROVIDER,
    model: env.LLM_MODEL,
    inputUsdPer1M: env.LLM_INPUT_USD_PER_1M,
    outputUsdPer1M: env.LLM_OUTPUT_USD_PER_1M,
    maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
    reasoningEffort: env.LLM_REASONING_EFFORT,
    temperature: env.LLM_TEMPERATURE ?? null,
  };
}

export function envVoiceSettings(): VoiceSettings {
  return {
    // "say" (macOS speech) is not offered in the app; it behaves like mock here.
    provider: env.TTS_PROVIDER === "elevenlabs" ? "elevenlabs" : "mock",
    modelId: env.ELEVENLABS_MODEL_ID,
    // .env holds one number, the price per 1,000 characters. Read it as credits at
    // a factor of 1; picking a model on the settings screen sets the real factor.
    usdPer1kCredits: env.ELEVENLABS_COST_PER_1K_CHARS,
    creditFactor: 1,
  };
}

export function envImageSettings(): ImageSettings {
  return {
    provider: env.IMAGE_PROVIDER,
    tier: env.IMAGE_TIER,
    draftModel: env.FAL_MODEL_DRAFT,
    finalModel: env.FAL_MODEL_FINAL,
    draftUsdPerMegapixel: env.IMAGE_COST_PER_MEGAPIXEL,
    finalUsdPerMegapixel: env.FAL_COST_FINAL_PER_MP,
  };
}

export function envClipSettings(): ClipSettings {
  return {
    provider: env.CLIPS_PROVIDER,
    endpoint: env.CLIPS_ENDPOINT,
    resolution: env.CLIPS_RESOLUTION,
    usdPer1kTokens: env.CLIPS_USD_PER_1K_TOKENS,
    maxClipSeconds: env.CLIPS_MAX_SECONDS,
    referenceModel: env.CLIPS_REFERENCE_MODEL,
    referenceQuality: env.CLIPS_REFERENCE_QUALITY,
    referenceUsdPerImage: env.CLIPS_REFERENCE_USD_PER_IMAGE,
  };
}

export function envBudgetSettings(): BudgetSettings {
  return {
    perVideoAlertUsd: env.VIDEO_ALERT_USD ?? env.VIDEO_BUDGET_USD,
    userMonthlyLimitUsd: env.MONTHLY_LIMIT_USD,
    installMonthlyLimitUsd: env.INSTALL_MONTHLY_LIMIT_USD,
  };
}

// --- Merging (pure, tested) -----------------------------------------------

/**
 * Saved values win field by field. A saved blob that fails validation (edited by
 * hand, or from an older version) is ignored whole rather than half-applied.
 */
export function mergeSettings<S extends z.ZodObject>(
  schema: S,
  defaults: z.infer<S>,
  saved: unknown,
): { settings: z.infer<S>; saved: boolean } {
  if (saved === null || saved === undefined || typeof saved !== "object") {
    return { settings: defaults, saved: false };
  }
  const parsed = schema.partial().safeParse(saved);
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    return { settings: defaults, saved: false };
  }
  return { settings: { ...defaults, ...parsed.data } as z.infer<S>, saved: true };
}

// --- Storage --------------------------------------------------------------

export async function readSetting(key: string): Promise<unknown> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key)).limit(1);
  return row?.value ?? null;
}

export async function writeSetting(key: string, value: unknown): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value: value as never })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: value as never, updatedAt: new Date() },
    });
}

export async function getLlmSettings(): Promise<{ settings: LlmSettings; saved: boolean }> {
  const merged = mergeSettings(llmSettingsSchema, envLlmSettings(), await readSetting(SETTINGS_KEY.llm));
  return merged;
}

export async function saveLlmSettings(value: LlmSettings): Promise<void> {
  await writeSetting(SETTINGS_KEY.llm, llmSettingsSchema.parse(value));
  log.info(`llm settings saved: model=${value.model}`);
}

export async function getVoiceSettings(): Promise<{ settings: VoiceSettings; saved: boolean }> {
  return mergeSettings(voiceSettingsSchema, envVoiceSettings(), await readSetting(SETTINGS_KEY.voice));
}

export async function saveVoiceSettings(value: VoiceSettings): Promise<void> {
  await writeSetting(SETTINGS_KEY.voice, voiceSettingsSchema.parse(value));
  log.info(`voice settings saved: model=${value.modelId}`);
}

export async function getImageSettings(): Promise<{ settings: ImageSettings; saved: boolean }> {
  return mergeSettings(imageSettingsSchema, envImageSettings(), await readSetting(SETTINGS_KEY.images));
}

export async function saveImageSettings(value: ImageSettings): Promise<void> {
  await writeSetting(SETTINGS_KEY.images, imageSettingsSchema.parse(value));
  log.info(`picture settings saved: provider=${value.provider} tier=${value.tier}`);
}

export async function getClipSettings(): Promise<{ settings: ClipSettings; saved: boolean }> {
  return mergeSettings(clipSettingsSchema, envClipSettings(), await readSetting(SETTINGS_KEY.clips));
}

export async function saveClipSettings(value: ClipSettings): Promise<void> {
  await writeSetting(SETTINGS_KEY.clips, clipSettingsSchema.parse(value));
  log.info(`clip settings saved: provider=${value.provider} ${value.resolution}`);
}

export async function getBudgetSettings(): Promise<{ settings: BudgetSettings; saved: boolean }> {
  return mergeSettings(budgetSettingsSchema, envBudgetSettings(), await readSetting(SETTINGS_KEY.budget));
}

export async function saveBudgetSettings(value: BudgetSettings): Promise<void> {
  await writeSetting(SETTINGS_KEY.budget, budgetSettingsSchema.parse(value));
  log.info(
    `limits saved: alert $${value.perVideoAlertUsd}, per person $${value.userMonthlyLimitUsd}/month, install $${value.installMonthlyLimitUsd}/month`,
  );
}

/** USD for one character of narration under these settings. */
export function voiceUsdPerCharacter(config: VoiceSettings): number {
  return (config.usdPer1kCredits * config.creditFactor) / 1000;
}
