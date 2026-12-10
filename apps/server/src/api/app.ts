import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { logger as honoLogger } from "hono/logger";
import { requireOwner, requireSession } from "../auth";
import { REPO_ROOT } from "../env";
import { createLogger } from "../logger";
import { requireOwnedProject } from "./middleware";
import { authRoutes } from "./routes/auth";
import { fileRoutes } from "./routes/files";
import { jobRoutes } from "./routes/jobs";
import { pipelineRoutes } from "./routes/pipeline";
import { mediaRoutes } from "./routes/media";
import { projectRoutes } from "./routes/projects";
import { editRoutes } from "./routes/edit";
import { versionRoutes } from "./routes/versions";
import { settingsRoutes } from "./routes/settings";
import { spendRoutes } from "./routes/spend";
import { styleRoutes } from "./routes/styles";
import { workflowRoutes } from "./routes/workflows";
import { systemRoutes } from "./routes/system";
import { userRoutes } from "./routes/users";

const log = createLogger("api");

/**
 * Application wiring.
 *
 * Two routers on purpose: `/api/auth`, `/api/files` and the health probe are
 * public (a signed URL is its own credential), everything else sits behind the
 * single-user session middleware.
 */
export function createApp() {
  const app = new Hono();
  app.use("*", honoLogger());

  const api = new Hono();

  api.route("/auth", authRoutes);
  api.route("/files", fileRoutes);
  api.get("/system/health", (c) =>
    c.json({ ok: true, uptimeSeconds: Math.round(process.uptime()) }),
  );

  const secured = new Hono();
  secured.use("*", requireSession);
  // Everything under a project is limited to its owner, in one place.
  secured.use("/projects/:id", requireOwnedProject);
  secured.use("/projects/:id/*", requireOwnedProject);
  secured.route("/projects", projectRoutes);
  secured.route("/projects", pipelineRoutes);
  secured.route("/projects", mediaRoutes);
  secured.route("/projects", versionRoutes);
  secured.route("/projects", editRoutes);
  secured.route("/jobs", jobRoutes);
  secured.route("/settings", settingsRoutes);
  secured.route("/spend", spendRoutes);
  secured.route("/styles", styleRoutes);
  secured.route("/workflows", workflowRoutes);
  secured.use("/system/*", requireOwner);
  secured.route("/system", systemRoutes);
  secured.use("/users", requireOwner);
  secured.use("/users/*", requireOwner);
  secured.route("/users", userRoutes);
  api.route("/", secured);

  app.route("/api", api);

  // Unknown API paths must be JSON, never the SPA shell.
  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  // Production: the SPA is served by this process (PRD: "web static via server").
  const webDist = resolve(REPO_ROOT, "apps/web/dist");
  if (existsSync(webDist)) {
    log.info(`serving web build from ${webDist}`);
    app.use("/*", serveStatic({ root: webDist }));
    app.get("*", serveStatic({ path: resolve(webDist, "index.html") }));
  }

  app.onError((error, c) => {
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.json(
      {
        error: "internal error",
        message: error instanceof Error ? error.message : String(error),
      },
      500,
    );
  });

  app.notFound((c) => c.json({ error: "not found" }, 404));

  return app;
}
