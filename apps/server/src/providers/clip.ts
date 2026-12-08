import type { AspectRatio, ClipSettings, ReferenceRole, Usage } from "@cg/shared";
import { renderSceneArtwork } from "../media/svg";
import { MOCK_CLIP_BASE64, MOCK_CLIP_SECONDS } from "./mock-clip-data";
import type { CallOptions } from "./types";

/**
 * Generated clips: a short talking video from reference pictures, a voice line and a prompt,
 * and the reference pictures themselves.
 *
 * The mock versions return a tiny placeholder clip and flat artwork for free, so the whole
 * clips pipeline, the render included, runs with no key.
 */

export interface MediaFile {
  data: Buffer;
  mimeType: string;
  name: string;
}

export interface ClipRequest {
  /** The full prompt, reference legend first. */
  prompt: string;
  /** In the order @Image1, @Image2 ... refer to them. */
  images: MediaFile[];
  /** The spoken line, passed as the voice reference. */
  voice: MediaFile | null;
  seconds: number;
  aspectRatio: AspectRatio;
  config: ClipSettings;
}

export interface ClipResult {
  video: Buffer;
  mimeType: string;
  durationMs: number;
  seed: number | null;
  usage: Usage;
}

export interface ClipProvider {
  readonly name: string;
  readonly model: string;
  /** Pre-flight price for one clip of this length. */
  estimateUsd(request: { seconds: number; config: ClipSettings }): number;
  generate(request: ClipRequest, options?: CallOptions): Promise<ClipResult>;
}

/**
 * Pixels per frame at each resolution. 720p is exactly 1280x720. 480p in 9:16 came back as
 * 496x864 from fal; other shapes at 480p are priced with the same pixel count, which is an
 * estimate (only 9:16 has been billed and checked).
 */
const PIXELS = { "480p": 496 * 864, "720p": 1280 * 720 } as const;

/** Frames fal returned per clip: 24 per second plus one (121 for 5 s, 241 for 10 s). */
export const clipFrames = (seconds: number) => 24 * seconds + 1;

/**
 * Seedance is billed in tokens: width x height x frames / 1024 of them, at a price per 1,000.
 * Checked against fal's dashboard: a 5 s 480p clip (496x864, 121 frames) was billed $0.567146
 * and this gives $0.5672.
 */
export function clipUsd(seconds: number, config: Pick<ClipSettings, "resolution" | "usdPer1kTokens">): number {
  const tokens = (PIXELS[config.resolution] * clipFrames(seconds)) / 1024;
  return Number(((tokens / 1000) * config.usdPer1kTokens).toFixed(6));
}

export class MockClipProvider implements ClipProvider {
  readonly name = "mock";
  readonly model = "placeholder-clip-v1";

  estimateUsd(): number {
    return 0;
  }

  async generate(request: ClipRequest): Promise<ClipResult> {
    return {
      video: Buffer.from(MOCK_CLIP_BASE64, "base64"),
      mimeType: "video/mp4",
      durationMs: MOCK_CLIP_SECONDS * 1000,
      seed: null,
      usage: { provider: this.name, model: this.model, units: request.seconds, unitType: "seconds", costUsd: 0 },
    };
  }
}

// --- Reference pictures ----------------------------------------------------------

export interface ReferencePictureRequest {
  prompt: string;
  role: ReferenceRole;
  config: ClipSettings;
}

export interface ReferencePictureResult {
  image: Buffer;
  mimeType: string;
  width: number;
  height: number;
  usage: Usage;
}

export interface ReferencePictureProvider {
  readonly name: string;
  readonly model: string;
  estimateUsd(config: ClipSettings): number;
  generate(request: ReferencePictureRequest, options?: CallOptions): Promise<ReferencePictureResult>;
}

export class MockReferencePictureProvider implements ReferencePictureProvider {
  readonly name = "mock";
  readonly model = "svg-artwork-v1";

  estimateUsd(): number {
    return 0;
  }

  async generate(request: ReferencePictureRequest): Promise<ReferencePictureResult> {
    const artwork = renderSceneArtwork({ prompt: request.prompt, ratio: "9:16", index: 1, variant: 0 });
    return {
      image: Buffer.from(artwork.svg, "utf8"),
      mimeType: "image/svg+xml",
      width: artwork.width,
      height: artwork.height,
      usage: { provider: this.name, model: this.model, units: 1, unitType: "images", costUsd: 0 },
    };
  }
}
