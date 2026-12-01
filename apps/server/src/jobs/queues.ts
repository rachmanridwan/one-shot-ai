import { PgBoss } from "pg-boss";
import type { QueueOptions } from "pg-boss";
import { env } from "../env";
import { createLogger } from "../logger";

const log = createLogger("queue");

/**
 * Queue topology.
 *
 * One Postgres-backed queue per capability so each can carry its own retry
 * policy, timeout and concurrency. `system` is Phase 0 scaffolding for
 * infrastructure test jobs and is the only queue not in the PRD's list.
 */
export const QUEUES = [
  "llm",
  "tts",
  "image",
  "video",
  "music",
  "render",
  "system",
] as const;
export type QueueName = (typeof QUEUES)[number];

const CONCURRENCY: Record<QueueName, number> = {
  llm: env.QUEUE_CONCURRENCY_LLM,
  tts: env.QUEUE_CONCURRENCY_TTS,
  image: env.QUEUE_CONCURRENCY_IMAGE,
  video: env.QUEUE_CONCURRENCY_VIDEO,
  music: env.QUEUE_CONCURRENCY_MUSIC,
  render: env.QUEUE_CONCURRENCY_RENDER,
  system: env.QUEUE_CONCURRENCY_SYSTEM,
};

export function concurrencyFor(queue: QueueName): number {
  return CONCURRENCY[queue];
}

/**
 * 3 retries with exponential backoff, per the PRD. `expireInSeconds` is the
 * job's lease: if a worker dies mid-job the job becomes visible again.
 */
export const QUEUE_OPTIONS: Record<QueueName, Omit<QueueOptions, "name">> = {
  llm: { retryLimit: 3, retryDelay: 2, retryBackoff: true, expireInSeconds: 300 },
  tts: { retryLimit: 3, retryDelay: 5, retryBackoff: true, expireInSeconds: 600 },
  image: { retryLimit: 3, retryDelay: 5, retryBackoff: true, expireInSeconds: 600 },
  video: { retryLimit: 3, retryDelay: 10, retryBackoff: true, expireInSeconds: 1800 },
  music: { retryLimit: 3, retryDelay: 10, retryBackoff: true, expireInSeconds: 900 },
  render: { retryLimit: 2, retryDelay: 30, retryBackoff: true, expireInSeconds: 3600 },
  system: { retryLimit: 2, retryDelay: 2, retryBackoff: true, expireInSeconds: 120 },
};

let instance: PgBoss | null = null;

/**
 * Starts the shared pg-boss client.
 *
 * The API process only sends jobs, so it runs without supervision or cron
 * scheduling; the worker owns both. Keeping maintenance in one place avoids two
 * processes racing over the same housekeeping.
 */
export async function startBoss(role: "api" | "worker"): Promise<PgBoss> {
  if (instance) return instance;

  const boss = new PgBoss({
    connectionString: env.DATABASE_URL,
    schema: "pgboss",
    application_name: `content-generator-${role}`,
    max: role === "worker" ? 10 : 4,
    supervise: role === "worker",
    schedule: role === "worker",
    useListenNotify: false,
  });

  boss.on("error", (error) => {
    log.error("pg-boss error", error);
  });

  await boss.start();

  for (const queue of QUEUES) {
    await boss.createQueue(queue, QUEUE_OPTIONS[queue]);
  }

  instance = boss;
  log.info(`started as ${role} (${QUEUES.length} queues)`);
  return boss;
}

export function getBoss(): PgBoss {
  if (!instance) {
    throw new Error("pg-boss has not been started; call startBoss() first");
  }
  return instance;
}

export async function stopBoss(): Promise<void> {
  if (!instance) return;
  await instance.stop({ graceful: true });
  instance = null;
}

/** Payload shape every queue carries: our own row id, plus the real input. */
export interface JobEnvelope {
  dbJobId: string;
  data: unknown;
}
