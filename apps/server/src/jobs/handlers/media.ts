import {
  motionJobInputSchema,
  musicJobInputSchema,
  DEFAULT_MUSIC_MOOD,
  DEFAULT_VISUAL_STYLE,
  visualsJobInputSchema,
  voiceJobInputSchema,
  type MediaJobOutput,
  type Usage,
} from "@cg/shared";
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "../../db/client";
import {
  assets as assetsTable,
  scenes,
  type SceneRow,
} from "../../db/schema";
import { getImageSettings, getVoiceSettings } from "../../config";
import { clipsHandler, referenceHandler } from "./clips";
import { stylePreviewHandler } from "./style-previews";
import { addAsset, selectAsset } from "../../data/assets";
import { resolveProjectStyles } from "../../data/styles";
import { getProjectRow, setStaleFlags } from "../../data/workspace";
import { createLogger } from "../../logger";
import {
  imageProviderFor,
  musicProvider,
  ttsProviderFor,
  videoMotionProvider,
} from "../../providers";
import { extensionForMime, storage } from "../../storage";
import { BilledFailureError, paidCall, paidCallOnce } from "../../spend";
import { throwIfCancelled, type HandlerContext, type JobHandler } from "../handler";

const log = createLogger("job:media");

const token = () => randomBytes(6).toString("hex");

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function loadScenes(
  projectId: string,
  sceneIds?: string[],
): Promise<SceneRow[]> {
  const scope =
    sceneIds && sceneIds.length > 0
      ? and(eq(scenes.projectId, projectId), inArray(scenes.id, sceneIds))
      : eq(scenes.projectId, projectId);

  return db.select().from(scenes).where(scope).orderBy(asc(scenes.order));
}


// --- Step 8: voice --------------------------------------------------------

/**
 * Voices every scene (or a subset).
 *
 * Each scene becomes one asset with its word timings in `meta`, and the scene's
 * `actualSeconds` is set from the real audio length — not from the estimate.
 * That is what makes the final video the right length instead of "roughly".
 */
export const voiceHandler: JobHandler = async ({
  dbJobId,
  projectId,
  userId,
  data,
  reportProgress,
}: HandlerContext) => {
  if (!projectId) throw new Error("voice jobs require a projectId");
  const input = voiceJobInputSchema.parse(data ?? {});

  const project = await getProjectRow(projectId);
  if (!project) throw new Error("project not found");

  const targets = await loadScenes(projectId, input.sceneIds);
  if (targets.length === 0) throw new Error("no scenes to voice");

  const { settings: voiceConfig } = await getVoiceSettings();
  const provider = ttsProviderFor(voiceConfig.provider);
  const startedAt = Date.now();
  let assets = 0;
  let totalMs = 0;
  const usages: Usage[] = [];

  for (const [index, scene] of targets.entries()) {
    await throwIfCancelled(dbJobId);
    if (!scene.narration.trim()) continue;

    const request = {
      text: scene.narration,
      language: project.language,
      // Narrator: asked for explicitly, else the one chosen for this project;
      // null falls back to the provider's default from .env.
      voiceId: input.voiceId ?? project.voiceId ?? null,
      config: voiceConfig,
    };

    // One scene, one paid request: the guard holds its budget before the call
    // and the key is stable. Saving the audio happens inside the paid call, so a
    // settled ledger row means the asset exists, and a retried job skips scenes
    // that were already voiced instead of paying for them again.
    const paid = await paidCallOnce({
      capability: "tts",
      projectId,
      userId,
      jobId: dbJobId,
      discriminator: scene.id,
      estimatedUsd: provider.estimateUsd?.(request) ?? 0,
      run: async (idempotencyKey) => {
        const tts = await provider.synthesize(request, { idempotencyKey });
        try {
          const key = `projects/${projectId}/scenes/${scene.id}/voice/${token()}.${extensionForMime(tts.mimeType, "wav")}`;
          await storage.put(key, tts.audio, { contentType: tts.mimeType });

          await addAsset({
            projectId,
            sceneId: scene.id,
            kind: "voice",
            storageKey: key,
            source: "ai",
            meta: { words: tts.words, mimeType: tts.mimeType, bytes: tts.audio.length },
            durationMs: tts.durationMs,
            provider: tts.usage.provider,
            model: tts.usage.model,
          });

          // Real length replaces the estimate; captions are no longer stale
          // because the timings just arrived with the audio.
          await db
            .update(scenes)
            .set({
              actualSeconds: Math.round((tts.durationMs / 1000) * 10) / 10,
              staleFlags: [],
              updatedAt: new Date(),
            })
            .where(eq(scenes.id, scene.id));
        } catch (error) {
          // The vendor already billed this audio; count it even though saving failed.
          throw new BilledFailureError(
            `could not save the voice for scene ${scene.order}: ${errorText(error)}`,
            tts.usage,
            { cause: error },
          );
        }
        return { data: tts, usage: tts.usage };
      },
    });

    if (!paid) {
      await reportProgress(Math.round(((index + 1) / targets.length) * 95));
      continue;
    }
    const result = paid.data;

    assets += 1;
    totalMs += result.durationMs;
    usages.push(result.usage);
    await reportProgress(Math.round(((index + 1) / targets.length) * 95));
    log.debug(`voiced scene ${scene.order} (${result.durationMs}ms)`);
  }

  await setStaleFlags(projectId, ["captions"], "remove");

  const usage = aggregate(usages);

  const output: MediaJobOutput = {
    kind: "voice",
    provider: provider.name,
    model: voiceConfig.modelId,
    scenes: targets.length,
    assets,
    totalMs,
    costUsd: usage.costUsd,
  };

  log.info(`voiced ${assets}/${targets.length} scenes in ${Date.now() - startedAt}ms`);
  return output;
};

