import { Hono } from "hono";
import { z } from "zod";
import { activateVersion, duplicateVersion, renameVersion } from "../../data/versions";
import { loadWorkspace } from "../../data/workspace";

/**
 * Script versions of a project. Every answer is the whole workspace, like the other editing
 * routes, so the screen can never show a half-updated project. Ownership of the project is
 * already checked for everything under /projects/:id.
 */
export const versionRoutes = new Hono();

const renameSchema = z.object({ label: z.string().trim().max(80) });

versionRoutes.post("/:id/versions/:versionId/activate", async (c) => {
  const projectId = c.req.param("id");
  if (!(await activateVersion(projectId, c.req.param("versionId")))) return c.json({ error: "version not found" }, 404);
  return c.json(await loadWorkspace(projectId));
});

versionRoutes.patch("/:id/versions/:versionId", async (c) => {
  const projectId = c.req.param("id");
  const parsed = renameSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid body" }, 400);
  if (!(await renameVersion(projectId, c.req.param("versionId"), parsed.data.label))) {
    return c.json({ error: "version not found" }, 404);
  }
  return c.json(await loadWorkspace(projectId));
});

versionRoutes.post("/:id/versions/:versionId/duplicate", async (c) => {
  const projectId = c.req.param("id");
  if (!(await duplicateVersion(projectId, c.req.param("versionId")))) return c.json({ error: "version not found" }, 404);
  return c.json(await loadWorkspace(projectId), 201);
});
