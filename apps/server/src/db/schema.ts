import type {
  AssetKind,
  AssetSource,
  AspectRatio,
  DurationFormat,
  JobStatus,
  JobType,
  Language,
  PaidCapability,
  PaidRequestStatus,
  Platform,
  ProjectGoal,
  ProjectMode,
  ProjectStatus,
  ProjectStaleFlag,
  SceneStaleFlag,
  ScriptVersionSource,
  StyleKind,
  UnitType,
  UserRole,
  VisualType,
  WorkflowInputs,
  WorkflowLocks,
  WorkflowPipeline,
} from "@cg/shared";
import {
  type AnyPgColumn,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Persistence layer.
 *
 * snake_case here, camelCase in the app contracts (@cg/shared). Enum-ish columns
 * are `text` + `$type<>()` on purpose: adding a duration format must never
 * require an ALTER TYPE migration.
 *
 * Column names are written explicitly so a rename in TypeScript can never
 * silently change the database.
 */

const createdAt = timestamp("created_at", { withTimezone: true })
  .notNull()
  .defaultNow();
const updatedAt = timestamp("updated_at", { withTimezone: true })
  .notNull()
  .defaultNow();

/**
 * People who can sign in. Everyone spends the owner's API keys, so a user has no
 * keys of their own; `monthly_limit_usd` caps what they may spend each month
 * (null means the install default). Users are disabled, never deleted, so the
 * spend ledger keeps its history.
 */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Stored lowercase. */
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  /** `scrypt$N$r$p$salt$hash`. */
  passwordHash: text("password_hash").notNull(),
  role: text("role").$type<UserRole>().notNull().default("member"),
  monthlyLimitUsd: doublePrecision("monthly_limit_usd"),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt,
});

/** One-time sign-up links. Only a hash of the token is stored. */
export const invites = pgTable("invites", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: text("token_hash").notNull().unique(),
  role: text("role").$type<UserRole>().notNull().default("member"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  usedBy: uuid("used_by").references(() => users.id, { onDelete: "set null" }),
  createdAt,
});

/**
 * Style choices a person can pick from, edit, copy and archive: content types, visual
 * styles, tones, caption styles and music moods. `payload` has a different shape per
 * `kind` (see packages/shared/src/styles.ts). A row with no owner is shared with
 * everyone on the install; a row with an owner is that person's own. Rows are archived,
 * never deleted, so a project that uses one keeps working.
 */
export const styleOptions = pgTable(
  "style_options",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").$type<StyleKind>().notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    payload: jsonb("payload").notNull().default({}),
    /** Came with the app as starter data. Still fully editable. */
    isSeed: boolean("is_seed").notNull().default(false),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    /** A sample picture made in this style (visual styles only): a storage key. */
    previewKey: text("preview_key"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (table) => [index("style_options_kind_idx").on(table.kind)],
);

/** Legacy: replaced by style_options. Kept only so old projects can be carried over. */
export const presets = pgTable("presets", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  style: jsonb("style").notNull().default({}),
  voice: jsonb("voice").notNull().default({}),
  captions: jsonb("captions").notNull().default({}),
  musicMood: text("music_mood"),
  tone: text("tone"),
  createdAt,
});

/**
 * A written method a person uploaded or pasted (see packages/shared/src/workflows.ts).
 * The app ships none. `instructions` is prepended to what the writer is told. A row with
 * no owner is shared with everyone; one with an owner is that person's own. Rows are
 * archived, never deleted, so a project that follows one keeps working.
 */
