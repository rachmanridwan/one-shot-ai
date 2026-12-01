import {
  createProjectSchema,
  updateProjectSchema,
  type Project,
} from "@cg/shared";
import { FORMAT_SPECS, defaultModeFor } from "@cg/shared";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../../db/client";
import { projects } from "../../db/schema";
import { toWireProject } from "../mappers";

export const projectRoutes = new Hono();

projectRoutes.get("/", async (c) => {
  const rows = await db
    .select()
    .from(projects)
    .orderBy(desc(projects.updatedAt))
    .limit(100);
  return c.json({ projects: rows.map(toWireProject) });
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
