import { fal } from "@fal-ai/client";
import type { ClipSettings, Usage } from "@cg/shared";
import { createLogger } from "../logger";
import { BilledFailureError } from "../spend";
import {
  clipFrames,
  clipUsd,
  type ClipProvider,
  type ClipRequest,
  type ClipResult,
  type MediaFile,
  type ReferencePictureProvider,
  type ReferencePictureRequest,
  type ReferencePictureResult,
} from "./clip";
import { downloadBytes, FalResultError, falKey, runFalQueue } from "./fal-queue";
import type { CallOptions } from "./types";

const log = createLogger("clips:fal");

/** Gets a local file to fal, where the model can read it. The URL is public (fal's CDN). */
async function upload(file: MediaFile): Promise<string> {
  fal.config({ credentials: falKey() });
  return fal.storage.upload(new File([file.data], file.name, { type: file.mimeType }));
}

/**
 * Seedance 2.0 on fal: reference pictures and a voice line in, a talking clip out.
 *
 * What was checked before this was written (see docs/ROADMAP.md, Phase 4a): the input fields
 * (`image_urls`, `audio_urls`, `resolution`, `duration` as a string, `aspect_ratio`,
 * `generate_audio`), the output (`video.url`), the price formula, and that uploads through
 * `fal.storage.upload` reach the model. The model speaks the line itself; the audio reference
 * only guides it.
 */
export class SeedanceProvider implements ClipProvider {
  readonly name = "fal";
  get model(): string {
    return "seedance";
  }

  estimateUsd(request: { seconds: number; config: ClipSettings }): number {
    return clipUsd(request.seconds, request.config);
  }

  async generate(request: ClipRequest, _options?: CallOptions): Promise<ClipResult> {
    const { config, seconds } = request;
    const imageUrls = await Promise.all(request.images.map(upload));
    const audioUrl = request.voice ? await upload(request.voice) : null;

    const costUsd = clipUsd(seconds, config);
    const usage: Usage = { provider: "fal", model: config.endpoint, units: seconds, unitType: "seconds", costUsd };

    // Past this point fal has the request. Anything that fails after it finishes was billed.
    let result;
    try {
      result = await runFalQueue(config.endpoint, {
        prompt: request.prompt,
        image_urls: imageUrls,
        ...(audioUrl ? { audio_urls: [audioUrl] } : {}),
        resolution: config.resolution,
        duration: String(seconds),
        aspect_ratio: request.aspectRatio,
        generate_audio: true,
      });
    } catch (error) {
      if (error instanceof FalResultError) throw new BilledFailureError(error.message, usage, { cause: error });
      throw error;
    }

    const url = (result.body.video as { url?: string } | undefined)?.url;
    if (!url) throw new BilledFailureError("fal returned no video", usage);
    let video: Buffer;
    try {
      video = await downloadBytes(url);
    } catch (error) {
      throw new BilledFailureError(error instanceof Error ? error.message : String(error), usage, { cause: error });
    }

    const seed = typeof result.body.seed === "number" ? result.body.seed : null;
    log.info(`${config.endpoint}: ${seconds}s ${config.resolution} in ${result.seconds.toFixed(0)}s, $${costUsd}`);
    return {
      video,
      mimeType: "video/mp4",
      durationMs: Math.round((clipFrames(seconds) / 24) * 1000),
      seed,
      usage,
    };
  }
}

/** Reference pictures through a fal picture model (GPT Image 2 by default), portrait 1024x1536. */
export class FalReferencePictureProvider implements ReferencePictureProvider {
  readonly name = "fal";
  get model(): string {
    return "reference-picture";
  }

  estimateUsd(config: ClipSettings): number {
    return config.referenceUsdPerImage;
  }

  async generate(request: ReferencePictureRequest, _options?: CallOptions): Promise<ReferencePictureResult> {
    const { config } = request;
    const size = { width: 1024, height: 1536 };
    const usage: Usage = {
      provider: "fal",
      model: config.referenceModel,
      units: 1,
      unitType: "images",
      costUsd: config.referenceUsdPerImage,
    };

    let result;
    try {
      result = await runFalQueue(config.referenceModel, {
        prompt: request.prompt,
        image_size: size,
        num_images: 1,
        // The quality and format fields belong to the GPT image models.
        ...(config.referenceModel.startsWith("openai/") ? { quality: config.referenceQuality, output_format: "png" } : {}),
      });
    } catch (error) {
      if (error instanceof FalResultError) throw new BilledFailureError(error.message, usage, { cause: error });
      throw error;
    }

    const first = (result.body.images as Array<{ url?: string; width?: number; height?: number; content_type?: string }> | undefined)?.[0];
    if (!first?.url) throw new BilledFailureError("fal returned no picture", usage);
    let image: Buffer;
    try {
      image = await downloadBytes(first.url);
    } catch (error) {
      throw new BilledFailureError(error instanceof Error ? error.message : String(error), usage, { cause: error });
    }
    return {
      image,
      mimeType: first.content_type ?? "image/png",
      width: first.width ?? size.width,
      height: first.height ?? size.height,
      usage,
    };
  }
}
