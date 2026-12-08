import type { JobType } from "@cg/shared";
import type { JobRow } from "../db/schema";
import { createLogger } from "../logger";
import type { QueueName } from "./queues";
import { getBoss } from "./queues";
import { attachQueueJobId, createJobRow, failJob } from "./store";

const log = createLogger("enqueue");

const QUEUE_FOR_TYPE: Record<JobType | "system", QueueName> = {
  llm: "llm",
  tts: "tts",
  image: "image",
  video: "video",
  music: "music",
  render: "render",
  system: "system",
};

/** Which queue a job type belongs to. */
export function queueForType(type: JobType | "system"): QueueName {
  return QUEUE_FOR_TYPE[type];
}

export interface EnqueueInput {
  type: JobType | "system";
  /**
   * Required on purpose: a job without a user would spend money that no monthly
   * limit counts. Pass null only for infrastructure jobs that cost nothing.
   */
  userId: string | null;
  /** The job's price, quoted before it was queued. The spend guard holds it to this. */
  quoteUsd?: number | null;
  projectId?: string | null;
  sceneId?: string | null
  data?: unknown;
  maxAttempts?: number;
}

/**
 * Write-then-send.
 *
 * The row is created first so the UI has something to render immediately and so
 * the worker always finds a row when it picks the job up. If the send fails the
 * row is marked failed instead of being left queued forever — a job the UI shows
 * as pending that will never run is worse than an honest error.
 */
export async function enqueueJob(input: EnqueueInput): Promise<JobRow> {
  const row = await createJobRow({
    type: input.type,
    projectId: input.projectId ?? null,
    userId: input.userId,
    quoteUsd: input.quoteUsd ?? null,
    sceneId: input.sceneId ?? null,
    input: input.data ?? null,
    maxAttempts: input.maxAttempts,
  });

  try {
    const queueJobId = await getBoss().send(QUEUE_FOR_TYPE[input.type], {
      dbJobId: row.id,
      data: input.data ?? null,
    });
    if (queueJobId) {
      await attachQueueJobId(row.id, queueJobId);
      log.debug(`queued ${input.type} ${row.id} as ${queueJobId}`);
    }
    return row;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(`failed to enqueue ${input.type} ${row.id}: ${message}`);
    await failJob(row.id, `enqueue failed: ${message}`);
    throw error;
  }
}
