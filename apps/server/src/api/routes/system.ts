import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { smokeJobInputSchema } from "@cg/shared";
import { Hono } from "hono";
import { currentUser } from "../../auth";
import { REPO_ROOT } from "../../env";
import { enqueueJob } from "../../jobs/enqueue";
import { toWireJob } from "../../jobs/store";

export const systemRoutes = new Hono();

/**
 * Phase 0 smoke test entry point.
 *
 * Deliberately not part of the product job API (whose `type` enum is the PRD's
 * six capabilities): this is infrastructure verification, and it disappears once
 * the pipeline has real jobs to exercise it.
 */
systemRoutes.post("/smoke", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = smokeJobInputSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  const row = await enqueueJob({
    type: "system",
    userId: currentUser(c).id,
    data: parsed.data,
    maxAttempts: 2,
  });

  return c.json({ job: toWireJob(row) }, 202);
});

/** Authenticated build/runtime facts, shown on the dashboard. */
systemRoutes.get("/info", async (c) => {
  const { QUEUES, concurrencyFor } = await import("../../jobs/queues");
  const { HANDLERS } = await import("../../jobs/handlers");
  const { storage } = await import("../../storage");
  const { env } = await import("../../env");

  return c.json({
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    pid: process.pid,
    uptimeSeconds: Math.round(process.uptime()),
    storageDriver: storage.driver,
    nodeEnv: env.NODE_ENV,
    chromiumMode: env.REMOTION_CHROMIUM_MODE,
    webDistPresent: existsSync(resolve(REPO_ROOT, "apps/web/dist")),
    queues: QUEUES.map((queue) => ({
      name: queue,
      concurrency: concurrencyFor(queue),
      hasWorker: Boolean(HANDLERS[queue]),
    })),
  });
});
