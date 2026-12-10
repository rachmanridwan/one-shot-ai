import { z } from "zod";
import { WORKFLOW_PIPELINES } from "./workflows";
import {
  ASPECT_RATIOS,
  ASSET_KINDS,
  ASSET_SOURCES,
  CAPTION_STYLES,
  DURATION_FORMATS,
  JOB_STATUSES,
  JOB_TYPES,
  LANGUAGES,
  PLATFORMS,
  PROJECT_GOALS,
  PROJECT_MODES,
  PROJECT_STATUSES,
  PROJECT_STALE_FLAGS,
  SCENE_STALE_FLAGS,
  SCRIPT_VERSION_SOURCES,
  UNIT_TYPES,
  VISUAL_TYPES,
} from "./enums";

/**
 * Entity contracts.
 *
 * These are the app-facing shapes (camelCase). Drizzle tables in
 * apps/server/src/db/schema.ts are the snake_case persistence mirror; the
 * mapping lives in one place there so neither side drifts.
 */

const id = z.string().min(1);
const iso = z.string().min(1);
/** JSON blobs we don't want to model tightly yet. */
const jsonObject = z.record(z.string(), z.unknown());

// --- Project ---------------------------------------------------------------

export const projectSchema = z.object({
  id,
  topic: z.string().min(1).max(500),
  notes: z.string().max(5000).default(""),
  goal: z.enum(PROJECT_GOALS).default("educate"),
  durationFormat: z.enum(DURATION_FORMATS),
  platform: z.enum(PLATFORMS),
  aspectRatio: z.enum(ASPECT_RATIOS),
  language: z.enum(LANGUAGES).default("id"),
  mode: z.enum(PROJECT_MODES).default("guided"),
  /** The choices that shape this video. Each is optional; null means the plain default. */
  contentTypeId: z.string().nullable().default(null),
  visualStyleId: z.string().nullable().default(null),
  toneId: z.string().nullable().default(null),
  captionStyleId: z.string().nullable().default(null),
  musicMoodId: z.string().nullable().default(null),
  /** Values for the content type's extra details, keyed by each detail's key. */
  contentInputs: z.record(z.string(), z.string()).default({}),
  /** Clips projects: the exact words to be spoken, which the plan may split but never change. */
  dialogue: z.string().default(""),
  /** The uploaded method this project follows, and the kind of video it makes. */
  workflowId: z.string().nullable().default(null),
  pipeline: z.enum(WORKFLOW_PIPELINES).default("narrated"),
  /** Narrator chosen for this project; null = the default voice. */
  voiceId: z.string().nullable().default(null),
  voiceName: z.string().nullable().default(null),
  status: z.enum(PROJECT_STATUSES).default("draft"),
  staleFlags: z.array(z.enum(PROJECT_STALE_FLAGS)).default([]),
  createdAt: iso,
  updatedAt: iso,
});
export type Project = z.infer<typeof projectSchema>;

export const createProjectSchema = projectSchema
  .pick({
    topic: true,
    notes: true,
    goal: true,
    durationFormat: true,
    platform: true,
    aspectRatio: true,
    language: true,
    mode: true,
    contentTypeId: true,
    visualStyleId: true,
    toneId: true,
    captionStyleId: true,
    musicMoodId: true,
    contentInputs: true,
    workflowId: true,
    dialogue: true,
  })
  .partial({
    notes: true,
    goal: true,
    platform: true,
    aspectRatio: true,
    language: true,
    mode: true,
    contentTypeId: true,
    visualStyleId: true,
    toneId: true,
    captionStyleId: true,
    musicMoodId: true,
    contentInputs: true,
    workflowId: true,
    dialogue: true,
  });
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = projectSchema
  .omit({
    id: true,
    createdAt: true,
    updatedAt: true,
    // Style choices go through PATCH /projects/:id/styles, which checks them.
    contentTypeId: true,
    visualStyleId: true,
    toneId: true,
    captionStyleId: true,
    musicMoodId: true,
    contentInputs: true,
    // The workflow goes through PATCH /projects/:id/workflow, which checks it.
    workflowId: true,
    pipeline: true,
  })
  .partial();
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

