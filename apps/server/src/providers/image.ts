import type { AspectRatio, ImageSettings, Usage } from "@cg/shared";
import { renderSceneArtwork } from "../media/svg";
import type { CallOptions } from "./types";

/**
 * Image capability.
 *
 * The mock renders deterministic SVG artwork: real files, real dimensions, no
 * key and no network. A real provider returns PNG/WebP bytes and sets the same
 * fields, so nothing downstream changes.
 */

export interface ImageRequest {
  prompt: string;
  ratio: AspectRatio;
  /** Scene position, used for the on-artwork label and seed. */
  index: number;
  /** Which candidate this is within one batch. */
  variant: number;
  /**
   * Mixed into the random seed. The caller passes the job id: a retry of the same
   * job reproduces the same picture, a new job (regenerate) gets new art. Without
   * it, regenerating re-buys the identical image.
   */
  seedSalt?: string;
  /** Model, tier and price in force (saved settings over .env). */
  config?: ImageSettings;
}

export interface ImageResult {
  image: Buffer;
  mimeType: string;
  width: number;
  height: number;
  usage: Usage;
}

export interface ImageProvider {
  readonly name: string;
  readonly model: string;
  /** Pre-flight cost estimate; omitted by providers that are free. */
  estimateUsd?(request: ImageRequest): number;
  generate(request: ImageRequest, options?: CallOptions): Promise<ImageResult>;
}

export class MockImageProvider implements ImageProvider {
  readonly name = "mock";
  readonly model = "svg-artwork-v1";

  async generate(request: ImageRequest): Promise<ImageResult> {
    const artwork = renderSceneArtwork({
      prompt: request.prompt,
      ratio: request.ratio,
      index: request.index,
      variant: request.variant,
    });

    return {
      image: Buffer.from(artwork.svg, "utf8"),
      mimeType: "image/svg+xml",
      width: artwork.width,
      height: artwork.height,
      usage: {
        provider: this.name,
        model: this.model,
        units: 1,
        unitType: "images",
        costUsd: 0,
      },
    };
  }
}
