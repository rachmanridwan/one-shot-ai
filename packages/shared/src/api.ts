import { z } from "zod";
import { JOB_TYPES } from "./enums";
import { jobSchema, projectSchema } from "./entities";

/** Wire contracts shared by the API and the SPA. */

export const loginInputSchema = z.object({
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const sessionSchema = z.object({
  authenticated: z.boolean(),
  expiresAt: z.string().nullable().default(null),
});
export type Session = z.infer<typeof sessionSchema>;

/**
 * A project as shown in the list. `progress` is computed from what exists (see
 * `computeProjectProgress`), the same as the workspace stepper, and NOT from the
 * stored `currentStep` counter, which the media steps never advance.
 */
export const projectListItemSchema = projectSchema.extend({
  progress: z.object({
    completed: z.number().int().min(0),
    total: z.number().int().min(1),
    /** The first step that is not fully done. */
    nextStep: z.number().int().min(1),
  }),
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
