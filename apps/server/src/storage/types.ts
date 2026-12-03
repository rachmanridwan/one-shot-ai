import type { Readable } from "node:stream";

/**
 * Storage boundary.
 *
 * Phase 0 ships the local-disk implementation; an R2/S3 adapter must satisfy the
 * same interface without any caller changing. Every read the browser performs
 * goes through a signed, time-limited URL — never a raw filesystem path — so
 * swapping in a bucket later does not change the security model.
 */

export interface PutOptions {
  contentType?: string;
}

export interface StoredObject {
  key: string;
  bytes: number;
  contentType: string;
}

export interface ObjectStat {
  key: string;
  bytes: number;
  contentType: string;
  modifiedAt: Date;
}

export interface SignedUrlOptions {
  expiresInSeconds?: number;
}

export interface ByteRange {
  /** Inclusive byte offset. */
  start: number;
  /** Inclusive end offset. */
  end: number;
}

export interface StorageAdapter {
  readonly driver: string;

  put(key: string, data: Buffer | Uint8Array, opts?: PutOptions): Promise<StoredObject>;
  putFile(key: string, filePath: string, opts?: PutOptions): Promise<StoredObject>;
  get(key: string): Promise<Buffer>;
  /** Ranged reads matter: browsers need HTTP Range to seek in an MP4. */
  readStream(key: string, range?: ByteRange): Readable;
  stat(key: string): Promise<ObjectStat>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;

  /** Time-limited URL the browser can fetch directly. */
  url(key: string, opts?: SignedUrlOptions): Promise<string>;
}

/** Infer a content type from a key's extension. */
export function contentTypeFor(key: string): string {
  const ext = key.slice(key.lastIndexOf(".") + 1).toLowerCase();
  switch (ext) {
    case "mp4":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "svg":
      // Must be the image type: <img> refuses to render an SVG served as text.
      return "image/svg+xml";
    case "mp3":
      return "audio/mpeg";
    case "wav":
      return "audio/wav";
    case "m4a":
      return "audio/mp4";
    case "ogg":
    case "opus":
      return "audio/ogg";
    case "srt":
      return "application/x-subrip";
    case "vtt":
      return "text/vtt";
    case "woff2":
      return "font/woff2";
    case "json":
      return "application/json";
    case "txt":
    default:
      return "text/plain; charset=utf-8";
  }
}

/**
 * The file extension a key should use for a given content type: the reverse of
 * `contentTypeFor`. Files are served with a type guessed from their extension,
 * so saving MP3 audio as ".wav" (or a PNG as ".svg") would serve it with the
 * wrong type and the browser would refuse to play or draw it.
 */
export function extensionForMime(mimeType: string, fallback: string): string {
  const base = (mimeType.split(";")[0] ?? "").trim().toLowerCase();
  switch (base) {
    case "audio/mpeg":
    case "audio/mp3":
      return "mp3";
    case "audio/wav":
    case "audio/x-wav":
    case "audio/wave":
      return "wav";
    case "audio/mp4":
    case "audio/aac":
      return "m4a";
    case "audio/ogg":
      return "ogg";
    case "image/png":
      return "png";
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "image/svg+xml":
      return "svg";
    case "video/mp4":
      return "mp4";
    case "video/webm":
      return "webm";
    default:
      return fallback;
  }
}

/** Builds the canonical key layout so storage stays browsable by hand. */
export const storageKeys = {
  project: (projectId: string) => `projects/${projectId}`,
  sceneAsset: (projectId: string, sceneId: string, kind: string, version: number, ext: string) =>
    `projects/${projectId}/scenes/${sceneId}/${kind}/${version}.${ext}`,
  render: (projectId: string, jobId: string) =>
    `projects/${projectId}/renders/${jobId}.mp4`,
  system: (name: string) => `system/${name}`,
} as const;
