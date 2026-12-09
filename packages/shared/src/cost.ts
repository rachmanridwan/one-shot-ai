import { z } from "zod";
import type { ImageSettings, LlmSettings, VoiceSettings } from "./settings";

/**
 * What producing a video costs, in two numbers.
 *
 * - **Expected**: what is already recorded plus what is still to buy at today's
 *   settings. Voice, pictures and music that already exist are NOT bought again,
 *   so asking the question late in a project does not double-count.
 * - **Worst case**: the expected cost plus every voice line and every picture
 *   bought one more time. That is the "I regenerate everything once" case, and
 *   the point past which the per-video alert would ask for confirmation.
 *
 * Pure arithmetic with no I/O, so it is tested directly. The server gathers the
 * inputs from the real price settings and the project's existing media.
 */

export const costEstimateSchema = z.object({
  /** Already recorded against this project (writing, voice, pictures so far). */
  spentUsd: z.number().min(0),
  /** Still to buy: voice for scenes without real narration yet. */
  voiceUsd: z.number().min(0),
  /** Still to buy: candidates for scenes without a real picture yet. */
  imagesUsd: z.number().min(0),
  /** Still to buy: the music bed, if none is chosen. */
  musicUsd: z.number().min(0),
  /** Still to buy: generated clips that do not exist yet (clips projects). */
  clipsUsd: z.number().min(0).default(0),
  /** Spent plus still to buy. */
  expectedUsd: z.number().min(0),
  /** Expected, plus every voice line and every picture bought once more. */
  worstCaseUsd: z.number().min(0),
  /** The per-video alert amount: past this, a click asks before it spends. */
  alertUsd: z.number().min(0),
  expectedWithinAlert: z.boolean(),
  worstCaseWithinAlert: z.boolean(),
});
export type CostEstimate = z.infer<typeof costEstimateSchema>;

export interface CostEstimateInput {
  spentUsd: number;
  /** Voice for scenes that have no real narration yet. */
  voiceToBuyUsd: number;
  /** Voice for every scene, as if none existed. */
  voiceFullUsd: number;
  imagesToBuyUsd: number;
  imagesFullUsd: number;
  musicToBuyUsd: number;
  /** Clips for scenes that have none yet, and for every scene as if none existed. */
  clipsToBuyUsd?: number;
  clipsFullUsd?: number;
  alertUsd: number;
}

/** Four decimals is below the smallest charge any provider makes. */
const round = (value: number) => Number(value.toFixed(4));

export function summariseEstimate(input: CostEstimateInput): CostEstimate {
  const clipsToBuy = input.clipsToBuyUsd ?? 0;
  const expectedUsd = round(
    input.spentUsd + input.voiceToBuyUsd + input.imagesToBuyUsd + input.musicToBuyUsd + clipsToBuy,
  );
  const worstCaseUsd = round(expectedUsd + input.voiceFullUsd + input.imagesFullUsd + (input.clipsFullUsd ?? 0));
  return {
    spentUsd: round(input.spentUsd),
    voiceUsd: round(input.voiceToBuyUsd),
    imagesUsd: round(input.imagesToBuyUsd),
    musicUsd: round(input.musicToBuyUsd),
    clipsUsd: round(clipsToBuy),
    expectedUsd,
    worstCaseUsd,
    alertUsd: input.alertUsd,
    expectedWithinAlert: expectedUsd <= input.alertUsd,
    worstCaseWithinAlert: worstCaseUsd <= input.alertUsd,
  };
}

/**
 * One line of the "estimate vs recorded" report, per provider and model.
 *
 * `recordedUsd` is units × the price you entered in Settings. It is NOT the
 * vendor's invoice, so it can only catch a wrong price when compared with what
 * the vendor's own usage page says.
 */
export const costAccuracyRowSchema = z.object({
  capability: z.string(),
  provider: z.string(),
  model: z.string(),
  calls: z.number().int().min(0),
  /** What the guard reserved before each call. */
  estimatedUsd: z.number().min(0),
  /** What was recorded after each call. */
  recordedUsd: z.number().min(0),
});
export type CostAccuracyRow = z.infer<typeof costAccuracyRowSchema>;

export const costAccuracyResponseSchema = z.object({
  rows: z.array(costAccuracyRowSchema),
});
export type CostAccuracyResponse = z.infer<typeof costAccuracyResponseSchema>;

// --- Spend page -------------------------------------------------------------------

/** A provider's own number, or why there is none. */
export type Live<T> =
  | { status: "ok"; data: T }
  | { status: "not_configured" }
  | { status: "error"; message: string };

export interface ElevenLabsQuota {
  usedCharacters: number;
  limitCharacters: number;
  remainingCharacters: number;
  tier: string;
  /** When the count resets, ISO. Null when the plan has no reset time. */
  resetsAt: string | null;
}

