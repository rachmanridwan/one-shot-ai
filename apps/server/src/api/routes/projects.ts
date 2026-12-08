import {
  computeProjectProgress,
  createProjectSchema,
  updateProjectSchema,
  type Project,
  type ProjectListItem,
} from "@cg/shared";
import { FORMAT_SPECS, defaultModeFor } from "@cg/shared";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { currentUser } from "../../auth";
import { estimateProduction } from "../../data/costEstimate";
import { loadWorkspace } from "../../data/workspace";
import { db } from "../../db/client";
import { projects } from "../../db/schema";
import { toWireProject } from "../mappers";

export const projectRoutes = new Hono();

projectRoutes.get("/", async (c) => {
  const rows = await db
    .select()
    .from(projects)
    .where(eq(projects.ownerId, currentUser(c).id))
    .orderBy(desc(projects.updatedAt))
    .limit(100);

  // Progress is computed from what exists, exactly as the workspace stepper does,
  // so the list can never disagree with the project page. Batched so a long list
  // does not open hundreds of queries at once.
  const items: ProjectListItem[] = [];
  for (let start = 0; start < rows.length; start += 8) {
    const batch = await Promise.all(
      rows.slice(start, start + 8).map(async (row): Promise<ProjectListItem> => {
        const workspace = await loadWorkspace(row.id);
        const progress = workspace ? computeProjectProgress(workspace) : null;
        return {
          ...toWireProject(row),
          progress: {
            completed: progress?.completed ?? 0,
            total: progress?.steps.length ?? 11,
            nextStep: progress?.next ?? 1,
          },
        };
      }),
    );
    items.push(...batch);
  }

  return c.json({ projects: items });
});

projectRoutes.post("/", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createProjectSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  const input = parsed.data;
  const spec = FORMAT_SPECS[input.durationFormat];

  const [row] = await db
    .insert(projects)
    .values({
      ownerId: currentUser(c).id,
      topic: input.topic,
      notes: input.notes ?? "",
      goal: input.goal ?? "educate",
      durationFormat: input.durationFormat,
      platform: input.platform ?? spec.defaultPlatforms[0] ?? "tiktok",
      aspectRatio: input.aspectRatio ?? spec.defaultAspectRatio,
      language: input.language ?? "id",
      mode: input.mode ?? defaultModeFor(input.durationFormat),
      currentStep: 1,
      status: "draft",
    })
    .returning();

  if (!row) return c.json({ error: "insert failed" }, 500);

  const project: Project = toWireProject(row);
  return c.json({ project }, 201);
});

/**
 * Expected and worst-case cost of producing this video, from the current price
 * settings and the media that already exists.
 */
projectRoutes.get("/:id/cost-estimate", async (c) => {
  const id = c.req.param("id");
  const [row] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, id)).limit(1);
  if (!row) return c.json({ error: "not found" }, 404);
  return c.json(await estimateProduction(id));
});

projectRoutes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const [row] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, id))
    .limit(1);
  if (!row) return c.json({ error: "not found" }, 404);
  return c.json({ project: toWireProject(row) });
});

projectRoutes.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const parsed = updateProjectSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  const patch = parsed.data;
  // Changing the duration re-shapes everything downstream; the stale flags are
  // set here rather than in the UI so the rule lives in one place.
  const changesFormat =
    patch.durationFormat !== undefined || patch.aspectRatio !== undefined;

  const [row] = await db
    .update(projects)
    .set({
      ...patch,
      ...(changesFormat
        ? { staleFlags: ["review", "packaging"] as const }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(projects.id, id))
    .returning();

  if (!row) return c.json({ error: "not found" }, 404);
  return c.json({ project: toWireProject(row) });
});

projectRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await db.delete(projects).where(eq(projects.id, id));
  return c.json({ ok: true });
});
