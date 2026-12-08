import type { Job, JobResult } from "pg-boss";
import { ensureStyleOptions } from "./data/styles";
import { ensureOwner } from "./data/users";
import { closeDb } from "./db/client";
import { CancelledError, type JobHandler } from "./jobs/handler";
import { HANDLERS } from "./jobs/handlers";
import {
  QUEUES,
  concurrencyFor,
  startBoss,
  stopBoss,
  type JobEnvelope,
  type QueueName,
} from "./jobs/queues";
import {
  completeJob,
  failJob,
  getJob,
  markJobActive,
  setJobProgress,
} from "./jobs/store";
import { createLogger } from "./logger";
import { isSpendRefusal } from "./spend";

const log = createLogger("worker");

/**
 * Runs one queue job.
 *
 * Failures are classified here rather than thrown, because a `perJobResults`
 * batch must settle each job individually: one bad scene must never fail the
 * other scenes rendering in the same batch.
 */
async function runOne(
  queue: QueueName,
  handler: JobHandler,
  job: Job<JobEnvelope>,
): Promise<JobResult> {
  const dbJobId = job.data?.dbJobId;
  if (!dbJobId) {
    return {
      id: job.id,
      status: "deadletter",
      output: { error: "job payload missing dbJobId" },
    };
  }

  try {
    const row = await markJobActive(dbJobId);
    if (!row) {
      // Cancelled (or deleted) while it sat in the queue: do nothing, never retry.
      log.info(`${queue} job ${dbJobId} was cancelled before it started`);
      return { id: job.id, status: "completed", output: { cancelled: true } };
    }

    const output = await handler({
      dbJobId,
      projectId: row?.projectId ?? null,
      userId: row?.userId ?? null,
      sceneId: row?.sceneId ?? null,
      data: job.data.data,
      reportProgress: (progress) => setJobProgress(dbJobId, progress),
    });

    await completeJob(dbJobId, output);
    log.info(`${queue} job ${dbJobId} completed`);
    return { id: job.id, status: "completed", output: output ?? null };
  } catch (error) {
    if (error instanceof CancelledError) {
      // The row already says "cancelled"; hand the queue a final result so it
      // does not retry, and leave the row alone.
      log.info(`${queue} job ${dbJobId} cancelled, stopped`);
      return { id: job.id, status: "completed", output: { cancelled: true } };
    }

    const message = error instanceof Error ? error.message : String(error);
    log.error(`${queue} job ${dbJobId} failed: ${message}`);

    // A spending limit does not clear by waiting, so retrying would only repeat the
    // refusal (and the backoff) three times. Fail the job now, with the reason.
    if (isSpendRefusal(error)) {
      await failJob(dbJobId, message);
      return { id: job.id, status: "deadletter", output: { error: message } };
    }

    const row = await getJob(dbJobId);
    const attemptsExhausted = !row || row.attempt >= row.maxAttempts;

    if (attemptsExhausted) {
      await failJob(dbJobId, message);
      return { id: job.id, status: "deadletter", output: { error: message } };
    }
    // Hand it back to pg-boss for a backoff retry.
    return { id: job.id, status: "failed", output: { error: message } };
  }
}

async function main() {
  const boss = await startBoss("worker");
  // The worker builds composition props, which read the style preset.
  await ensureOwner();
  await ensureStyleOptions();

  for (const queue of QUEUES) {
    const handler = HANDLERS[queue];
    if (!handler) {
      log.info(`${queue}: no handler yet, queue created but unwatched`);
      continue;
    }

    // N independent workers that each take one job, rather than one worker taking
    // a batch of N and waiting for the slowest before fetching more: a long voice
    // or image job no longer holds up the quick ones next to it.
    const concurrency = concurrencyFor(queue);
    await boss.work<JobEnvelope>(
      queue,
      { batchSize: 1, localConcurrency: concurrency, perJobResults: true },
      async (jobs) =>
        Promise.all(jobs.map((job) => runOne(queue, handler, job))),
    );
    log.info(`${queue}: listening (concurrency ${concurrency})`);
  }

  log.info("worker ready");

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`${signal} received, draining…`);
    await stopBoss();
    await closeDb();
    log.info("worker stopped");
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch(async (error: unknown) => {
  log.error("worker crashed during startup", error);
  await stopBoss().catch(() => undefined);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