export const workflows = pgTable(
  "workflows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    instructions: text("instructions").notNull(),
    pipeline: text("pipeline").$type<WorkflowPipeline>().notNull().default("narrated"),
    inputs: jsonb("inputs").$type<WorkflowInputs>().notNull().default({ dialogue: false, characterImage: false, productImage: false, voiceSample: false }),
    locks: jsonb("locks").$type<WorkflowLocks>().notNull().default({ captionStyle: null, maxClipSeconds: null, resolution: null }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (table) => [index("workflows_owner_idx").on(table.ownerId)],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    topic: text("topic").notNull(),
    notes: text("notes").notNull().default(""),
    goal: text("goal").$type<ProjectGoal>().notNull().default("educate"),
    durationFormat: text("duration_format")
      .$type<DurationFormat>()
      .notNull(),
    platform: text("platform").$type<Platform>().notNull(),
    aspectRatio: text("aspect_ratio").$type<AspectRatio>().notNull(),
    language: text("language").$type<Language>().notNull().default("id"),
    mode: text("mode").$type<ProjectMode>().notNull().default("guided"),
    /**
     * Who owns this project. Nullable in the database only so the migration can add
     * the column to existing rows; `ensureOwner()` fills it at startup and every
     * query filters on it, so a project without an owner is simply invisible.
     */
    ownerId: uuid("owner_id").references(() => users.id),
    /** The owner chose not to be asked again before this video passes the alert amount. */
    alertDismissed: boolean("alert_dismissed").notNull().default(false),
    /** Legacy, replaced by the style choices below; read once to carry old projects over. */
    presetId: uuid("preset_id").references(() => presets.id, {
      onDelete: "set null",
    }),
    contentTypeId: uuid("content_type_id").references(() => styleOptions.id, { onDelete: "set null" }),
    visualStyleId: uuid("visual_style_id").references(() => styleOptions.id, { onDelete: "set null" }),
    toneId: uuid("tone_id").references(() => styleOptions.id, { onDelete: "set null" }),
    captionStyleId: uuid("caption_style_id").references(() => styleOptions.id, { onDelete: "set null" }),
    musicMoodId: uuid("music_mood_id").references(() => styleOptions.id, { onDelete: "set null" }),
    /** Values for the content type's extra details, keyed by each detail's key. */
    contentInputs: jsonb("content_inputs").$type<Record<string, string>>().notNull().default({}),
    /** Clips projects: the exact words to be spoken. The plan may split them, never change them. */
    dialogue: text("dialogue").notNull().default(""),
    /** The uploaded method this project follows, and what kind of video it makes. */
    workflowId: uuid("workflow_id").references(() => workflows.id, { onDelete: "set null" }),
    pipeline: text("pipeline").$type<WorkflowPipeline>().notNull().default("narrated"),
    status: text("status").$type<ProjectStatus>().notNull().default("draft"),
    /**
     * The script version being worked on. Scenes and their media belong to a version, and
     * everything the app shows or spends on reads only this one. Null until a script exists.
     */
    activeVersionId: uuid("active_version_id").references((): AnyPgColumn => scriptVersions.id, { onDelete: "set null" }),
    /** Music bed level, 0–1. Ducking is applied at render time. */
    musicVolume: doublePrecision("music_volume").notNull().default(0.12),
    /**
     * The narrator chosen for this project (provider voice id and a display name,
     * kept because a library voice is not in the account's own voice list). Null
     * means "use the default from settings / .env".
     */
    voiceId: text("voice_id"),
    voiceName: text("voice_name"),
    staleFlags: jsonb("stale_flags")
      .$type<ProjectStaleFlag[]>()
      .notNull()
      .default([]),
    createdAt,
    updatedAt,
  },
  (table) => [
    index("projects_status_idx").on(table.status),
    index("projects_owner_idx").on(table.ownerId),
  ],
);

export const angles = pgTable(
  "angles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    rationale: text("rationale"),
    isSelected: boolean("is_selected").notNull().default(false),
    createdAt,
  },
  (table) => [index("angles_project_idx").on(table.projectId)],
);

export const hooks = pgTable(
  "hooks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    angleId: uuid("angle_id").references(() => angles.id, {
      onDelete: "set null",
    }),
    spokenLine: text("spoken_line").notNull(),
    visualIdea: text("visual_idea").notNull(),
    onScreenText: text("on_screen_text"),
    isSelected: boolean("is_selected").notNull().default(false),
    createdAt,
  },
  (table) => [index("hooks_project_idx").on(table.projectId)],
);