// --- Step 9: visuals ------------------------------------------------------

export const visualsHandler: JobHandler = async ({
  dbJobId,
  projectId,
  userId,
  data,
  reportProgress,
}: HandlerContext) => {
  // A sample picture for a visual style belongs to no project.
  if (data && typeof data === "object" && "stylePreview" in data) {
    return stylePreviewHandler({ dbJobId, projectId, userId, data, reportProgress } as HandlerContext);
  }
  if (!projectId) throw new Error("visuals jobs require a projectId");
  // A reference picture for a clips project goes through the same queue.
  if (data && typeof data === "object" && "reference" in data) {
    return referenceHandler({ dbJobId, projectId, userId, data, reportProgress } as HandlerContext);
  }
  const input = visualsJobInputSchema.parse(data ?? {});

  const project = await getProjectRow(projectId);
  if (!project) throw new Error("project not found");

  const targets = await loadScenes(projectId, input.sceneIds);
  if (targets.length === 0) throw new Error("no scenes to illustrate");

  const { settings: imageConfig } = await getImageSettings();
  const provider = imageProviderFor(imageConfig.provider);
  const startedAt = Date.now();
  let assets = 0;
  const usages: Usage[] = [];
  const total = targets.length * input.variants;
  let done = 0;

  // Scenes are drawn independently, so the visual style's art-direction sentence is
  // added to every prompt: it is what keeps the scenes looking like one video.
  const styles = await resolveProjectStyles(project);
  const imageStyle = (styles.visualStyle?.payload ?? DEFAULT_VISUAL_STYLE).imageStyle;

  for (const [index, scene] of targets.entries()) {
    const subject = (scene.visualDesc || scene.narration).trim().replace(/[.\s]+$/, "");
    const prompt = `${subject}. ${imageStyle}`;
    const created: string[] = [];

    for (let variant = 0; variant < input.variants; variant += 1) {
      await throwIfCancelled(dbJobId);
      // The salt is this job's id: a retry of the same job reproduces the same
      // picture, while pressing regenerate (a new job) gives genuinely new art.
      const request = {
        prompt,
        ratio: project.aspectRatio,
        index: index + 1,
        variant,
        seedSalt: dbJobId,
        config: imageConfig,
      };

      // Saving the picture happens inside the paid call, so a settled ledger row
      // means the asset exists and a retry skips candidates already bought.
      const paid = await paidCallOnce({
        capability: "image",
        projectId,
        userId,
        jobId: dbJobId,
        discriminator: `${scene.id}:v${variant}`,
        estimatedUsd: provider.estimateUsd?.(request) ?? 0,
        run: async (idempotencyKey) => {
          const image = await provider.generate(request, { idempotencyKey });
          try {
            const key = `projects/${projectId}/scenes/${scene.id}/image/${token()}.${extensionForMime(image.mimeType, "png")}`;
            await storage.put(key, image.image, { contentType: image.mimeType });

            const row = await addAsset({
              projectId,
              sceneId: scene.id,
              kind: "image",
              storageKey: key,
              source: "ai",
              meta: { prompt, mimeType: image.mimeType, variant, bytes: image.image.length },
              width: image.width,
              height: image.height,
              provider: image.usage.provider,
              model: image.usage.model,
              // The first candidate of a new batch becomes the active visual:
              // pressing regenerate means "show me new art". Other candidates stay
              // available, and older versions are kept so the choice is reversible.
              select: variant === 0,
            });
            created.push(row.id);
          } catch (error) {
            // The vendor already billed this picture; count it even though saving failed.
            throw new BilledFailureError(
              `could not save the image for scene ${scene.order}: ${errorText(error)}`,
              image.usage,
              { cause: error },
            );
          }
          return { data: image, usage: image.usage };
        },
      });

      done += 1;
      if (paid) {
        usages.push(paid.data.usage);
        assets += 1;
      }
      await reportProgress(Math.round((done / total) * 95));
    }

    await db
      .update(scenes)
      .set({
        staleFlags: scene.staleFlags.filter((flag) => flag !== "visual"),
        updatedAt: new Date(),
      })
      .where(eq(scenes.id, scene.id));
  }

  const usage = aggregate(usages);

  const output: MediaJobOutput = {
    kind: "image",
    provider: provider.name,
    // The model actually used, not the one from .env.
    model: usage.model !== "unknown" ? usage.model : provider.model,
    scenes: targets.length,
    assets,
    totalMs: Date.now() - startedAt,
    costUsd: usage.costUsd,
  };

  log.info(`generated ${assets} visuals for ${targets.length} scenes`);
  return output;
};

