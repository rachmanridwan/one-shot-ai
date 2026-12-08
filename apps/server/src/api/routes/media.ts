import {
  applyPresetInputSchema,
  motionJobInputSchema,
  musicJobInputSchema,
  visualsJobInputSchema,
  voiceJobInputSchema,
  type JobType,
} from "@cg/shared";
import { eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { currentUser } from "../../auth";
import { db } from "../../db/client";
import { projects } from "../../db/schema";
import { env } from "../../env";
import { selectAsset, setMusicVolume } from "../../data/assets";
import { getProjectRow, loadWorkspace } from "../../data/workspace";
import { enqueueJob } from "../../jobs/enqueue";
import { toWireJob } from "../../jobs/store";
import { buildVideoProps } from "../../render/buildVideoProps";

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

  const project = await getProjectRow(projectId);
  if (!project) return c.json({ error: "not found" }, 404);

  const job = await enqueueJob({
    type,
    userId: currentUser(c).id,
    projectId,
    data,
    maxAttempts: 3,
  });
  return c.json({ job: toWireJob(job) }, 202);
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
  const project = await getProjectRow(projectId);
  if (!project) return c.json({ error: "not found" }, 404);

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
    data: { projectId },
    maxAttempts: 2,
  });

  return c.json({ job: toWireJob(job) }, 202);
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

mediaRoutes.post("/:id/preset", async (c) => {
  const projectId = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const parsed = applyPresetInputSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "invalid body" }, 400);

  const [row] = await db
    .update(projects)
    .set({ presetId: parsed.data.presetId, updatedAt: new Date() })
    .where(eq(projects.id, projectId))
    .returning();

  if (!row) return c.json({ error: "not found" }, 404);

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