export interface FalBalance {
  balanceUsd: number;
  currency: string;
}

export const spendResponseSchema = z.object({
  month: z.object({
    startsAt: z.string(),
    resetsAt: z.string(),
    userSpentUsd: z.number(),
    userLimitUsd: z.number(),
    /** Only the owner sees what the whole install has spent. */
    installSpentUsd: z.number().nullable(),
    installLimitUsd: z.number().nullable(),
    /** What this person can still spend: the tighter of their limit and the install's. */
    remainingUsd: z.number(),
  }),
  /** This person's spend this month by provider, biggest first. */
  byProvider: z.array(z.object({ provider: z.string(), spentUsd: z.number() })),
  /** This person's projects by spend this month. */
  topProjects: z.array(z.object({ id: z.string(), topic: z.string(), spentUsd: z.number() })),
  /** Average recorded cost of this person's finished videos; null with no history. */
  averageVideoCostUsd: z.number().nullable(),
  /** About how many more average videos fit in what is left this month. */
  videosLeft: z.number().nullable(),
  /** Plain warnings from the live numbers (owner only), such as a balance too low for a typical video. */
  warnings: z.array(z.string()).default([]),
  /** Live numbers from the providers. Owner only: they describe the owner's accounts. */
  live: z
    .object({
      elevenlabs: z.custom<Live<ElevenLabsQuota>>(),
      fal: z.custom<Live<FalBalance>>(),
    })
    .nullable(),
});
export type SpendResponse = z.infer<typeof spendResponseSchema>;

// --- Balance warnings (checked before a paid click) ---------------------------------

export const balanceWarningSchema = z.object({
  code: z.enum(["elevenlabs_characters", "fal_balance"]),
  message: z.string(),
  /** In characters for ElevenLabs, in USD for fal. */
  needed: z.number(),
  available: z.number(),
});
export type BalanceWarning = z.infer<typeof balanceWarningSchema>;

const usd = (value: number) => `$${value.toFixed(value < 0.1 ? 3 : 2)}`;

/**
 * Compares what a job needs with what the providers say is left. A provider that is not
 * set up, or whose numbers could not be read, gives no warning: this is a courtesy
 * before spending, never a reason to block on missing information.
 *
 * - voice: the characters the job will speak (times the model's credit factor, which is
 *   how ElevenLabs counts) against the characters left in the plan;
 * - pictures: the job's price against the fal prepaid balance.
 */
export function findBalanceShortfalls(input: {
  type: string;
  /** Characters the job will voice, already multiplied by the model's credit factor. */
  voiceCredits: number;
  quoteUsd: number;
  elevenlabs: Live<ElevenLabsQuota> | null;
  fal: Live<FalBalance> | null;
}): BalanceWarning[] {
  const warnings: BalanceWarning[] = [];

  if (input.type === "tts" && input.quoteUsd > 0 && input.voiceCredits > 0 && input.elevenlabs?.status === "ok") {
    const left = input.elevenlabs.data.remainingCharacters;
    const needed = Math.ceil(input.voiceCredits);
    if (needed > left) {
      warnings.push({
        code: "elevenlabs_characters",
        needed,
        available: left,
        message: `ElevenLabs has ${left.toLocaleString("en-US")} characters left in its plan and this needs about ${needed.toLocaleString("en-US")}.`,
      });
    }
  }

  if (input.type === "image" && input.quoteUsd > 0 && input.fal?.status === "ok") {
    const balance = input.fal.data.balanceUsd;
    if (input.quoteUsd > balance) {
      warnings.push({
        code: "fal_balance",
        needed: input.quoteUsd,
        available: balance,
        message: `Your fal balance is ${usd(balance)} and this needs about ${usd(input.quoteUsd)}.`,
      });
    }
  }

  return warnings;
}

/**
 * Warnings for the Spend page: is the provider's account too low for another typical
 * video? Owner only, because it reads the owner's accounts. Says nothing when there is
 * no history to call "typical" or no live number to compare with.
 */
export function spendWarnings(input: {
  elevenlabs: Live<ElevenLabsQuota> | null;
  fal: Live<FalBalance> | null;
  /** Average characters of narration in this person's projects, times the credit factor. */
  averageVideoCredits: number | null;
  averageVideoCostUsd: number | null;
}): string[] {
  const warnings: string[] = [];
  if (input.elevenlabs?.status === "ok" && input.averageVideoCredits && input.averageVideoCredits > 0) {
    const left = input.elevenlabs.data.remainingCharacters;
    if (left < input.averageVideoCredits) {
      warnings.push(
        `ElevenLabs has ${left.toLocaleString("en-US")} characters left, and a typical video of yours needs about ${Math.ceil(input.averageVideoCredits).toLocaleString("en-US")}. Voice will run out before the next video is done.`,
      );
    }
  }
  if (input.fal?.status === "ok" && input.averageVideoCostUsd && input.averageVideoCostUsd > 0) {
    if (input.fal.data.balanceUsd < input.averageVideoCostUsd) {
      warnings.push(
        `Your fal balance is ${usd(input.fal.data.balanceUsd)} and a typical video costs about ${usd(input.averageVideoCostUsd)}. Top up before the next one.`,
      );
    }
  }
  return warnings;
}