// --- Angles, hooks, chapters ----------------------------------------------

export const angleSchema = z.object({
  id,
  projectId: id,
  text: z.string().min(1),
  rationale: z.string().nullable().default(null),
  isSelected: z.boolean().default(false),
  createdAt: iso,
});
export type Angle = z.infer<typeof angleSchema>;

export const hookSchema = z.object({
  id,
  projectId: id,
  angleId: id.nullable().default(null),
  /** What the viewer hears. */
  spokenLine: z.string().min(1),
  /** What the viewer sees in the first shot. */
  visualIdea: z.string().min(1),
  /** Text burned onto the opening frame. */
  onScreenText: z.string().nullable().default(null),
  isSelected: z.boolean().default(false),
  createdAt: iso,
});
export type Hook = z.infer<typeof hookSchema>;

export const chapterSchema = z.object({
  id,
  projectId: id,
  order: z.number().int().min(0),
  title: z.string().min(1),
  summary: z.string().default(""),
});
export type Chapter = z.infer<typeof chapterSchema>;

// --- Scene (the central record) -------------------------------------------

/**
 * One version of a project script (or clip plan). Regenerating writes a new version and keeps
 * the old one, scenes and paid media included, so nothing the person paid for is ever thrown away.
 */
export const scriptVersionSchema = z.object({
  id,
  number: z.number().int().min(1),
  label: z.string().default(""),
  source: z.enum(SCRIPT_VERSION_SOURCES),
  sceneCount: z.number().int().min(0),
  isActive: z.boolean(),
  createdAt: iso,
});
export type ScriptVersion = z.infer<typeof scriptVersionSchema>;

export const sceneSchema = z.object({
  id,
  projectId: id,
  chapterId: id.nullable().default(null),
  order: z.number().int().min(0),
  narration: z.string().default(""),
  visualDesc: z.string().default(""),
  onScreenText: z.string().nullable().default(null),
  visualType: z.enum(VISUAL_TYPES).default("ai_image"),
  /** The part of the video this scene belongs to (a content type's beat), if it has one. */
  beat: z.string().nullable().default(null),
  /** Planned length, from the script step. */
  estSeconds: z.number().min(0).default(0),
  /** Clips projects: the video prompt for this clip, and its length in seconds. */
  clipPrompt: z.string().default(""),
  clipSeconds: z.number().int().nullable().default(null),
  /** Real length once voiced; null until step 8 runs. */
  actualSeconds: z.number().min(0).nullable().default(null),
  staleFlags: z.array(z.enum(SCENE_STALE_FLAGS)).default([]),
  createdAt: iso,
  updatedAt: iso,
});
export type Scene = z.infer<typeof sceneSchema>;

/**
 * The LLM's structured-output contract for one scene. Intentionally has no ids
 * or timestamps — the server owns those. This is exactly the JSON shape the
 * script step asks a model to produce, and the same shape the editor renders.
 */
export const sceneDraftSchema = z.object({
  narration: z.string().min(1),
  visualDesc: z.string().min(1),
  onScreenText: z.string().nullable().default(null),
  visualType: z.enum(VISUAL_TYPES).default("ai_image"),
  /** The beat this scene belongs to, when the content type defines beats. */
  beat: z.string().nullable().default(null),
  estSeconds: z.number().positive(),
});
export type SceneDraft = z.infer<typeof sceneDraftSchema>;

export const scriptDraftSchema = z.object({
  scenes: z.array(sceneDraftSchema).min(1),
});
export type ScriptDraft = z.infer<typeof scriptDraftSchema>;

// --- Assets ---------------------------------------------------------------

export const assetMetaSchema = z
  .object({
    prompt: z.string().optional(),
    seed: z.number().optional(),
    model: z.string().optional(),
    mimeType: z.string().optional(),
    bytes: z.number().optional(),
    /** Reference pictures: what the picture is for. */
    role: z.string().optional(),
    /** Word-level timings for voice assets. */
    words: z
      .array(
        z.object({
          word: z.string(),
          startMs: z.number(),
          endMs: z.number(),
        }),
      )
      .optional(),
  })
  .catchall(z.unknown());
