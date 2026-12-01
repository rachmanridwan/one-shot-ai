/** What a queue handler receives. Deliberately small: no pg-boss types leak in. */
export interface HandlerContext {
  dbJobId: string;
  projectId: string | null;
  sceneId: string | null;
  /** The per-type payload, already unwrapped from the envelope. */
  data: unknown;
  /** Writes 0–100 into the job row for the UI. */
  reportProgress: (progress: number) => Promise<void>;
}

export type JobHandler = (ctx: HandlerContext) => Promise<unknown>;
