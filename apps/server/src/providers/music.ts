import type { Usage } from "@cg/shared";
import { readWavInfo, synthesizeMusicBed } from "../media/wav";
import type { CallOptions } from "./types";

export interface MusicRequest {
  seconds: number;
  mood: string;
}

export interface MusicResult {
  audio: Buffer;
  mimeType: string;
  durationMs: number;
  usage: Usage;
}

export interface MusicProvider {
  readonly name: string;
  readonly model: string;
  /** Pre-flight cost estimate; omitted by providers that are free. */
  estimateUsd?(request: MusicRequest): number;
  generate(request: MusicRequest, options?: CallOptions): Promise<MusicResult>;
}

/** A synthesised pad, so the mix and ducking path has something real to play. */
export class MockMusicProvider implements MusicProvider {
  readonly name = "mock";
  readonly model = "chord-bed-v1";

  async generate(request: MusicRequest): Promise<MusicResult> {
    const seconds = Math.max(4, Math.min(600, Math.round(request.seconds)));
    const audio = synthesizeMusicBed(seconds);
    const info = readWavInfo(audio);

    return {
      audio,
      mimeType: "audio/wav",
      durationMs: info?.durationMs ?? seconds * 1000,
      usage: {
        provider: this.name,
        model: this.model,
        units: seconds,
        unitType: "seconds",
        costUsd: 0,
      },
    };
  }
}
