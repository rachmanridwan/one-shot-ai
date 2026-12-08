import { env } from "../env";

/**
 * fal's asynchronous queue: submit a request, poll its status URL, read the result.
 *
 * Shared by every fal model that is not the picture provider (clips, reference pictures).
 * The call has three stages with different money consequences, which is why the errors differ:
 *
 * - failing to SUBMIT or to finish means nothing was billed (a plain Error);
 * - a request that FINISHED but whose result cannot be read was billed: `FalResultError`, which
 *   the caller turns into a billed failure so the cost still counts against the budget.
 */

const QUEUE_BASE = "https://queue.fal.run";

export class FalResultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FalResultError";
  }
}

export function falKey(): string {
  if (!env.FAL_KEY) throw new Error("FAL_KEY is empty. Add it to .env, or use the mock provider.");
  return env.FAL_KEY;
}

export interface FalQueueResult {
  requestId: string;
  body: Record<string, unknown>;
  /** Seconds from submit to the result. */
  seconds: number;
}

export async function runFalQueue(
  endpoint: string,
  input: unknown,
  options: { timeoutMs?: number } = {},
): Promise<FalQueueResult> {
  const key = falKey();
  const started = Date.now();

  const submit = await fetch(`${QUEUE_BASE}/${endpoint}`, {
    method: "POST",
    headers: { authorization: `Key ${key}`, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!submit.ok) {
    throw new Error(`fal submit failed ${submit.status}: ${(await submit.text()).slice(0, 400)}`);
  }
  const queued = (await submit.json()) as { request_id?: string; status_url?: string; response_url?: string };
  if (!queued.request_id || !queued.status_url || !queued.response_url) {
    throw new Error("fal did not return queue URLs");
  }

  const deadline = Date.now() + (options.timeoutMs ?? 600_000);
  let delay = 1_000;
  for (;;) {
    if (Date.now() > deadline) throw new Error(`fal ${endpoint} timed out`);
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(4_000, Math.round(delay * 1.4));
    const status = await fetch(queued.status_url, { headers: { authorization: `Key ${key}` } });
    if (!status.ok) continue;
    const state = String(((await status.json()) as { status?: string }).status ?? "").toUpperCase();
    if (state === "COMPLETED") break;
    if (["FAILED", "ERROR", "CANCELLED"].includes(state)) throw new Error(`fal ${endpoint} ${state.toLowerCase()}`);
  }

  const result = await fetch(queued.response_url, { headers: { authorization: `Key ${key}` } });
  if (!result.ok) {
    throw new FalResultError(`fal result failed ${result.status}: ${(await result.text()).slice(0, 300)}`);
  }
  return {
    requestId: queued.request_id,
    body: (await result.json()) as Record<string, unknown>,
    seconds: (Date.now() - started) / 1000,
  };
}

export async function downloadBytes(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) throw new FalResultError(`could not download the result (${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}