// --- Step 10: music -------------------------------------------------------

export const musicHandler: JobHandler = async ({
  dbJobId,
  projectId,
  userId,
  data,
  reportProgress,
}: HandlerContext) => {
  if (!projectId) throw new Error("music jobs require a projectId");
  const input = musicJobInputSchema.parse(data ?? {});

  const project = await getProjectRow(projectId);
  if (!project) throw new Error("project not found");

  const sceneRows = await loadScenes(projectId);
  // The mood asked for: this click's choice, else the project's music mood, else ambient.
  const mood = input.mood ?? (await resolveProjectStyles(project)).musicMood?.payload.mood ?? DEFAULT_MUSIC_MOOD;
  const seconds =
    input.seconds ??
    sceneRows.reduce(
      (sum, scene) => sum + (scene.actualSeconds ?? scene.estSeconds ?? 0),
      0,
    );

  const provider = musicProvider();
  await reportProgress(25);

  const musicRequest = {
    seconds: Math.max(4, seconds),
    mood,
  };

  await throwIfCancelled(dbJobId);

  const { data: result } = await paidCall({
    capability: "music",
    projectId,
    userId,
    jobId: dbJobId,
    discriminator: "bed",
    estimatedUsd: provider.estimateUsd?.(musicRequest) ?? 0,
    run: async (idempotencyKey) => {
      const bed = await provider.generate(musicRequest, { idempotencyKey });
      return { data: bed, usage: bed.usage };
    },
  });

  await reportProgress(70);

  const key = `projects/${projectId}/music/${token()}.${extensionForMime(result.mimeType, "wav")}`;
  await storage.put(key, result.audio, { contentType: result.mimeType });

  await addAsset({
    projectId,
    sceneId: null,
    kind: "music",
    storageKey: key,
    source: "ai",
    meta: { mood, mimeType: result.mimeType, bytes: result.audio.length },
    durationMs: result.durationMs,
    provider: result.usage.provider,
    model: result.usage.model,
  });

  const output: MediaJobOutput = {
    kind: "music",
    provider: provider.name,
    model: provider.model,
    scenes: 0,
    assets: 1,
    totalMs: result.durationMs,
    costUsd: result.usage.costUsd,
  };

  log.info(`music bed ${result.durationMs}ms`);
  return output;
};

// --- Step 9b: motion clips (optional) -------------------------------------

/**
 * Animates each scene's chosen still into a short clip.
 *
 * Disabled unless `VIDEO_MOTION=higgsfield`, because it costs money per clip and
 * makes rendering materially slower. Stills + Ken Burns remains the default.
 *
 * IMPORTANT — the provider fetches the source image from its own servers, so the
 * signed storage URL must be reachable from the public internet. On a local
 * machine that means pointing `PUBLIC_BASE_URL` at a tunnel (ngrok, cloudflared,
 * Tailscale Funnel); `localhost` will fail. Uploading the frame to the provider
 * first is the alternative, and would be the next change here.
 */
