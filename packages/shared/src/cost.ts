import { z } from "zod";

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
  alertUsd: number;
}

/** Four decimals is below the smallest charge any provider makes. */
const round = (value: number) => Number(value.toFixed(4));

export function summariseEstimate(input: CostEstimateInput): CostEstimate {
  const expectedUsd = round(
    input.spentUsd + input.voiceToBuyUsd + input.imagesToBuyUsd + input.musicToBuyUsd,
  );
  const worstCaseUsd = round(expectedUsd + input.voiceFullUsd + input.imagesFullUsd);
  return {
    spentUsd: round(input.spentUsd),
    voiceUsd: round(input.voiceToBuyUsd),
    imagesUsd: round(input.imagesToBuyUsd),
    musicUsd: round(input.musicToBuyUsd),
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
  /** Live numbers from the providers. Owner only: they describe the owner's accounts. */
  live: z
    .object({
      elevenlabs: z.custom<Live<ElevenLabsQuota>>(),
      fal: z.custom<Live<FalBalance>>(),
    })
    .nullable(),
});
export type SpendResponse = z.infer<typeof spendResponseSchema>;
