import { createJobInputSchema } from "@cg/shared";
import { desc, eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { currentUser, requireOwner } from "../../auth";
import { db } from "../../db/client";
import { jobs } from "../../db/schema";
import { enqueueJob, queueForType } from "../../jobs/enqueue";
import { getBoss } from "../../jobs/queues";
import { cancelJob, getJob, toWireJob } from "../../jobs/store";

export const jobRoutes = new Hono();

/** A job, but only for the person who started it. */
async function getOwnedJob(c: Context, id: string) {
  const row = await getJob(id);
  return row && row.userId === currentUser(c).id ? row : undefined;
}

/** Statuses after which nothing will change and the stream can close. */
const TERMINAL = new Set(["completed", "failed", "cancelled"]);

jobRoutes.get("/", async (c) => {
  const limit = Math.min(Number(c.req.query("limit") ?? 25) || 25, 100);
  const rows = await db
    .select()
    .from(jobs)
    .where(eq(jobs.userId, currentUser(c).id))
    .orderBy(desc(jobs.createdAt))
    .limit(limit);
  return c.json({ jobs: rows.map(toWireJob) });
});

// Owner only: this accepts any project id and job type, which is for diagnostics.
jobRoutes.post("/", requireOwner, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createJobInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  const row = await enqueueJob({
    type: parsed.data.type,
    userId: currentUser(c).id,
    projectId: parsed.data.projectId,
    sceneId: parsed.data.sceneId,
    data: parsed.data.input,
  });

  return c.json({ job: toWireJob(row) }, 202);
});

jobRoutes.get("/:id", async (c) => {
  const row = await getOwnedJob(c, c.req.param("id"));
  if (!row) return c.json({ error: "not found" }, 404);
  return c.json({ job: toWireJob(row) });
});

/** Cancels a queued or running job. Safe to call on a finished one. */
jobRoutes.post("/:id/cancel", async (c) => {
  const id = c.req.param("id");
  const row = await getOwnedJob(c, id);
  if (!row) return c.json({ error: "not found" }, 404);
  if (TERMINAL.has(row.status)) {
    return c.json({ job: toWireJob(row) });
  }

  // Release the queue lease too, otherwise the worker keeps the job claimed.
  if (row.queueJobId) {
    try {
      await getBoss().cancel(queueForType(row.type), row.queueJobId);
    } catch {
      // A lease we can't release is not a reason to fail the cancel; the row
      // still stops reporting progress and the UI moves on.
    }
  }

  const cancelled = await cancelJob(id);
  return c.json({ job: toWireJob(cancelled ?? row) });
});

/**
 * Live job progress.
 *
 * Polls our mirrored row rather than pgboss, so the UI sees the same status the
 * rest of the app reasons about. Emits only on change, and always ends on a
 * terminal state or a hard deadline so an abandoned tab cannot leak a stream.
 */
jobRoutes.get("/:id/events", async (c) => {
  const id = c.req.param("id");
  if (!(await getOwnedJob(c, id))) return c.json({ error: "not found" }, 404);
  const deadline = Date.now() + 10 * 60 * 1000;

  return streamSSE(c, async (stream) => {
    let signature = "";

    while (!stream.aborted) {
      const row = await getJob(id);

      if (!row) {
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify({ message: "job not found" }),
        });
        break;
      }

      const next = [
        row.status,
        row.progress.toFixed(1),
        row.attempt,
        row.finishedAt?.getTime() ?? 0,
        row.error ?? "",
      ].join("|");

      if (next !== signature) {
        signature = next;
        await stream.writeSSE({
          event: "snapshot",
          data: JSON.stringify({ job: toWireJob(row) }),
        });
      }

      if (TERMINAL.has(row.status) || Date.now() > deadline) break;
      await stream.sleep(400);
    }
  });
});