export const chapters = pgTable(
  "chapters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    order: integer("order").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
  },
  (table) => [index("chapters_project_idx").on(table.projectId)],
);

/**
 * A version of a project script or clip plan. Making a new script adds a version and leaves the
 * old ones (their scenes and paid media) in place, so nothing the person paid for is deleted.
 * `edit` is reserved for the timeline edits of that version.
 */
export const scriptVersions = pgTable(
  "script_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** 1, 2, 3 … within the project. */
    number: integer("number").notNull(),
    label: text("label").notNull().default(""),
    source: text("source").$type<ScriptVersionSource>().notNull(),
    edit: jsonb("edit"),
    editRevision: integer("edit_revision").notNull().default(0),
    createdAt,
    updatedAt,
  },
  (table) => [
    unique("script_versions_project_number").on(table.projectId, table.number),
    index("script_versions_project_idx").on(table.projectId),
  ],
);

export const scenes = pgTable(
  "scenes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** The script version this scene belongs to. */
    versionId: uuid("version_id")
      .notNull()
      .references(() => scriptVersions.id, { onDelete: "cascade" }),
    chapterId: uuid("chapter_id").references(() => chapters.id, {
      onDelete: "set null",
    }),
    order: integer("order").notNull(),
    narration: text("narration").notNull().default(""),
    visualDesc: text("visual_desc").notNull().default(""),
    onScreenText: text("on_screen_text"),
    visualType: text("visual_type").$type<VisualType>().notNull().default("ai_image"),
    /** The part of the video this scene belongs to (a content type's beat), if any. */
    beat: text("beat"),
    estSeconds: doublePrecision("est_seconds").notNull().default(0),
    /** Clips projects: the video prompt for this clip and its length in whole seconds. */
    clipPrompt: text("clip_prompt").notNull().default(""),
    clipSeconds: integer("clip_seconds"),
    actualSeconds: doublePrecision("actual_seconds"),
    staleFlags: jsonb("stale_flags")
      .$type<SceneStaleFlag[]>()
      .notNull()
      .default([]),
    createdAt,
    updatedAt,
  },
  (table) => [
    index("scenes_project_order_idx").on(table.projectId, table.order),
    index("scenes_version_idx").on(table.versionId),
    index("scenes_chapter_idx").on(table.chapterId),
  ],
);

export const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sceneId: uuid("scene_id").references(() => scenes.id, {
      onDelete: "cascade",
    }),
    kind: text("kind").$type<AssetKind>().notNull(),
    storageKey: text("storage_key").notNull(),
    source: text("source").$type<AssetSource>().notNull(),
    version: integer("version").notNull().default(1),
    isSelected: boolean("is_selected").notNull().default(false),
    meta: jsonb("meta").notNull().default({}),
    durationMs: integer("duration_ms"),
    width: integer("width"),
    height: integer("height"),
    provider: text("provider"),
    model: text("model"),
    createdAt,
  },
  (table) => [
    index("assets_scene_kind_idx").on(table.sceneId, table.kind),
    index("assets_project_idx").on(table.projectId),
  ],
);

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    scores: jsonb("scores").notNull(),
    overall: doublePrecision("overall").notNull(),
    suggestions: jsonb("suggestions").notNull().default([]),
    costEstimateUsd: doublePrecision("cost_estimate_usd"),
    createdAt,
  },
  (table) => [index("reviews_project_idx").on(table.projectId)],
);