export const videoHandler: JobHandler = async ({
  dbJobId,
  projectId,
  userId,
  data,
  reportProgress,
}: HandlerContext) => {
  if (!projectId) throw new Error("video jobs require a projectId");
  // In a clips project this queue makes the talking clips; elsewhere it animates stills.
  const owner = await getProjectRow(projectId);
  if (owner?.pipeline === "clips") {
    return clipsHandler({ dbJobId, projectId, userId, data, reportProgress } as HandlerContext);
  }
  const input = motionJobInputSchema.parse(data ?? {});

  const provider = videoMotionProvider();
  if (!provider) {
    throw new Error(
      "Motion generation is disabled. Set VIDEO_MOTION=higgsfield and provide HIGGSFIELD_KEY_ID/HIGGSFIELD_KEY_SECRET.",
    );
  }

  const project = await getProjectRow(projectId);
  if (!project) throw new Error("project not found");

  const targets = await loadScenes(projectId, input.sceneIds);

  // Each clip animates the still the editor already approved, so motion never
  // invents a different picture.
  const imageRows = await db
    .select()
    .from(assetsTable)
    .where(
      and(
        eq(assetsTable.projectId, projectId),
        inArray(assetsTable.kind, ["image"]),
        eq(assetsTable.isSelected, true),
      ),
    );

  const imageByScene = new Map(
    imageRows.filter((row) => row.sceneId).map((row) => [row.sceneId as string, row]),
  );

  const work = targets.filter((scene) => imageByScene.has(scene.id));
  if (work.length === 0) {
    throw new Error("no selected visuals to animate — generate visuals first");
  }

  const usages: Usage[] = [];
  let assets = 0;
  let totalMs = 0;

  for (const [index, scene] of work.entries()) {
    await throwIfCancelled(dbJobId);
    const image = imageByScene.get(scene.id);
    if (!image) continue;

    const sceneSeconds = scene.actualSeconds ?? scene.estSeconds ?? 5;
    const seconds = input.seconds ?? Math.round(sceneSeconds);

    const request = {
      imageUrl: await storage.url(image.storageKey),
      prompt: scene.visualDesc?.trim() || scene.narration,
      seconds,
    };

    const paid = await paidCallOnce({
      capability: "video",
      projectId,
      userId,
      jobId: dbJobId,
      discriminator: scene.id,
      estimatedUsd: provider.estimateUsd(request),
      run: async (idempotencyKey) => {
        const motion = await provider.animate(request, { idempotencyKey });
        try {
          const key = `projects/${projectId}/scenes/${scene.id}/video/${token()}.${extensionForMime(motion.mimeType, "mp4")}`;
          await storage.put(key, motion.video, { contentType: motion.mimeType });

          await addAsset({
            projectId,
            sceneId: scene.id,
            kind: "video",
            storageKey: key,
            source: "ai",
            meta: {
              mimeType: motion.mimeType,
              bytes: motion.video.length,
              sourceImageKey: image.storageKey,
            },
            durationMs: motion.durationMs,
            provider: motion.usage.provider,
            model: motion.usage.model,
            // A freshly animated scene should show its clip, matching the visual rule.
            select: true,
          });
        } catch (error) {
          throw new BilledFailureError(
            `could not save the clip for scene ${scene.order}: ${errorText(error)}`,
            motion.usage,
            { cause: error },
          );
        }
        return { data: motion, usage: motion.usage };
      },
    });

    if (!paid) {
      await reportProgress(Math.round(((index + 1) / work.length) * 95));
      continue;
    }
    const result = paid.data;

    usages.push(result.usage);
    assets += 1;
    totalMs += result.durationMs;
    await reportProgress(Math.round(((index + 1) / work.length) * 95));
  }

  const usage = aggregate(usages);

  const output: MediaJobOutput = {
    kind: "image",
    provider: provider.name,
    model: provider.model,
    scenes: work.length,
    assets,
    totalMs,
    costUsd: Number(usage.costUsd.toFixed(6)),
  };

  log.info(`motion: ${assets} clips across ${work.length} scenes`);
  return output;
};

/** Sums usage across a per-scene loop into one ledger row. */
function aggregate(usages: Usage[]): Usage {
  const first = usages[0];
  return {
    provider: first?.provider ?? "unknown",
    model: first?.model ?? "unknown",
    units: usages.reduce((sum, usage) => sum + usage.units, 0),
    unitType: first?.unitType ?? "seconds",
    costUsd: usages.reduce((sum, usage) => sum + usage.costUsd, 0),
  };
}
