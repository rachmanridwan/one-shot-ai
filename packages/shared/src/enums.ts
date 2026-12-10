/**
 * Canonical enum-ish value lists.
 *
 * These are plain `as const` tuples so they can be used three ways without
 * duplication: as Zod enums, as TypeScript unions, and as `text()` columns with
 * `$type<>()` in Drizzle. Deliberately not Postgres enums — adding a value to a
 * video-format list should never require an `ALTER TYPE` migration.
 */

export const DURATION_FORMATS = ["15s", "30s", "60s", "3m", "5m"] as const;
export type DurationFormat = (typeof DURATION_FORMATS)[number];

export const PLATFORMS = [
  "tiktok",
  "reels",
  "shorts",
  "youtube",
  "facebook",
] as const;
export type Platform = (typeof PLATFORMS)[number];

export const ASPECT_RATIOS = ["9:16", "16:9", "1:1"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

export const LANGUAGES = ["id", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

export const PROJECT_GOALS = ["educate", "entertain", "promote"] as const;
export type ProjectGoal = (typeof PROJECT_GOALS)[number];

export const USER_ROLES = ["owner", "member"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const PROJECT_MODES = ["guided", "quick"] as const;
export type ProjectMode = (typeof PROJECT_MODES)[number];

export const PROJECT_STATUSES = [
  "draft",
  "in_progress",
  "rendering",
  "completed",
  "archived",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const VISUAL_TYPES = [
  "ai_image",
  "ai_image_animated",
  "ai_video",
  "upload",
] as const;
export type VisualType = (typeof VISUAL_TYPES)[number];

export const ASSET_KINDS = [
  "voice",
  "image",
  "video",
  "music",
  "sfx",
  "render",
  "thumbnail",
  /** A picture that tells a generated clip who or what to show (project level). */
  "reference",
] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const ASSET_SOURCES = ["ai", "upload"] as const;
export type AssetSource = (typeof ASSET_SOURCES)[number];

export const JOB_TYPES = [
  "llm",
  "tts",
  "image",
  "video",
  "music",
  "render",
] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_STATUSES = [
  "queued",
  "active",
  "completed",
  "failed",
  "cancelled",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const CAPTION_STYLES = ["karaoke", "plain", "bold", "pop", "minimal", "off"] as const;
export type CaptionStyle = (typeof CAPTION_STYLES)[number];

/** Staleness on a single scene's generated media. */
/** How a script version came to be: written by the AI, or copied from another one. */
export const SCRIPT_VERSION_SOURCES = ["script", "clip_plan", "duplicate"] as const;
export type ScriptVersionSource = (typeof SCRIPT_VERSION_SOURCES)[number];

export const SCENE_STALE_FLAGS = ["voice", "visual", "captions"] as const;
export type SceneStaleFlag = (typeof SCENE_STALE_FLAGS)[number];

/** Staleness on whole-project text outputs. */
export const PROJECT_STALE_FLAGS = ["review", "packaging"] as const;
export type ProjectStaleFlag = (typeof PROJECT_STALE_FLAGS)[number];

export const UNIT_TYPES = [
  "tokens",
  "characters",
  "seconds",
  "images",
  "renders",
  "tracks",
] as const;
export type UnitType = (typeof UNIT_TYPES)[number];

/**
 * Capabilities that can cost money. Same list as `JOB_TYPES` minus `render`,
 * which is billed in local CPU time rather than currency.
 */
export const PAID_CAPABILITIES = ["llm", "tts", "image", "music", "video"] as const;
export type PaidCapability = (typeof PAID_CAPABILITIES)[number];

/**
 * Lifecycle of a reserved paid request.
 *
 * `pending` holds budget while the request is in flight, `succeeded` is settled
 * by the usage log, `failed` releases the hold, and `blocked` records an attempt
 * the budget guard refused before it reached the provider.
 */
export const PAID_REQUEST_STATUSES = [
  "pending",
  "succeeded",
  "failed",
  "blocked",
] as const;
export type PaidRequestStatus = (typeof PAID_REQUEST_STATUSES)[number];
