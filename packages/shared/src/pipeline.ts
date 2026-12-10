import { z } from "zod";
import {
  angleSchema,
  assetSchema,
  hookSchema,
  packagingSchema,
  projectSchema,
  reviewSchema,
  reviewSuggestionSchema,
  sceneSchema,
  scriptVersionSchema,
} from "./entities";
import { projectStylesSchema, NO_STYLES } from "./styles";
import { WORKFLOW_PIPELINES, workflowLocksSchema } from "./workflows";

/**
 * The text pipeline (steps 2–6).
 *
 * Two different contracts live here and they are deliberately not the same:
 *
 *  - `*DraftSchema` is what a model is asked to return. No ids, no timestamps,
 *    no project references — the model cannot invent our identifiers.
 *  - The response schemas are what the API returns after we have persisted the
 *    drafts and attached ids.
 *
 * Everything the model produces is parsed through a draft schema before it
 * touches the database, so a malformed generation is a failed job with a clear
 * message rather than a half-written project.
 */

export const LLM_TASKS = ["angles", "hooks", "script", "review", "packaging", "clip_plan"] as const;
export type LlmTask = (typeof LLM_TASKS)[number];

// --- Model output contracts ------------------------------------------------

export const angleSetDraftSchema = z.object({
  angles: z
    .array(
      z.object({
        text: z.string().min(1),
        rationale: z.string().default(""),
      }),
    )
    .min(3)
    .max(8),
});
export type AngleSetDraft = z.infer<typeof angleSetDraftSchema>;

export const hookSetDraftSchema = z.object({
  hooks: z
    .array(
      z.object({
        spokenLine: z.string().min(1),
        visualIdea: z.string().min(1),
        onScreenText: z.string().nullable().default(null),
      }),
    )
    .min(3)
    .max(6),
});
export type HookSetDraft = z.infer<typeof hookSetDraftSchema>;

export const reviewDraftSchema = z.object({
  // One score per criterion the content type asks for (the prompt lists them).
  scores: z.record(z.string(), z.number().min(1).max(10).nullable()),
  overall: z.number().min(1).max(10),
  suggestions: z.array(reviewSuggestionSchema).max(8).default([]),
  costEstimateUsd: z.number().min(0).nullable().default(null),
});
export type ReviewDraft = z.infer<typeof reviewDraftSchema>;

export const packagingDraftSchema = z.object({
  titleOptions: z.array(z.string().min(1)).min(3).max(6),
  thumbnailConcept: z.string().min(1),
  caption: z.string().min(1),
  hashtags: z.array(z.string()).max(12).default([]),
});
export type PackagingDraft = z.infer<typeof packagingDraftSchema>;

// --- Job payloads ---------------------------------------------------------

/**
 * The clip plan: the person's dialogue split across clips, and a prompt for each. The model
 * never decides the words (the server checks they are unchanged) or the clip length (that
 * comes from the dialogue's length and later from the real voice).
 */
export const clipPlanDraftSchema = z.object({
  clips: z
    .array(
      z.object({
        dialogue: z.string().min(1),
        clipPrompt: z.string().min(1),
      }),
    )
    .min(1)
    .max(30),
});
export type ClipPlanDraft = z.infer<typeof clipPlanDraftSchema>;

export const llmJobInputSchema = z.object({
  task: z.enum(LLM_TASKS),
});
export type LlmJobInput = z.infer<typeof llmJobInputSchema>;

export const llmJobOutputSchema = z.object({
  task: z.enum(LLM_TASKS),
  provider: z.string(),
  model: z.string(),
  items: z.number().int().min(0),
  tokens: z.number().min(0),
  costUsd: z.number().min(0),
  durationMs: z.number().min(0),
});
export type LlmJobOutput = z.infer<typeof llmJobOutputSchema>;

// --- API responses --------------------------------------------------------

/**
 * One request backs the whole step workspace: the client re-fetches this after
 * every generation or edit rather than stitching several endpoints together.
 */
export const workspaceSchema = z.object({
  project: projectSchema,
  angles: z.array(angleSchema),
  hooks: z.array(hookSchema),
  scenes: z.array(sceneSchema),
  review: reviewSchema.nullable(),
  packaging: packagingSchema.nullable(),
  /** Every generated media asset for this project, newest version first. */
  assets: z.array(assetSchema).default([]),
  /** Music bed mix level (0–1). */
  musicVolume: z.number().min(0).max(1).default(0.12),
  /** When the last render finished, or null if the video was never exported. */
  lastRenderAt: z.string().nullable().default(null),
  /** Which script version that render was made from; a different active version means "changed". */
  lastRenderVersionId: z.string().nullable().default(null),
  /** How many times the active version's edit was saved, and the count the last render was made from. */
  activeEditRevision: z.number().int().min(0).default(0),
  lastRenderEditRevision: z.number().int().min(0).nullable().default(null),
  /** Scenes the edit took off the timeline: nothing is made, priced or counted for them. */
  removedSceneIds: z.array(z.string()).default([]),
  /** Every script version of the project, oldest first, and the one in use. */
  versions: z.array(scriptVersionSchema).default([]),
  activeVersionId: z.string().nullable().default(null),
  /** The project's style choices, resolved to their contents. */
  styles: projectStylesSchema.default(NO_STYLES),
  /** The workflow the project follows, if any (its text stays on the server). */
  workflow: z
    .object({ id: z.string(), name: z.string(), pipeline: z.enum(WORKFLOW_PIPELINES), locks: workflowLocksSchema })
    .nullable()
    .default(null),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const updateSceneInputSchema = z.object({
  narration: z.string().max(2000).optional(),
  visualDesc: z.string().max(1000).optional(),
  onScreenText: z.string().max(200).nullable().optional(),
  order: z.number().int().min(0).optional(),
  /** Clips projects: the prompt for this clip and its length in seconds. */
  clipPrompt: z.string().max(6000).optional(),
  clipSeconds: z.number().int().min(4).max(15).nullable().optional(),
});
export type UpdateSceneInput = z.infer<typeof updateSceneInputSchema>;

export const updatePackagingInputSchema = z.object({
  title: z.string().max(200).nullable().optional(),
  caption: z.string().max(2000).nullable().optional(),
  hashtags: z.array(z.string().max(60)).max(12).optional(),
});
export type UpdatePackagingInput = z.infer<typeof updatePackagingInputSchema>;
