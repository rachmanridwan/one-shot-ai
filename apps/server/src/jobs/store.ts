import type { JobStatus, JobType } from "@cg/shared";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db } from "../db/client";
import { jobs, type JobInsert, type JobRow } from "../db/schema";

/**
 * The UI's view of a job.
 *
 * pg-boss owns execution and retries; this table exists so the stepper can show
 * status, progress and errors across process restarts without reaching into the
 * pgboss schema.
 */

export interface CreateJobRowInput {
  type: JobType | "system";
  projectId?: string | null;
  userId?: string | null;
  /** What the job was priced at before it started. Null means no cap. */
  quoteUsd?: number | null;
  sceneId?: string | null;
  input?: unknown;
  maxAttempts?: number;
}

export async function createJobRow(input: CreateJobRowInput): Promise<JobRow> {
  const values: JobInsert = {
    type: input.type,
    projectId: input.projectId ?? null,
    userId: input.userId ?? null,
    quoteUsd: input.quoteUsd ?? null,
    sceneId: input.sceneId ?? null,
    input: input.input ?? null,
    maxAttempts: input.maxAttempts ?? 3,
    status: "queued",
  };
  const [row] = await db.insert(jobs).values(values).returning();
  if (!row) throw new Error("failed to insert job row");
  return row;
}

export async function attachQueueJobId(
  id: string,
  queueJobId: string,
): Promise<void> {
  await db.update(jobs).set({ queueJobId }).where(eq(jobs.id, id));
}

export async function markJobActive(id: string): Promise<JobRow | undefined> {
  const [row] = await db
    .update(jobs)
    .set({
      status: "active" satisfies JobStatus,
      startedAt: sql`coalesce(${jobs.startedAt}, now())`,
      attempt: sql`${jobs.attempt} + 1`,
      progress: 0,
      error: null,
    })
    // A cancelled job must stay cancelled even if the queue hands it out again.
    .where(and(eq(jobs.id, id), ne(jobs.status, "cancelled")))
    .returning();
  return row;
}

export async function setJobProgress(
  id: string,
  progress: number,
): Promise<void> {
  await db
    .update(jobs)
    .set({ progress: Math.max(0, Math.min(100, progress)) })
    .where(eq(jobs.id, id));
}

export async function setJobProvider(
  id: string,
  provider: string,
): Promise<void> {
  await db.update(jobs).set({ provider }).where(eq(jobs.id, id));
}

export async function completeJob(
  id: string,
  output: unknown,
): Promise<void> {
  await db
    .update(jobs)
    .set({
      status: "completed" satisfies JobStatus,
      progress: 100,
      output: (output ?? null) as never,
      finishedAt: new Date(),
      error: null,
    })
    // Never overwrite a cancellation with "completed".
    .where(and(eq(jobs.id, id), ne(jobs.status, "cancelled")));
}

export async function failJob(id: string, error: string): Promise<void> {
  await db
    .update(jobs)
    .set({
      status: "failed" satisfies JobStatus,
      error,
      finishedAt: new Date(),
    })
    .where(and(eq(jobs.id, id), ne(jobs.status, "cancelled")));
}

/**
 * Cancels a job from the UI.
 *
 * Needed because a worker killed mid-job leaves its pg-boss lease held: the row
 * would otherwise sit at "active" until the queue's expireInSeconds elapses,
 * which is an hour for renders.
 */
export async function cancelJob(id: string): Promise<JobRow | undefined> {
  const [row] = await db
    .update(jobs)
    .set({
      status: "cancelled" satisfies JobStatus,
      finishedAt: new Date(),
      error: "cancelled",
    })
    .where(eq(jobs.id, id))
    .returning();
  return row;
}

/** True once the user has cancelled this job. Handlers check it between paid calls. */
export async function isCancelled(id: string): Promise<boolean> {
  const [row] = await db
    .select({ status: jobs.status })
    .from(jobs)
    .where(eq(jobs.id, id))
    .limit(1);
  return row?.status === "cancelled";
}

export async function getJob(id: string): Promise<JobRow | undefined> {
  const [row] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  return row;
}

export async function listJobs(limit = 25): Promise<JobRow[]> {
  return db.select().from(jobs).orderBy(desc(jobs.createdAt)).limit(limit);
}

/** Serialises a row into the wire shape (Dates → ISO strings). */
export function toWireJob(row: JobRow) {
  return {
    id: row.id,
    projectId: row.projectId,
    sceneId: row.sceneId,
    type: row.type,
    status: row.status,
    progress: row.progress,
    attempt: row.attempt,
    maxAttempts: row.maxAttempts,
    input: row.input,
    output: row.output,
    error: row.error,
    provider: row.provider,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
  };
}
