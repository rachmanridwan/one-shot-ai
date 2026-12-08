import {
  LLM_TASKS,
  updatePackagingInputSchema,
  updateSceneInputSchema,
  WORDS_PER_SECOND,
} from "@cg/shared";
import { and, eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { currentUser } from "../../auth";
import { db } from "../../db/client";
import { angles, hooks, packaging, projects, scenes } from "../../db/schema";
import { advanceStep, getProjectRow, loadWorkspace, setStaleFlags } from "../../data/workspace";
import { enqueueJob } from "../../jobs/enqueue";
import { toWireJob } from "../../jobs/store";

/**
 * Steps 2–6.
 *
 * Generation is always asynchronous (202 + a job to stream), because every one
 * of these calls a model. Selection and editing are synchronous: they are a
 * single row update and the UI needs the result immediately.
 */
export const pipelineRoutes = new Hono();

const TASK_PATHS = {
  angles: "angles",
  hooks: "hooks",
  script: "script",
  review: "review",
  packaging: "packaging",
} as const satisfies Record<(typeof LLM_TASKS)[number], string>;

async function enqueueGeneration(
  c: Context,
  task: (typeof LLM_TASKS)[number],
) {
  const projectId = c.req.param("id");
  if (!projectId) return c.json({ error: "missing project id" }, 400);

  const project = await getProjectRow(projectId);
  if (!project) return c.json({ error: "not found" }, 404);

  const job = await enqueueJob({
    type: "llm",
    userId: currentUser(c).id,
    projectId,
    data: { task },
    maxAttempts: 3,
  });

  return c.json({ job: toWireJob(job) }, 202);
}

pipelineRoutes.get("/:id/workspace", async (c) => {
  const workspace = await loadWorkspace(c.req.param("id"));
  if (!workspace) return c.json({ error: "not found" }, 404);
  return c.json(workspace);
});

// --- Generation -----------------------------------------------------------

for (const [task, path] of Object.entries(TASK_PATHS)) {
  pipelineRoutes.post(`/:id/${path}/generate`, (c) =>
    enqueueGeneration(c, task as (typeof LLM_TASKS)[number]),
  );
}

// --- Selection ------------------------------------------------------------

pipelineRoutes.post("/:id/angles/:angleId/select", async (c) => {
  const projectId = c.req.param("id");
  const angleId = c.req.param("angleId");

  await db
    .update(angles)
    .set({ isSelected: false })
    .where(eq(angles.projectId, projectId));

  const [selected] = await db
    .update(angles)
    .set({ isSelected: true })
    .where(and(eq(angles.id, angleId), eq(angles.projectId, projectId)))
    .returning();

  if (!selected) return c.json({ error: "angle not found" }, 404);

  // Hooks belong to an angle, so a new angle invalidates them rather than
  // silently keeping hooks written for a different promise.
  await db.delete(hooks).where(eq(hooks.projectId, projectId));
  await setStaleFlags(projectId, ["review", "packaging"], "add");
  await advanceStep(projectId, 3);

  const workspace = await loadWorkspace(projectId);
  return c.json(workspace);
});

pipelineRoutes.post("/:id/hooks/:hookId/select", async (c) => {
  const projectId = c.req.param("id");
  const hookId = c.req.param("hookId");

  await db.update(hooks).set({ isSelected: false }).where(eq(hooks.projectId, projectId));

  const [selected] = await db
    .update(hooks)
    .set({ isSelected: true })
    .where(and(eq(hooks.id, hookId), eq(hooks.projectId, projectId)))
    .returning();

  if (!selected) return c.json({ error: "hook not found" }, 404);

  await advanceStep(projectId, 4);

  const workspace = await loadWorkspace(projectId);
  return c.json(workspace);
});

// --- Editing --------------------------------------------------------------

pipelineRoutes.patch("/:id/scenes/:sceneId", async (c) => {
  const projectId = c.req.param("id");
  const sceneId = c.req.param("sceneId");

  const body = await c.req.json().catch(() => null);
  const parsed = updateSceneInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  const patch = parsed.data;
  const [existing] = await db
    .select()
    .from(scenes)
    .where(and(eq(scenes.id, sceneId), eq(scenes.projectId, projectId)))
    .limit(1);
  if (!existing) return c.json({ error: "scene not found" }, 404);

  const narration = patch.narration ?? existing.narration;
  const narrationChanged = patch.narration !== undefined;

  const [updated] = await db
    .update(scenes)
    .set({
      ...patch,
      // The estimate is derived, never hand-written: editing narration without
      // recomputing it is how a "60 second" video quietly becomes 74 seconds.
      estSeconds: narrationChanged
        ? Math.round(
            (narration.trim().split(/\s+/).filter(Boolean).length /
              WORDS_PER_SECOND) *
              10,
          ) / 10
        : existing.estSeconds,
      staleFlags: narrationChanged
        ? ["voice", "visual", "captions"]
        : existing.staleFlags,
      updatedAt: new Date(),
    })
    .where(eq(scenes.id, sceneId))
    .returning();

  if (narrationChanged) {
    await setStaleFlags(projectId, ["review", "packaging"], "add");
  }

  const workspace = await loadWorkspace(projectId);
  return c.json({ scene: updated, workspace });
});

pipelineRoutes.patch("/:id/packaging", async (c) => {
  const projectId = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const parsed = updatePackagingInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  const [row] = await db
    .update(packaging)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(packaging.projectId, projectId))
    .returning();

  if (!row) return c.json({ error: "packaging not generated yet" }, 404);

  const workspace = await loadWorkspace(projectId);
  return c.json({ workspace });
});

// --- Convenience ----------------------------------------------------------

/** Restarts a project at step 1 without deleting it. */
pipelineRoutes.post("/:id/reset-step", async (c) => {
  const projectId = c.req.param("id");
  const [row] = await db
    .update(projects)
    .set({ currentStep: 1, staleFlags: [], updatedAt: new Date() })
    .where(eq(projects.id, projectId))
    .returning();
  if (!row) return c.json({ error: "not found" }, 404);
  return c.json({ ok: true });
});
