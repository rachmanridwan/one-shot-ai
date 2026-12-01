import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { bundle } from "@remotion/bundler";
import { ensureBrowser } from "@remotion/renderer";
import { REPO_ROOT } from "../env";
import { createLogger } from "../logger";

const log = createLogger("remotion");

/**
 * Remotion bundling is expensive (seconds) and immutable for a given build, so
 * it happens once per worker process and every render reuses the same serve URL.
 * The bundle IS the app under packages/video — same entry the browser Player is
 * built from, which is why preview matches export.
 */

let serveUrl: Promise<string> | null = null;
let browser: Promise<void> | null = null;

export function videoEntryPoint(): string {
  const candidate = resolve(REPO_ROOT, "packages/video/src/entry.tsx");
  if (!existsSync(candidate)) {
    throw new Error(
      `Remotion entry not found at ${candidate}. Is packages/video present in the image?`,
    );
  }
  return candidate;
}

export function ensureBrowserOnce(): Promise<void> {
  browser ??= ensureBrowser()
    .then(() => {
      log.info("chromium ready");
    })
    .catch((error: unknown) => {
      browser = null;
      throw error;
    });
  return browser;
}

export function getServeUrl(): Promise<string> {
  serveUrl ??= (async () => {
    const startedAt = Date.now();
    log.info(`bundling ${videoEntryPoint()}`);
    const url = await bundle({
      entryPoint: videoEntryPoint(),
      publicDir: null,
      onProgress: (progress) => {
        if (progress > 0 && progress % 25 === 0) {
          log.debug(`bundle ${progress}%`);
        }
      },
    });
    log.info(`bundled in ${Date.now() - startedAt}ms`);
    return url;
  })().catch((error: unknown) => {
    // Never cache a rejected bundle; a retry should get a fresh attempt.
    serveUrl = null;
    throw error;
  });
  return serveUrl;
}
