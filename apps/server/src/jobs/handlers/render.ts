import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  COMPOSITION_ID,
  RENDER_QUALITY_SETTINGS,
  renderOptionsSchema,
  videoPropsSchema,
  type RenderLoudness,
} from "@cg/shared";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { z } from "zod";
import { createLogger } from "../../logger";
import { normaliseLoudness } from "../../media/loudness";
import { storage, storageKeys } from "../../storage";
import { ensureBrowserOnce, getServeUrl } from "../../render/bundle";
import { loadEditState } from "../../data/edit";
import { getActiveVersionId } from "../../data/versions";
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
    /** Export choices: quality, and whether the music bed is included. */
    options: renderOptionsSchema.optional(),
    /** The script version this export is made from (set when it was queued). */
    versionId: z.string().nullish(),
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

  const options = renderOptionsSchema.parse(input.options ?? {});
  const quality = RENDER_QUALITY_SETTINGS[options.quality];

  const built =
    input.videoProps ??
    // Links built here are used by Chromium for the whole render, which can take
    // a long time on a 3-5 minute video; the 1-hour default could expire mid-render.
    (await buildVideoProps(targetProjectId ?? "", {
      urlTtlSeconds: RENDER_URL_TTL_SECONDS,
      versionId: input.versionId ?? undefined,
    }));
  const renderedEditRevision = targetProjectId
    ? (await loadEditState(targetProjectId, input.versionId ?? undefined)).revision
    : 0;
  const renderedVersionId = input.versionId ?? (targetProjectId ? await getActiveVersionId(targetProjectId) : null);
  // "Without music" is for adding a sound in the posting app.
  const videoProps = options.music ? built : { ...built, musicUrl: null };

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
  const renderedLocation = join(workDir, `${dbJobId}.raw.mp4`);
  const levelledLocation = join(workDir, `${dbJobId}.mp4`);
  const startedAt = Date.now();

  let lastReported = 0;
  let lastReportedAt = 0;

  try {
    await renderMedia({
      composition,
      serveUrl,
      codec: "h264",
      outputLocation: renderedLocation,
      inputProps,
      imageFormat: "jpeg",
      crf: quality.crf,
      audioBitrate: quality.audioBitrate,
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

    await reportProgress(90);

    // Level the sound to the loudness the platforms expect. Falls back to the file as rendered.
    const loudness: RenderLoudness = await normaliseLoudness(renderedLocation, levelledLocation, {
      audioBitrate: quality.audioBitrate,
    });
    const finalLocation = loudness.normalized ? levelledLocation : renderedLocation;
    log.info(
      loudness.normalized
        ? `levelled ${loudness.inputLufs} to ${loudness.outputLufs} LUFS`
        : `not levelled: ${loudness.reason}`,
    );
    await reportProgress(95);

    const key = storageKeys.render(projectId ?? "unassigned", dbJobId);
    const stored = await storage.putFile(key, finalLocation, {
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
      versionId: renderedVersionId,
      editRevision: renderedEditRevision,
      quality: options.quality,
      music: options.music && Boolean(videoProps.musicUrl),
      loudness,
    };

    log.info(
      `rendered ${result.durationInSeconds.toFixed(1)}s in ${result.renderMs}ms (${stored.bytes}B)`,
    );
    return result;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
