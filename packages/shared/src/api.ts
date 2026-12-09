import { z } from "zod";
import { JOB_TYPES, USER_ROLES } from "./enums";
import { jobSchema, projectSchema } from "./entities";

/** Wire contracts shared by the API and the SPA. */

export const loginInputSchema = z.object({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(1000),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

/** Who is signed in. Never includes the password hash. */
export const authUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: z.enum(USER_ROLES),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const sessionSchema = z.object({
  authenticated: z.boolean(),
  expiresAt: z.string().nullable().default(null),
  user: authUserSchema.nullable().default(null),
});
export type Session = z.infer<typeof sessionSchema>;

/** A password has to be long enough to matter; there is no other rule. */
export const MIN_PASSWORD_LENGTH = 8;

export const acceptInviteInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(1000),
});
export type AcceptInviteInput = z.infer<typeof acceptInviteInputSchema>;

export const inviteInfoSchema = z.object({
  valid: z.boolean(),
  role: z.enum(USER_ROLES).nullable().default(null),
  expiresAt: z.string().nullable().default(null),
});
export type InviteInfo = z.infer<typeof inviteInfoSchema>;

export const createInviteInputSchema = z.object({
  role: z.enum(USER_ROLES).default("member"),
});
export type CreateInviteInput = z.infer<typeof createInviteInputSchema>;

export const createInviteResponseSchema = z.object({
  id: z.string(),
  /** Shown once. Only its hash is stored. */
  token: z.string(),
  /** App-relative link, for example /invite/abc. The page adds its own origin. */
  path: z.string(),
  role: z.enum(USER_ROLES),
  expiresAt: z.string(),
});
export type CreateInviteResponse = z.infer<typeof createInviteResponseSchema>;

export const userListItemSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: z.enum(USER_ROLES),
  /** Null means the install default. */
  monthlyLimitUsd: z.number().nullable(),
  disabled: z.boolean(),
  createdAt: z.string(),
  lastLoginAt: z.string().nullable(),
  /** Recorded spend this calendar month (UTC), in USD. */
  spentThisMonthUsd: z.number(),
});
export type UserListItem = z.infer<typeof userListItemSchema>;

export const pendingInviteSchema = z.object({
  id: z.string(),
  role: z.enum(USER_ROLES),
  createdAt: z.string(),
  expiresAt: z.string(),
});
export type PendingInvite = z.infer<typeof pendingInviteSchema>;

export const listUsersResponseSchema = z.object({
  users: z.array(userListItemSchema),
  invites: z.array(pendingInviteSchema),
});
export type ListUsersResponse = z.infer<typeof listUsersResponseSchema>;

export const updateUserInputSchema = z.object({
  role: z.enum(USER_ROLES).optional(),
  monthlyLimitUsd: z.number().min(0).max(100000).nullable().optional(),
  disabled: z.boolean().optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserInputSchema>;

/**
 * A project as shown in the list. `progress` is computed from what exists (see
 * `computeProjectProgress`), the same as the workspace stepper. (A stored step counter
 * used to exist; the media steps never advanced it, so it was removed.)
 */
export const projectListItemSchema = projectSchema.extend({
  progress: z.object({
    completed: z.number().int().min(0),
    total: z.number().int().min(1),
    /** The first step that is not fully done. */
    nextStep: z.number().int().min(1),
  }),
  /** What tells one project from another on the Projects page (see projectList.ts). */
  thumbnailUrl: z.string().nullable().default(null),
  excerpt: z.string().default(""),
  sceneCount: z.number().int().min(0).default(0),
  /** What this project has cost so far, from the usage ledger. */
  spentUsd: z.number().min(0).default(0),
  /** One state per step, for the segmented progress. */
  stepStates: z.array(z.enum(["done", "partial", "stale", "todo"])).default([]),
});
export type ProjectListItem = z.infer<typeof projectListItemSchema>;

export const listProjectsResponseSchema = z.object({
  projects: z.array(projectListItemSchema),
});
export type ListProjectsResponse = z.infer<typeof listProjectsResponseSchema>;

export const projectResponseSchema = z.object({
  project: projectSchema,
});
export type ProjectResponse = z.infer<typeof projectResponseSchema>;

export const createJobInputSchema = z.object({
  type: z.enum(JOB_TYPES),
  projectId: z.string().nullable().default(null),
  sceneId: z.string().nullable().default(null),
  /** Free-form per-type payload; validated by the handler. */
  input: z.unknown().default(null),
});
export type CreateJobInput = z.infer<typeof createJobInputSchema>;

export const jobResponseSchema = z.object({
  job: jobSchema,
});
export type JobResponse = z.infer<typeof jobResponseSchema>;

export const listJobsResponseSchema = z.object({
  jobs: z.array(jobSchema),
});
export type ListJobsResponse = z.infer<typeof listJobsResponseSchema>;

/** SSE payloads emitted on /api/jobs/:id/events. */
export type JobEvent =
  | { type: "snapshot"; job: z.infer<typeof jobSchema> }
  | { type: "progress"; progress: number; status: z.infer<typeof jobSchema>["status"] }
  | { type: "done"; job: z.infer<typeof jobSchema> }
  | { type: "error"; message: string };

export const errorResponseSchema = z.object({
  error: z.string(),
  detail: z.unknown().optional(),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

/** Phase 0 smoke test: proves UI → API → queue → worker → storage → back. */
export const smokeJobInputSchema = z.object({
  note: z.string().max(200).default("hello from the queue"),
});
export type SmokeJobInput = z.infer<typeof smokeJobInputSchema>;

export const smokeJobOutputSchema = z.object({
  storageKey: z.string(),
  /** Signed, time-limited URL — proves the storage→browser path works. */
  url: z.string(),
  bytes: z.number(),
  /** Bytes read back from storage, to prove a full round trip. */
  readBackBytes: z.number(),
  roundTripMs: z.number(),
  workerPid: z.number(),
});
export type SmokeJobOutput = z.infer<typeof smokeJobOutputSchema>;
