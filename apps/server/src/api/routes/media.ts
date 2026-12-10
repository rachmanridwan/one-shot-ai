import {
  REFERENCE_ROLES,
  clipsJobInputSchema,
  referenceJobInputSchema,
  renderEntrySchema,
  renderLoudnessSchema,
  renderOptionsSchema,
  motionJobInputSchema,
  musicJobInputSchema,
  visualsJobInputSchema,
  voiceJobInputSchema,
  type JobType,
  type RenderEntry,
} from "@cg/shared";
import { and, desc, eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { currentUser } from "../../auth";
import { db } from "../../db/client";
import { jobs, projects } from "../../db/schema";
import { env } from "../../env";
import { selectAsset, setMusicVolume } from "../../data/assets";
import { removeReference, saveReference } from "../../data/references";
import { getActiveVersionId } from "../../data/versions";
import { getProjectRow, loadWorkspace } from "../../data/workspace";
import { enqueueJob } from "../../jobs/enqueue";
import { enqueuePaidJob } from "../paid";
import { toWireJob } from "../../jobs/store";
import { buildVideoProps } from "../../render/buildVideoProps";
import { storage } from "../../storage";

/**
 * Steps 7–11.
 *
 * Generation is queued (these spend money and take time); selection, style and
 * music level are instant because they only change which existing asset is
 * active. The preview endpoint returns exactly the props the renderer will use,
 * so the preview cannot drift from the export.
 */
export const mediaRoutes = new Hono();

async function enqueueMedia(
  c: Context,
  type: JobType,
  data: unknown,
): Promise<Response> {
  const projectId = c.req.param("id");
  if (!projectId) return c.json({ error: "missing project id" }, 400);
  // The job works on the script version the person was looking at when they clicked, even if
  // they switch version while it waits in the queue.
  const versionId = await getActiveVersionId(projectId);
  const stamped = versionId && data && typeof data === "object" && !("reference" in data) ? { ...data, versionId } : data;
  return enqueuePaidJob(c, { type, projectId, data: stamped, maxAttempts: 3 });
}

// --- Preview / render -----------------------------------------------------

mediaRoutes.get("/:id/video-props", async (c) => {
  try {
    const props = await buildVideoProps(c.req.param("id"));
    return c.json({ videoProps: props });
  } catch (error) {
    return c.json(
      { error: error instanceof Error ? error.message : "could not build props" },
      400,
    );
  }
});

mediaRoutes.post("/:id/render", async (c) => {
  const projectId = c.req.param("id");
  const options = renderOptionsSchema.safeParse((await c.req.json().catch(() => ({}))) ?? {});
  if (!options.success) return c.json({ error: "invalid body" }, 400);
  const project = await getProjectRow(projectId);
  if (!project) return c.json({ error: "not found" }, 404);

  // A clips project is the clips joined together, so each scene needs its clip before export.
  if (project.pipeline === "clips") {
    const workspace = await loadWorkspace(projectId);
    const withClip = new Set(
      (workspace?.assets ?? []).filter((asset) => asset.kind === "video" && asset.isSelected).map((asset) => asset.sceneId),
    );
    const missing = (workspace?.scenes ?? []).filter((scene) => !withClip.has(scene.id)).length;
    if (missing > 0) {
      return c.json({ error: `${missing} ${missing === 1 ? "clip is" : "clips are"} not made yet. Make the clips before exporting.` }, 400);
    }
  }

  // Fail fast with a useful message rather than queueing a render that cannot
  // build props. This is the check the UI relies on to keep the button honest.
  try {
    await buildVideoProps(projectId);
  } catch (error) {
    return c.json(
      { error: error instanceof Error ? error.message : "project is not renderable" },
      400,
    );
  }

  const job = await enqueueJob({
    type: "render",
    userId: currentUser(c).id,
    projectId,
    data: { projectId, options: options.data, versionId: await getActiveVersionId(projectId) },
    maxAttempts: 2,
  });

  return c.json({ job: toWireJob(job) }, 202);
});

/**
 * Finished exports of a project, newest first. The download link is signed again on every
 * request, because the one stored in the job expired long ago.
 */
mediaRoutes.get("/:id/renders", async (c) => {
  const rows = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.projectId, c.req.param("id")), eq(jobs.type, "render"), eq(jobs.status, "completed")))
    .orderBy(desc(jobs.finishedAt))
    .limit(20);

  const renders: RenderEntry[] = [];
  for (const row of rows) {
    const output = (row.output ?? {}) as Record<string, unknown>;
    if (typeof output.storageKey !== "string") continue;
    const parsed = renderEntrySchema.safeParse({
      jobId: row.id,
      finishedAt: (row.finishedAt ?? row.createdAt).toISOString(),
      url: await storage.url(output.storageKey),
      bytes: Number(output.bytes) || 0,
      durationInSeconds: Number(output.durationInSeconds) || 0,
      width: Number(output.width) || 0,
      height: Number(output.height) || 0,
      // Exports made before these choices existed were standard quality, with music, not levelled.
      quality: output.quality === "high" ? "high" : "standard",
      music: output.music !== false,
      loudness: renderLoudnessSchema.safeParse(output.loudness).data ?? null,
    });
    if (parsed.success) renders.push(parsed.data);
  }
  return c.json({ renders });
});

