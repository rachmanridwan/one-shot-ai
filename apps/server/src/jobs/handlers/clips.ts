import {
  MAX_REFERENCES,
  REFERENCE_ROLES,
  clipSecondsForDialogue,
  clipsJobInputSchema,
  referenceJobInputSchema,
  referenceLegend,
  type MediaJobOutput,
  type ReferenceRole,
  type Usage,
} from "@cg/shared";
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "../../db/client";
import { assets as assetsTable, scenes } from "../../db/schema";
import { getClipSettings } from "../../config";
import { addAsset } from "../../data/assets";
import { saveReference } from "../../data/references";
import { getProjectRow } from "../../data/workspace";
import { createLogger } from "../../logger";
import { clipProviderFor, referencePictureProviderFor } from "../../providers";
import type { MediaFile } from "../../providers/clip";
import { contentTypeFor, extensionForMime, storage } from "../../storage";
import { BilledFailureError, paidCall, paidCallOnce } from "../../spend";
import { throwIfCancelled, type HandlerContext } from "../handler";

const log = createLogger("job:clips");

const token = () => randomBytes(6).toString("hex");
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const isRole = (value: unknown): value is ReferenceRole =>
  typeof value === "string" && (REFERENCE_ROLES as readonly string[]).includes(value);

/**
 * Makes one talking clip per scene (the clips pipeline).
 *
 * Each clip is built from the project's reference pictures, the scene's voice line (as the
 * voice reference) and the scene's prompt, with a legend in front that says what every
 * reference is for. The model speaks the line itself; the voice line only guides it. Each clip
 * is a separate paid call under the job's price cap, and one already paid for in an earlier
 * attempt of this job is not bought again.
 */
export async function clipsHandler({
  dbJobId,
  projectId,
  userId,
  data,
  reportProgress,
}: HandlerContext): Promise<MediaJobOutput> {
  if (!projectId) throw new Error("clip jobs require a projectId");
  const input = clipsJobInputSchema.parse(data ?? {});

  const project = await getProjectRow(projectId);
  if (!project) throw new Error("project not found");
  if (project.pipeline !== "clips") throw new Error("only a clips project makes clips");

  const { settings: config } = await getClipSettings();
  const provider = clipProviderFor(config.provider);

  const references = await db
    .select()
    .from(assetsTable)
    .where(and(eq(assetsTable.projectId, projectId), eq(assetsTable.kind, "reference"), eq(assetsTable.isSelected, true)))
    .orderBy(asc(assetsTable.createdAt))
    .limit(MAX_REFERENCES);
  if (references.length === 0) {
    throw new Error("add at least one reference picture before making clips");
  }
  if (provider.name !== "mock" && references.some((row) => (row.meta as { mimeType?: string }).mimeType === "image/svg+xml")) {
    throw new Error(
      "a reference picture was made by the free placeholder and cannot be used for real clips: make it again or upload your own",
    );
  }

  const images: MediaFile[] = await Promise.all(
    references.map(async (row, index) => {
      const mimeType = (row.meta as { mimeType?: string }).mimeType ?? contentTypeFor(row.storageKey);
      return { data: await storage.get(row.storageKey), mimeType, name: `reference-${index + 1}.${extensionForMime(mimeType, "png")}` };
    }),
  );
  const roles = references.map((row) => {
    const role = (row.meta as { role?: unknown }).role;
    return isRole(role) ? role : "character";
  });

  const targets = await db
    .select()
    .from(scenes)
    .where(
      input.sceneIds && input.sceneIds.length > 0
        ? and(eq(scenes.projectId, projectId), inArray(scenes.id, input.sceneIds))
        : eq(scenes.projectId, projectId),
    )
    .orderBy(asc(scenes.order));
  if (targets.length === 0) throw new Error("no clips are planned yet");

  const voiceRows = await db
    .select()
    .from(assetsTable)
    .where(and(eq(assetsTable.projectId, projectId), eq(assetsTable.kind, "voice"), eq(assetsTable.isSelected, true)));
  const voiceByScene = new Map(voiceRows.filter((row) => row.sceneId).map((row) => [row.sceneId as string, row]));

  const usages: Usage[] = [];
  let totalMs = 0;

  for (const [index, scene] of targets.entries()) {
    await throwIfCancelled(dbJobId);

    const seconds = Math.min(
      config.maxClipSeconds,
      scene.clipSeconds ?? clipSecondsForDialogue(scene.narration, project.language, config.maxClipSeconds),
    );
    const voiceRow = voiceByScene.get(scene.id);
    const voice: MediaFile | null = voiceRow
      ? {
          data: await storage.get(voiceRow.storageKey),
          mimeType: (voiceRow.meta as { mimeType?: string }).mimeType ?? contentTypeFor(voiceRow.storageKey),
          name: `voice.${extensionForMime((voiceRow.meta as { mimeType?: string }).mimeType ?? "audio/mpeg", "mp3")}`,
        }
      : null;

    // The reference legend, then the clip's own prompt, then the exact words.
    const prompt = [
      referenceLegend(roles, voice !== null),
      scene.clipPrompt.trim(),
      `DIALOGUE (use exactly, in this order, no extra words, accurate lip-sync): "${scene.narration.trim()}"`,
    ]
      .filter((part) => part.length > 0)
      .join("\n\n");

    const request = { prompt, images, voice, seconds, aspectRatio: project.aspectRatio, config };

    const paid = await paidCallOnce({
      capability: "video",
      projectId,
      userId,
      jobId: dbJobId,
      discriminator: scene.id,
      estimatedUsd: provider.estimateUsd({ seconds, config }),
      run: async (idempotencyKey) => {
        const made = await provider.generate(request, { idempotencyKey });
        try {
          const key = `projects/${projectId}/scenes/${scene.id}/video/${token()}.${extensionForMime(made.mimeType, "mp4")}`;
          await storage.put(key, made.video, { contentType: made.mimeType });
          await addAsset({
            projectId,
            sceneId: scene.id,
            kind: "video",
            storageKey: key,
            source: "ai",
            meta: {
              mimeType: made.mimeType,
              bytes: made.video.length,
              prompt,
              ...(made.seed !== null ? { seed: made.seed } : {}),
              seconds,
              references: references.length,
              ...(voiceRow ? { voiceAssetId: voiceRow.id } : {}),
            },
            durationMs: made.durationMs,
            provider: made.usage.provider,
            model: made.usage.model,
            select: true,
          });
        } catch (error) {
          throw new BilledFailureError(
            `could not save the clip for scene ${scene.order + 1}: ${errorText(error)}`,
            made.usage,
            { cause: error },
          );
        }
        return { data: made, usage: made.usage };
      },
    });

    if (paid) {
      usages.push(paid.data.usage);
      totalMs += paid.data.durationMs;
    }
    await reportProgress(Math.round(((index + 1) / targets.length) * 95));
  }

  const costUsd = usages.reduce((sum, usage) => sum + usage.costUsd, 0);
  log.info(`${usages.length} clips across ${targets.length} scenes, $${costUsd.toFixed(4)}`);
  return {
    kind: "video",
    provider: provider.name,
    model: usages[0]?.model ?? provider.model,
    scenes: targets.length,
    assets: usages.length,
    totalMs,
    costUsd: Number(costUsd.toFixed(6)),
  };
}

