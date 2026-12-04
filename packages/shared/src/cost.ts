import { z } from "zod";

/**
 * What producing a video costs, in two numbers.
 *
 * - **Expected**: what is already recorded plus what is still to buy at today's
 *   settings. Voice, pictures and music that already exist are NOT bought again,
 *   so asking the question late in a project does not double-count.
 * - **Worst case**: the expected cost plus every voice line and every picture
 *   bought one more time. That is the "I regenerate everything once" case, and
 *   it is what the per-video budget has to be able to absorb.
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
  budgetUsd: z.number().min(0),
  expectedWithinBudget: z.boolean(),
  worstCaseWithinBudget: z.boolean(),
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
  budgetUsd: number;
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
    budgetUsd: input.budgetUsd,
    expectedWithinBudget: expectedUsd <= input.budgetUsd,
    worstCaseWithinBudget: worstCaseUsd <= input.budgetUsd,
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
