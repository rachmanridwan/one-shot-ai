import type { ImageSettings, Usage } from "@cg/shared";
import { envImageSettings } from "../config";
import { env } from "../env";
import { createLogger } from "../logger";
import { dimensionsForRatio } from "../media/svg";
import { BilledFailureError } from "../spend";
import type { ImageProvider, ImageRequest, ImageResult } from "./image";
import type { CallOptions } from "./types";

const log = createLogger("image:fal");

/**
 * FLUX via fal.
 *
 * fal uses an async queue: POST to submit, poll a status URL, then read a
 * response URL. Doing it in two steps (rather than blocking) is what lets a
 * single request stay inside any sane HTTP timeout, and it survives a slow GPU.
 *
 * Tier decides the model: `draft` is cheap enough to burn on several candidates
 * per scene, `final` is what you re-render once you have picked one.
 */

const QUEUE_BASE = "https://queue.fal.run";

interface SubmitResponse {
  request_id?: string;
  status_url?: string;
  response_url?: string;
  detail?: unknown;
}

interface StatusResponse {
  status?: string;
  error?: unknown;
}

interface ResultResponse {
  images?: Array<{
    url?: string;
    width?: number;
    height?: number;
    content_type?: string;
  }>;
  detail?: unknown;
}

/**
 * Deterministic seed: the same prompt, scene, candidate and salt always give the
 * same number, so a retried job reproduces its picture. A different salt (a new
 * job) gives a different seed, which is what makes "regenerate" produce new art.
 */
export function seedFor(input: ImageRequest): number {
  let h = 2166136261;
  const text = `${input.prompt}#${input.index}#${input.variant}#${input.seedSalt ?? ""}`;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 2_147_483_647;
}

/** The model for the chosen quality tier. */
function modelFor(config: ImageSettings): string {
  return config.tier === "final" ? config.finalModel : config.draftModel;
}

/** USD per megapixel for the chosen quality tier. */
function perMegapixelUsd(config: ImageSettings): number {
  return config.tier === "final" ? config.finalUsdPerMegapixel : config.draftUsdPerMegapixel;
}

export class FalImageProvider implements ImageProvider {
  readonly name = "fal";

  /** The model from .env, for logs. The real choice is `config` on each request. */
  get model(): string {
    return modelFor(envImageSettings());
  }

  /**
   * Billed per megapixel of output, and the output size is decided here, so the
   * estimate is the same arithmetic the usage log will settle with.
   */
  estimateUsd(request: ImageRequest): number {
    const { width, height } = dimensionsForRatio(request.ratio);
    const megapixels = (width * height) / 1_000_000;
    return Number((megapixels * perMegapixelUsd(request.config ?? envImageSettings())).toFixed(6));
  }

  async generate(request: ImageRequest, _options?: CallOptions): Promise<ImageResult> {
    // The queue API has no idempotency header; spend.ts is the double-charge guard.
    if (!env.FAL_KEY) {
      throw new Error(
        "FAL_KEY is empty. Add it, or set IMAGE_PROVIDER=mock to run without a provider.",
      );
    }

    const config = request.config ?? envImageSettings();
    const model = modelFor(config);
    const { width, height } = dimensionsForRatio(request.ratio);

    const submit = await fetch(`${QUEUE_BASE}/${model}`, {
      method: "POST",
      headers: {
        authorization: `Key ${env.FAL_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        prompt: request.prompt,
        image_size: { width, height },
        num_images: 1,
        seed: seedFor(request),
        enable_safety_checker: true,
      }),
    });

    if (!submit.ok) {
      throw new Error(
        `fal submit failed ${submit.status}: ${(await submit.text()).slice(0, 300)}`,
      );
    }

    const queued = (await submit.json()) as SubmitResponse;
    if (!queued.status_url || !queued.response_url) {
      throw new Error("fal did not return queue URLs");
    }

    await this.waitForCompletion(queued.status_url);

    // From here the generation finished, so fal has billed it. Anything that
    // fails below (fetching the result, downloading the picture) must still count
    // against the budget, so the cost is worked out first.
    const perMegapixel = perMegapixelUsd(config);
    const billed = (megapixels: number): Usage => ({
      provider: this.name,
      model,
      units: Number(megapixels.toFixed(2)),
      unitType: "images",
      costUsd: Number((megapixels * perMegapixel).toFixed(6)),
    });
    const requestedMegapixels = (width * height) / 1_000_000;

    const resultResponse = await fetch(queued.response_url, {
      headers: { authorization: `Key ${env.FAL_KEY}` },
    });
    if (!resultResponse.ok) {
      throw new BilledFailureError(
        `fal result failed ${resultResponse.status}`,
        billed(requestedMegapixels),
      );
    }

    const result = (await resultResponse.json()) as ResultResponse;
    const first = result.images?.[0];
    if (!first?.url) {
      throw new BilledFailureError("fal returned no image", billed(requestedMegapixels));
    }

    const imageResponse = await fetch(first.url);
    if (!imageResponse.ok) {
      throw new BilledFailureError(
        `could not download generated image (${imageResponse.status})`,
        billed(requestedMegapixels),
      );
    }

    const image = Buffer.from(await imageResponse.arrayBuffer());
    const megapixels = ((first.width ?? width) * (first.height ?? height)) / 1_000_000;
    const usage = billed(megapixels);

    log.debug(`${model} → ${width}x${height} in ${image.length}B`);

    return {
      image,
      mimeType: first.content_type ?? "image/jpeg",
      width: first.width ?? width,
      height: first.height ?? height,
      usage,
    };
  }

  /** Polls until the queue reports a terminal state. */
  private async waitForCompletion(statusUrl: string): Promise<void> {
    const deadline = Date.now() + 180_000;
    let delay = 500;

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(3_000, Math.round(delay * 1.5));

      const response = await fetch(statusUrl, {
        headers: { authorization: `Key ${env.FAL_KEY}` },
      });
      if (!response.ok) continue;

      const status = (await response.json()) as StatusResponse;
      const state = (status.status ?? "").toUpperCase();

      if (state === "COMPLETED") return;
      if (state === "FAILED" || state === "ERROR" || state === "CANCELLED") {
        throw new Error(`fal generation ${state}: ${JSON.stringify(status.error ?? {})}`);
      }
    }

    throw new Error("fal generation timed out after 180s");
  }
}