export const packaging = pgTable("packaging", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .unique()
    .references(() => projects.id, { onDelete: "cascade" }),
  title: text("title"),
  titleOptions: jsonb("title_options").notNull().default([]),
  thumbnailConcept: text("thumbnail_concept"),
  caption: text("caption"),
  hashtags: jsonb("hashtags").notNull().default([]),
  createdAt,
  updatedAt,
});

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    sceneId: uuid("scene_id").references(() => scenes.id, {
      onDelete: "set null",
    }),
    /** Who started it. Null for system jobs. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /**
     * What the job was priced at before it started. No call in the job may take its
     * spend past this plus a small margin; null means no cap (jobs from before quotes).
     */
    quoteUsd: doublePrecision("quote_usd"),
    type: text("type").$type<JobType | "system">().notNull(),
    status: text("status").$type<JobStatus>().notNull().default("queued"),
    progress: doublePrecision("progress").notNull().default(0),
    attempt: integer("attempt").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    input: jsonb("input"),
    output: jsonb("output"),
    error: text("error"),
    provider: text("provider"),
    /** pg-boss job id, for cross-referencing the queue. */
    queueJobId: text("queue_job_id"),
    createdAt,
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("jobs_status_idx").on(table.status),
    index("jobs_project_idx").on(table.projectId),
    index("jobs_created_idx").on(table.createdAt),
  ],
);

export const usageLogs = pgTable(
  "usage_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    /** Whose spend this is, so a monthly limit survives deleting the project. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    units: doublePrecision("units").notNull(),
    unitType: text("unit_type").$type<UnitType>().notNull(),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    createdAt,
  },
  (table) => [
    index("usage_project_idx").on(table.projectId),
    index("usage_user_month_idx").on(table.userId, table.createdAt),
    index("usage_created_idx").on(table.createdAt),
  ],
);

/**
 * Pre-flight ledger for every paid provider request.
 *
 * Rows are written *before* the call, so a project's committed spend includes
 * work that is in flight but not yet billed. The budget guard sums this table
 * plus `usage_logs`; without it two concurrent jobs would each pass the check
 * and together blow past the ceiling.
 *
 * `idempotency_key` is derived from the job and the item, not from wall-clock
 * time, so a pg-boss retry maps onto the same row instead of reserving budget
 * twice — and, where the vendor honours it, the vendor dedupes too.
 */
export const paidRequests = pgTable(
  "paid_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    capability: text("capability")
      .$type<PaidCapability>()
      .notNull(),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    provider: text("provider"),
    model: text("model"),
    estimatedUsd: doublePrecision("estimated_usd").notNull().default(0),
    actualUsd: doublePrecision("actual_usd"),
    status: text("status").$type<PaidRequestStatus>().notNull().default("pending"),
    createdAt,
    updatedAt,
  },
  (table) => [
    index("paid_requests_project_idx").on(table.projectId),
    index("paid_requests_status_idx").on(table.status),
  ],
);

/**
 * App-wide choices that are not secrets: which AI model, its prices, which voice
 * model. One row per area (`llm`, `voice`), the value validated by the shared
 * settings schemas. API keys are deliberately NOT stored here; they stay in .env.
 */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull().default({}),
  updatedAt,
});

export type StyleOptionRow = typeof styleOptions.$inferSelect;
export type WorkflowRow = typeof workflows.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type InviteRow = typeof invites.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type ProjectInsert = typeof projects.$inferInsert;
export type AngleRow = typeof angles.$inferSelect;
export type HookRow = typeof hooks.$inferSelect;
export type ScriptVersionRow = typeof scriptVersions.$inferSelect;
export type SceneRow = typeof scenes.$inferSelect;
export type SceneInsert = typeof scenes.$inferInsert;
export type ReviewRow = typeof reviews.$inferSelect;
export type PackagingRow = typeof packaging.$inferSelect;
export type AssetRow = typeof assets.$inferSelect;
export type AssetInsert = typeof assets.$inferInsert;
export type JobRow = typeof jobs.$inferSelect;
export type JobInsert = typeof jobs.$inferInsert;
export type PaidRequestRow = typeof paidRequests.$inferSelect;
export type PaidRequestInsert = typeof paidRequests.$inferInsert;