// --- Generation -----------------------------------------------------------

mediaRoutes.post("/:id/voice/generate", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = voiceJobInputSchema.safeParse(body ?? {});
  if (!parsed.success) return c.json({ error: "invalid body" }, 400);
  return enqueueMedia(c, "tts", parsed.data);
});

mediaRoutes.post("/:id/visuals/generate", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = visualsJobInputSchema.safeParse(body ?? {});
  if (!parsed.success) return c.json({ error: "invalid body" }, 400);
  return enqueueMedia(c, "image", parsed.data);
});

mediaRoutes.post("/:id/motion/generate", async (c) => {
  // Fail fast with an actionable message instead of queueing a job that cannot
  // run. Same principle as the render precondition below.
  if (env.VIDEO_MOTION !== "higgsfield") {
    return c.json(
      {
        error:
          "Motion generation is disabled. Set VIDEO_MOTION=higgsfield and provide HIGGSFIELD_KEY_ID/HIGGSFIELD_KEY_SECRET.",
      },
      400,
    );
  }

  const body = await c.req.json().catch(() => ({}));
  const parsed = motionJobInputSchema.safeParse(body ?? {});
  if (!parsed.success) return c.json({ error: "invalid body" }, 400);
  return enqueueMedia(c, "video", parsed.data);
});

// --- Generated clips (the clips pipeline) -----------------------------------------

mediaRoutes.post("/:id/clips/generate", async (c) => {
  const project = await getProjectRow(c.req.param("id"));
  if (!project) return c.json({ error: "not found" }, 404);
  if (project.pipeline !== "clips") return c.json({ error: "only a clips project makes clips" }, 400);
  const parsed = clipsJobInputSchema.safeParse((await c.req.json().catch(() => ({}))) ?? {});
  if (!parsed.success) return c.json({ error: "invalid body" }, 400);
  return enqueueMedia(c, "video", parsed.data);
});

mediaRoutes.post("/:id/references/generate", async (c) => {
  const project = await getProjectRow(c.req.param("id"));
  if (!project) return c.json({ error: "not found" }, 404);
  if (project.pipeline !== "clips") return c.json({ error: "only a clips project has reference pictures" }, 400);
  const parsed = referenceJobInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid body", message: "Describe the picture and say what it is for." }, 400);
  return enqueueMedia(c, "image", parsed.data);
});

/** Pictures people bring themselves: PNG, JPEG or WebP, up to 8 MB. */
const MAX_REFERENCE_BYTES = 8 * 1024 * 1024;
const REFERENCE_TYPES = ["image/png", "image/jpeg", "image/webp"];

mediaRoutes.post("/:id/references/upload", async (c) => {
  const projectId = c.req.param("id");
  const project = await getProjectRow(projectId);
  if (!project) return c.json({ error: "not found" }, 404);
  if (project.pipeline !== "clips") return c.json({ error: "only a clips project has reference pictures" }, 400);

  const form = await c.req.parseBody().catch(() => null);
  const file = form?.file;
  const role = form?.role;
  if (!(file instanceof File)) return c.json({ error: "invalid", message: "Choose a picture to upload." }, 400);
  if (typeof role !== "string" || !(REFERENCE_ROLES as readonly string[]).includes(role)) {
    return c.json({ error: "invalid", message: "Say what the picture is for." }, 400);
  }
  if (!REFERENCE_TYPES.includes(file.type)) {
    return c.json({ error: "invalid", message: "Use a PNG, JPEG or WebP picture." }, 400);
  }
  if (file.size > MAX_REFERENCE_BYTES) {
    return c.json({ error: "invalid", message: "That picture is over 8 MB. Use a smaller one." }, 400);
  }

  await saveReference({
    projectId,
    data: Buffer.from(await file.arrayBuffer()),
    mimeType: file.type,
    role: role as (typeof REFERENCE_ROLES)[number],
    source: "upload",
  });
  return c.json(await loadWorkspace(projectId), 201);
});

mediaRoutes.delete("/:id/references/:assetId", async (c) => {
  const projectId = c.req.param("id");
  const removed = await removeReference(projectId, c.req.param("assetId"));
  if (!removed) return c.json({ error: "not found" }, 404);
  return c.json(await loadWorkspace(projectId));
});

mediaRoutes.post("/:id/music/generate", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = musicJobInputSchema.safeParse(body ?? {});
  if (!parsed.success) return c.json({ error: "invalid body" }, 400);
  return enqueueMedia(c, "music", parsed.data);
});

// --- Selection and settings -----------------------------------------------

mediaRoutes.post("/:id/assets/:assetId/select", async (c) => {
  const projectId = c.req.param("id");
  const assetId = c.req.param("assetId");

  const selected = await selectAsset(projectId, assetId);
  if (!selected) return c.json({ error: "asset not found" }, 404);

  const workspace = await loadWorkspace(projectId);
  return c.json(workspace);
});

const musicPatchSchema = z.object({ volume: z.number().min(0).max(1) });

mediaRoutes.patch("/:id/music", async (c) => {
  const projectId = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const parsed = musicPatchSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "invalid body" }, 400);

  await setMusicVolume(projectId, parsed.data.volume);

  const workspace = await loadWorkspace(projectId);
  return c.json(workspace);
});