// --- Cost history of one project ------------------------------------------------------

export const projectCostHistorySchema = z.object({
  totalUsd: z.number(),
  /** One line per job (newest first); spend with no job is grouped at the end. */
  entries: z.array(
    z.object({
      jobId: z.string().nullable(),
      /** What the job did, such as "tts" or "image"; null for spend recorded with no job. */
      type: z.string().nullable(),
      at: z.string(),
      providers: z.array(z.string()),
      /** The models used, such as "openai/gpt-image-2:medium". */
      models: z.array(z.string()).default([]),
      calls: z.number().int(),
      costUsd: z.number(),
    }),
  ),
});
export type ProjectCostHistory = z.infer<typeof projectCostHistorySchema>;

// --- One-click price correction -----------------------------------------------------------

export type PriceCorrection =
  | {
      ok: true;
      section: "llm" | "voice" | "images";
      settings: LlmSettings | VoiceSettings | ImageSettings;
      /** What changed, in words, for the confirmation line. */
      summary: string;
    }
  | { ok: false; reason: string };

const scaled = (value: number, factor: number) => Number((value * factor).toPrecision(6));

/**
 * Works out the corrected price for a ledger row whose recorded cost is off by `factor`
 * (what the provider says divided by what was recorded). It only applies to the model
 * that is currently set in Settings, because that is the price being edited; an older
 * model's row cannot be fixed by changing today's price. Past records are not rewritten:
 * only costs recorded from now on use the new price.
 */
export function correctedPrice(
  row: { capability: string; model: string },
  factor: number,
  current: { llm: LlmSettings; voice: VoiceSettings; images: ImageSettings },
): PriceCorrection {
  if (!Number.isFinite(factor) || factor <= 0) return { ok: false, reason: "There is no factor to apply." };

  if (row.capability === "llm") {
    if (row.model !== current.llm.model) {
      return { ok: false, reason: `Settings now use ${current.llm.model}, not ${row.model}.` };
    }
    const next = {
      ...current.llm,
      inputUsdPer1M: scaled(current.llm.inputUsdPer1M, factor),
      outputUsdPer1M: scaled(current.llm.outputUsdPer1M, factor),
    };
    if (next.inputUsdPer1M > 1000 || next.outputUsdPer1M > 1000) return { ok: false, reason: "That price would be above the allowed maximum." };
    return {
      ok: true,
      section: "llm",
      settings: next,
      summary: `Input ${usd(next.inputUsdPer1M)} and output ${usd(next.outputUsdPer1M)} per million tokens.`,
    };
  }

  if (row.capability === "tts") {
    if (row.model !== current.voice.modelId) {
      return { ok: false, reason: `Settings now use ${current.voice.modelId}, not ${row.model}.` };
    }
    const next = { ...current.voice, usdPer1kCredits: scaled(current.voice.usdPer1kCredits, factor) };
    if (next.usdPer1kCredits > 100) return { ok: false, reason: "That price would be above the allowed maximum." };
    return { ok: true, section: "voice", settings: next, summary: `1,000 credits are now worth ${usd(next.usdPer1kCredits)}.` };
  }

  if (row.capability === "image") {
    const tier = row.model === current.images.draftModel ? "draft" : row.model === current.images.finalModel ? "final" : null;
    if (!tier) return { ok: false, reason: `Settings now use ${current.images.draftModel} and ${current.images.finalModel}, not ${row.model}.` };
    const next =
      tier === "draft"
        ? { ...current.images, draftUsdPerMegapixel: scaled(current.images.draftUsdPerMegapixel, factor) }
        : { ...current.images, finalUsdPerMegapixel: scaled(current.images.finalUsdPerMegapixel, factor) };
    const value = tier === "draft" ? next.draftUsdPerMegapixel : next.finalUsdPerMegapixel;
    if (value > 100) return { ok: false, reason: "That price would be above the allowed maximum." };
    return { ok: true, section: "images", settings: next, summary: `The ${tier} picture price is now ${usd(value)} per megapixel.` };
  }

  return { ok: false, reason: "This kind of purchase has no price setting to change." };
}
