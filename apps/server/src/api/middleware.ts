import type { MiddlewareHandler } from "hono";
import { currentUser } from "../auth";
import { getOwnedProjectRow } from "../data/workspace";

/**
 * Mounted once on `/projects/:id` and `/projects/:id/*`, so every route under a
 * project is checked here and no handler can forget to. Someone else's project and
 * a project that does not exist both answer 404.
 */
export const requireOwnedProject: MiddlewareHandler = async (c, next) => {
  const id = c.req.param("id");
  const project = id ? await getOwnedProjectRow(currentUser(c).id, id) : undefined;
  if (!project) return c.json({ error: "not found" }, 404);
  await next();
};