export type AssetMeta = z.infer<typeof assetMetaSchema>;

export const assetSchema = z.object({
  id,
  projectId: id,
  sceneId: id.nullable().default(null),
  kind: z.enum(ASSET_KINDS),
  /** Opaque storage key; the adapter turns it into a URL. */
  storageKey: z.string().min(1),
  source: z.enum(ASSET_SOURCES),
  /** 1-based; the newest 5 per scene are retained. */
  version: z.number().int().min(1).default(1),
  isSelected: z.boolean().default(false),
  meta: assetMetaSchema.default({}),
  durationMs: z.number().int().nullable().default(null),
  width: z.number().int().nullable().default(null),
  height: z.number().int().nullable().default(null),
  provider: z.string().nullable().default(null),
  model: z.string().nullable().default(null),
  /** Signed, time-limited URL for preview. Null for assets that are not served. */
  url: z.string().nullable().default(null),
  createdAt: iso,
});
export type Asset = z.infer<typeof assetSchema>;

// --- Review and packaging -------------------------------------------------

export const reviewSuggestionSchema = z.object({
  /** What was scored: a key such as "pacing", or one the content type added. */
  criterion: z.string().min(1),
  issue: z.string(),
  /** A concrete edit the user can apply in one click. */
  fix: z.string(),
  /** Optional scene index the fix targets. */
  sceneOrder: z.number().int().min(0).nullable().default(null),
});
export type ReviewSuggestion = z.infer<typeof reviewSuggestionSchema>;

export const reviewSchema = z.object({
  id,
  projectId: id,
  /** 1–10 per criterion, or null where it does not apply (loopability is short-form only). */
  scores: z.record(z.string(), z.number().min(1).max(10).nullable()),
  overall: z.number().min(1).max(10),
  suggestions: z.array(reviewSuggestionSchema).default([]),
  costEstimateUsd: z.number().min(0).nullable().default(null),
  createdAt: iso,
});
export type Review = z.infer<typeof reviewSchema>;

export const packagingSchema = z.object({
  id,
  projectId: id,
  title: z.string().nullable().default(null),
  titleOptions: z.array(z.string()).default([]),
  thumbnailConcept: z.string().nullable().default(null),
  caption: z.string().nullable().default(null),
  hashtags: z.array(z.string()).default([]),
  createdAt: iso,
  updatedAt: iso,
});
export type Packaging = z.infer<typeof packagingSchema>;

// --- Presets --------------------------------------------------------------


// --- Jobs and usage -------------------------------------------------------

export const jobSchema = z.object({
  id,
  projectId: id.nullable().default(null),
  sceneId: id.nullable().default(null),
  type: z.enum(JOB_TYPES),
  status: z.enum(JOB_STATUSES),
  /** 0–100, for the UI. */
  progress: z.number().min(0).max(100).default(0),
  attempt: z.number().int().min(0).default(0),
  maxAttempts: z.number().int().min(1).default(3),
  input: z.unknown().nullable().default(null),
  output: z.unknown().nullable().default(null),
  error: z.string().nullable().default(null),
  provider: z.string().nullable().default(null),
  createdAt: iso,
  startedAt: iso.nullable().default(null),
  finishedAt: iso.nullable().default(null),
});
export type Job = z.infer<typeof jobSchema>;

export const usageLogSchema = z.object({
  id,
  jobId: id.nullable().default(null),
  projectId: id.nullable().default(null),
  provider: z.string(),
  model: z.string(),
  units: z.number(),
  unitType: z.enum(UNIT_TYPES),
  costUsd: z.number().min(0),
  createdAt: iso,
});
export type UsageLog = z.infer<typeof usageLogSchema>;

/** Shape every capability adapter returns. */
export const usageSchema = z.object({
  provider: z.string(),
  model: z.string(),
  units: z.number(),
  unitType: z.enum(UNIT_TYPES),
  costUsd: z.number().min(0),
});
export type Usage = z.infer<typeof usageSchema>;
