import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { logger as honoLogger } from "hono/logger";
import { requireSession } from "../auth";
import { REPO_ROOT } from "../env";
import { createLogger } from "../logger";
import { authRoutes } from "./routes/auth";
import { fileRoutes } from "./routes/files";
import { jobRoutes } from "./routes/jobs";
import { pipelineRoutes } from "./routes/pipeline";
import { mediaRoutes } from "./routes/media";
import { projectRoutes } from "./routes/projects";
import { settingsRoutes } from "./routes/settings";
import { systemRoutes } from "./routes/system";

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
  secured.route("/projects", projectRoutes);
  secured.route("/projects", pipelineRoutes);
  secured.route("/projects", mediaRoutes);
  secured.route("/jobs", jobRoutes);
  secured.route("/settings", settingsRoutes);
  secured.route("/system", systemRoutes);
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
