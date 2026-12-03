import type { Usage } from "@cg/shared";
import { env } from "../env";
import { createLogger } from "../logger";
import { BilledFailureError } from "../spend";
import type { CallOptions } from "./types";

const log = createLogger("video:higgsfield");

/**
 * Higgsfield image-to-video.
 *
 * One authenticated, asynchronous API for 50+ models: submit, poll a status URL,
 * read the output URL. The endpoint is configuration rather than code because
 * the catalog rotates — including their own DoP (camera-movement) model, which
 * is billed per generation instead of per second and is much cheaper for
 * animating stills.
 *
 * CAVEAT: request and response field names vary between models, and this was
 * written without a key. The lifecycle handling (auth, polling, output
 * extraction) is generic and tolerant; the request body may need one adjustment
 * against your account's model page before the first successful generation.
 */

export interface MotionRequest {
  /** Publicly reachable still to animate. Higgsfield fetches it. */
  imageUrl: string;
  prompt: string;
  seconds: number;
}

export interface MotionResult {
  video: Buffer;
  mimeType: string;
  durationMs: number;
  usage: Usage;
}

const API_BASE = "https://api.higgsfield.ai";

interface SubmitResponse {
  status?: string;
  request_id?: string;
  status_url?: string;
  cancel_url?: string;
  detail?: unknown;
}

/** Output shapes differ per model, so several plausible locations are checked. */
function extractVideoUrl(payload: unknown): string | null {
  const seen = new Set<unknown>();

  const walk = (node: unknown): string | null => {
    if (!node || typeof node !== "object" || seen.has(node)) return null;
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        const found = walk(item);
        if (found) return found;
      }
      return null;
    }

    const record = node as Record<string, unknown>;
    for (const key of ["video_url", "url", "video", "output", "outputs", "result", "results", "medias"]) {
      const value = record[key];
      if (typeof value === "string" && /^https?:\/\//.test(value) && /\.(mp4|webm|mov)/i.test(value)) {
        return value;
      }
      const nested = walk(value);
      if (nested) return nested;
    }
    return null;
  };

  return walk(payload);
}

export class HiggsfieldVideoProvider {
  readonly name = "higgsfield";
  readonly model = env.HIGGSFIELD_ENDPOINT;

  /**
   * Billed per generation rather than per second, so duration does not change
   * the price and the estimate is the configured rate.
   */
  estimateUsd(_request: MotionRequest): number {
    return env.HIGGSFIELD_COST_PER_GENERATION;
  }

  async animate(request: MotionRequest, options?: CallOptions): Promise<MotionResult> {
    if (!env.HIGGSFIELD_KEY_ID || !env.HIGGSFIELD_KEY_SECRET) {
      throw new Error(
        "HIGGSFIELD_KEY_ID / HIGGSFIELD_KEY_SECRET are empty. Add them, or set VIDEO_MOTION=off.",
      );
    }

    const authorization = `Key ${env.HIGGSFIELD_KEY_ID}:${env.HIGGSFIELD_KEY_SECRET}`;

    const submit = await fetch(`${API_BASE}/${env.HIGGSFIELD_ENDPOINT}`, {
      method: "POST",
      headers: {
        authorization,
        "content-type": "application/json",
        // Stable across retries of the same scene (derived from job + scene). A
        // random key per call, as before, could never de-duplicate a retry.
        "idempotency-key":
          options?.idempotencyKey ?? `cg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      },
      body: JSON.stringify({
        image_url: request.imageUrl,
        prompt: request.prompt,
        duration_seconds: Math.max(4, Math.min(30, Math.round(request.seconds))),
        resolution: env.HIGGSFIELD_RESOLUTION,
        generate_audio: false,
      }),
    });

    if (!submit.ok) {
      throw new Error(
        `higgsfield submit failed ${submit.status}: ${(await submit.text()).slice(0, 400)}`,
      );
    }

    const queued = (await submit.json()) as SubmitResponse;
    if (!queued.status_url && !queued.request_id) {
      throw new Error("higgsfield did not return a request id or status URL");
    }

    const statusPath =
      queued.status_url ?? `/requests/${queued.request_id ?? ""}/status`;
    const statusUrl = statusPath.startsWith("http")
      ? statusPath
      : `${API_BASE}${statusPath.startsWith("/") ? "" : "/"}${statusPath}`;

    const payload = await this.poll(statusUrl, authorization);

    // The generation finished, so it was billed. A missing URL or a failed
    // download below must still count against the budget.
    const seconds = Math.max(4, Math.round(request.seconds));
    const usage: Usage = {
      provider: this.name,
      model: env.HIGGSFIELD_ENDPOINT,
      units: seconds,
      unitType: "seconds",
      costUsd: env.HIGGSFIELD_COST_PER_GENERATION,
    };

    const videoUrl = extractVideoUrl(payload);
    if (!videoUrl) {
      throw new BilledFailureError(
        `higgsfield finished but no video URL was found in the response: ${JSON.stringify(payload).slice(0, 300)}`,
        usage,
      );
    }

    const videoResponse = await fetch(videoUrl);
    if (!videoResponse.ok) {
      throw new BilledFailureError(
        `could not download generated clip (${videoResponse.status})`,
        usage,
      );
    }
    const video = Buffer.from(await videoResponse.arrayBuffer());

    return {
      video,
      mimeType: videoResponse.headers.get("content-type") ?? "video/mp4",
      durationMs: seconds * 1000,
      usage,
    };
  }

  private async poll(statusUrl: string, authorization: string): Promise<unknown> {
    const deadline = Date.now() + 600_000; // video generation is slow
    let delay = 2_000;

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(10_000, Math.round(delay * 1.4));

      const response = await fetch(statusUrl, { headers: { authorization } });
      if (!response.ok) continue;

      const payload = (await response.json()) as { status?: string };
      const state = (payload.status ?? "").toLowerCase();

      if (["completed", "succeeded", "success", "done", "finished"].includes(state)) {
        return payload;
      }
      if (["failed", "error", "cancelled", "canceled"].includes(state)) {
        throw new Error(`higgsfield generation ${state}: ${JSON.stringify(payload).slice(0, 300)}`);
      }
      log.debug(`waiting (${state || "queued"})`);
    }

    throw new Error("higgsfield generation timed out after 600s");
  }
}
