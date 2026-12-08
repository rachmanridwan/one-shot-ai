import { isCancelled } from "./store";

/** What a queue handler receives. Deliberately small: no pg-boss types leak in. */
export interface HandlerContext {
  dbJobId: string;
  projectId: string | null;
  /** Who started the job, so its spend is charged to them. Null for system jobs. */
  userId: string | null;
  sceneId: string | null;
  /** The per-type payload, already unwrapped from the envelope. */
  data: unknown;
  /** Writes 0–100 into the job row for the UI. */
  reportProgress: (progress: number) => Promise<void>;
}

export type JobHandler = (ctx: HandlerContext) => Promise<unknown>;

/** Thrown when the user cancelled the job; the worker stops quietly, no retry. */
export class CancelledError extends Error {
  constructor(message = "job was cancelled") {
    super(message);
    this.name = "CancelledError";
  }
}

/**
 * Call before every paid request in a loop. Cancelling a job only marks its row,
 * so without this check the work (and the bill) would carry on to the end.
 */
export async function throwIfCancelled(dbJobId: string): Promise<void> {
  if (await isCancelled(dbJobId)) throw new CancelledError();
}
