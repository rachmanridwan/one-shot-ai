import { z } from "zod";
import { assetSchema } from "./entities";

/**
 * Media pipeline contracts (steps 7–10).
 *
 * Generation is per scene, not per project: regenerating one bad visual must not
 * cost the other forty. Every input therefore accepts an optional scene list and
 * defaults to "all scenes".
 */

export const voiceJobInputSchema = z.object({
  /** Omit to voice every scene in the project. */
  sceneIds: z.array(z.string()).optional(),
  /** Overrides the provider's default voice. */
  voiceId: z.string().nullable().optional(),
});
export type VoiceJobInput = z.infer<typeof voiceJobInputSchema>;

export const visualsJobInputSchema = z.object({
  sceneIds: z.array(z.string()).optional(),
  /** Candidates per scene. The first is auto-selected; the rest are alternatives. */
  variants: z.number().int().min(1).max(4).default(2),
});
export type VisualsJobInput = z.infer<typeof visualsJobInputSchema>;

export const musicJobInputSchema = z.object({
  mood: z.string().nullable().optional(),
  /** Defaults to the project's script length. */
  seconds: z.number().min(4).max(600).optional(),
});
export type MusicJobInput = z.infer<typeof musicJobInputSchema>;

/**
 * Motion clips (optional, step 9b).
 *
 * Same shape as visuals because it is the same operation from the editor's point
 * of view: pick scenes, get animated versions, choose one.
 */
export const motionJobInputSchema = z.object({
  sceneIds: z.array(z.string()).optional(),
  /** Clips are billed per second or per generation, so length is explicit. */
  seconds: z.number().min(3).max(30).optional(),
});
export type MotionJobInput = z.infer<typeof motionJobInputSchema>;

export const mediaJobOutputSchema = z.object({
  kind: z.enum(["voice", "image", "music"]),
  provider: z.string(),
  model: z.string(),
  scenes: z.number().int().min(0),
  assets: z.number().int().min(0),
  totalMs: z.number().min(0),
  costUsd: z.number().min(0),
});
export type MediaJobOutput = z.infer<typeof mediaJobOutputSchema>;

/** Assets grouped the way the editor consumes them. */
export const sceneAssetsSchema = z.object({
  voice: z.array(assetSchema).default([]),
  image: z.array(assetSchema).default([]),
});
export type SceneAssets = z.infer<typeof sceneAssetsSchema>;

export const selectAssetInputSchema = z.object({
  assetId: z.string().min(1),
});
export type SelectAssetInput = z.infer<typeof selectAssetInputSchema>;

export const applyPresetInputSchema = z.object({
  presetId: z.string().min(1),
});
export type ApplyPresetInput = z.infer<typeof applyPresetInputSchema>;

export const musicSettingsSchema = z.object({
  /** 0–1; the composition ducks this under narration. */
  volume: z.number().min(0).max(1),
  assetId: z.string().nullable().default(null),
});
export type MusicSettings = z.infer<typeof musicSettingsSchema>;

export const renderProjectInputSchema = z.object({
  projectId: z.string().min(1),
});
export type RenderProjectInput = z.infer<typeof renderProjectInputSchema>;