/** Makes one reference picture from a description and saves it for the project. */
export async function referenceHandler({
  dbJobId,
  projectId,
  userId,
  data,
  reportProgress,
}: HandlerContext): Promise<MediaJobOutput> {
  if (!projectId) throw new Error("reference jobs require a projectId");
  const { reference } = referenceJobInputSchema.parse(data);

  const project = await getProjectRow(projectId);
  if (!project) throw new Error("project not found");

  const { settings: config } = await getClipSettings();
  const provider = referencePictureProviderFor(config.provider);
  await throwIfCancelled(dbJobId);
  await reportProgress(20);

  const paid = await paidCall({
    capability: "image",
    projectId,
    userId,
    jobId: dbJobId,
    discriminator: "reference",
    estimatedUsd: provider.estimateUsd(config),
    run: async (idempotencyKey) => {
      const made = await provider.generate({ prompt: reference.prompt, role: reference.role, config }, { idempotencyKey });
      try {
        await saveReference({
          projectId,
          data: made.image,
          mimeType: made.mimeType,
          role: reference.role,
          source: "ai",
          prompt: reference.prompt,
          provider: made.usage.provider,
          model: made.usage.model,
          width: made.width,
          height: made.height,
        });
      } catch (error) {
        throw new BilledFailureError(`could not save the reference picture: ${errorText(error)}`, made.usage, { cause: error });
      }
      return { data: made, usage: made.usage };
    },
  });

  await reportProgress(100);
  return {
    kind: "reference",
    provider: paid.data.usage.provider,
    model: paid.data.usage.model,
    scenes: 0,
    assets: 1,
    totalMs: 0,
    costUsd: Number(paid.data.usage.costUsd.toFixed(6)),
  };
}
