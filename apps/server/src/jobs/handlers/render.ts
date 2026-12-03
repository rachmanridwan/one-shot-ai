import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMPOSITION_ID, videoPropsSchema } from "@cg/shared";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { z } from "zod";
import { createLogger } from "../../logger";
import { storage, storageKeys } from "../../storage";
import { ensureBrowserOnce, getServeUrl } from "../../render/bundle";
import { buildVideoProps } from "../../render/buildVideoProps";
import { throwIfCancelled, type JobHandler } from "../handler";

const log = createLogger("job:render");

/** Media links given to the renderer stay valid this long (6 hours). */
const RENDER_URL_TTL_SECONDS = 6 * 60 * 60;

const renderInputSchema = z
  .object({
    /** Fully resolved composition input. */
    videoProps: videoPropsSchema.optional(),
    /** Or: build the input from the project's stored scenes and assets. */
    projectId: z.string().min(1).optional(),
  })
  .refine((value) => Boolean(value.videoProps) || Boolean(value.projectId), {
    message: "either videoProps or projectId is required",
  });

/**
 * Step 11 — render.
 *
 * Reads either an explicit plan or the project's current state, renders with the
 * same composition the browser previews, writes the MP4 through the storage
 * adapter and returns a signed URL.
 */
export const renderHandler: JobHandler = async ({
  dbJobId,
  data,
  projectId,
  reportProgress,
}) => {
  const input = renderInputSchema.parse(data);
  const targetProjectId = input.projectId ?? projectId;

  // Rendering is local (it costs time, not money), so only a pre-check here.
  await throwIfCancelled(dbJobId);

  const videoProps =
    input.videoProps ??
    // Links built here are used by Chromium for the whole render, which can take
    // a long time on a 3-5 minute video; the 1-hour default could expire mid-render.
    (await buildVideoProps(targetProjectId ?? "", { urlTtlSeconds: RENDER_URL_TTL_SECONDS }));

  await ensureBrowserOnce();
  await reportProgress(5);

  const serveUrl = await getServeUrl();
  await reportProgress(15);

  const inputProps = videoProps as unknown as Record<string, unknown>;
  const composition = await selectComposition({
    serveUrl,
    id: COMPOSITION_ID,
    inputProps,
  });

  await reportProgress(20);

  const workDir = await mkdtemp(join(tmpdir(), "cg-render-"));
  const outputLocation = join(workDir, `${dbJobId}.mp4`);
  const startedAt = Date.now();

  let lastReported = 0;
  let lastReportedAt = 0;

  try {
    await renderMedia({
      composition,
      serveUrl,
      codec: "h264",
      outputLocation,
      inputProps,
      imageFormat: "jpeg",
      crf: 23,
      audioBitrate: "128k",
      onProgress: ({ progress }) => {
        const percent = 20 + Math.round(progress * 70);
        const now = Date.now();
        // Throttle DB writes: render progress fires hundreds of times.
        if (percent >= lastReported + 2 && now - lastReportedAt > 1000) {
          lastReported = percent;
          lastReportedAt = now;
          void reportProgress(percent);
        }
      },
    });

    await reportProgress(92);

    const key = storageKeys.render(projectId ?? "unassigned", dbJobId);
    const stored = await storage.putFile(key, outputLocation, {
      contentType: "video/mp4",
    });
    const url = await storage.url(key);

    const result = {
      storageKey: key,
      url,
      bytes: stored.bytes,
      durationInFrames: composition.durationInFrames,
      durationInSeconds: composition.durationInFrames / composition.fps,
      fps: composition.fps,
      width: composition.width,
      height: composition.height,
      renderMs: Date.now() - startedAt,
    };

    log.info(
      `rendered ${result.durationInSeconds.toFixed(1)}s in ${result.renderMs}ms (${stored.bytes}B)`,
    );
    return result;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
