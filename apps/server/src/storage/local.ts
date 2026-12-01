import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import { env } from "../env";
import { safeEqual, sign } from "../lib/signing";
import {
  contentTypeFor,
  type ByteRange,
  type ObjectStat,
  type PutOptions,
  type SignedUrlOptions,
  type StorageAdapter,
  type StoredObject,
} from "./types";

/**
 * Local-disk storage.
 *
 * Deliberately boring: the interesting decision is that callers only ever see
 * keys and signed URLs, so this can be replaced by an S3/R2 adapter (or MinIO)
 * without touching a single route or job handler.
 */
export class LocalStorage implements StorageAdapter {
  readonly driver = "local";

  constructor(private readonly root: string) {}

  /** Resolves a key inside the root, refusing traversal. */
  private pathFor(key: string): string {
    const normalized = key.replace(/^\/+/, "");
    if (normalized.includes("\0")) {
      throw new Error(`Illegal storage key: ${key}`);
    }
    const full = resolve(this.root, normalized);
    if (full !== this.root && !full.startsWith(this.root + sep)) {
      throw new Error(`Storage key escapes root: ${key}`);
    }
    return full;
  }

  async put(
    key: string,
    data: Buffer | Uint8Array,
    opts: PutOptions = {},
  ): Promise<StoredObject> {
    const full = this.pathFor(key);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, data);
    return {
      key,
      bytes: data.byteLength,
      contentType: opts.contentType ?? contentTypeFor(key),
    };
  }

  async putFile(
    key: string,
    filePath: string,
    opts: PutOptions = {},
  ): Promise<StoredObject> {
    const full = this.pathFor(key);
    await mkdir(dirname(full), { recursive: true });
    await copyFile(filePath, full);
    const info = await stat(full);
    return {
      key,
      bytes: info.size,
      contentType: opts.contentType ?? contentTypeFor(key),
    };
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.pathFor(key));
  }

  readStream(key: string, range?: ByteRange): Readable {
    const full = this.pathFor(key);
    if (!range) return createReadStream(full);
    return createReadStream(full, { start: range.start, end: range.end });
  }

  async stat(key: string): Promise<ObjectStat> {
    const full = this.pathFor(key);
    const info = await stat(full);
    return {
      key,
      bytes: info.size,
      contentType: contentTypeFor(key),
      modifiedAt: info.mtime,
    };
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.pathFor(key));
      return true;
    } catch {
      return false;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  async url(key: string, opts: SignedUrlOptions = {}): Promise<string> {
    const expiresIn = opts.expiresInSeconds ?? env.STORAGE_SIGNED_URL_TTL_SECONDS;
    const exp = Math.floor(Date.now() / 1000) + expiresIn;
    const sig = signatureFor(key, exp);
    const encoded = key
      .replace(/^\/+/, "")
      .split("/")
      .map(encodeURIComponent)
      .join("/");
    return `${env.publicBaseUrl}/api/files/${encoded}?exp=${exp}&sig=${sig}`;
  }
}

/** Timestamped HMAC over the key, so a link dies on its own. */
export function signatureFor(key: string, exp: number): string {
  return sign(`storage:${key}:${exp}`);
}

export function verifyStorageSignature(
  key: string,
  exp: string | undefined,
  sig: string | undefined,
  nowMs: number = Date.now(),
): { ok: true } | { ok: false; reason: string } {
  if (!exp || !sig) return { ok: false, reason: "missing signature" };
  const expiresAt = Number(exp);
  if (!Number.isFinite(expiresAt)) return { ok: false, reason: "bad expiry" };
  if (expiresAt * 1000 < nowMs) return { ok: false, reason: "expired" };
  if (!safeEqual(signatureFor(key, expiresAt), sig)) {
    return { ok: false, reason: "bad signature" };
  }
  return { ok: true };
}
