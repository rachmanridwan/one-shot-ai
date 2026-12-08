import { serve } from "@hono/node-server";
import { createApp } from "./api/app";
import { closeDb } from "./db/client";
import { ensureStyleOptions } from "./data/styles";
import { ensureOwner } from "./data/users";
import { env } from "./env";
import { startBoss, stopBoss } from "./jobs/queues";
import { createLogger } from "./logger";

const log = createLogger("api");

async function main() {
  // The API only produces jobs; the worker owns consuming them.
  await startBoss("api");
  await ensureOwner();
  await ensureStyleOptions();

  const app = createApp();
  const server = serve(
    { fetch: app.fetch, port: env.PORT, hostname: "0.0.0.0" },
    (info) => {
      log.info(`listening on http://localhost:${info.port} (${env.NODE_ENV})`);
    },
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`${signal} received, shutting down…`);
    server.close();
    await stopBoss();
    await closeDb();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch(async (error: unknown) => {
  log.error("api failed to start", error);
  await stopBoss().catch(() => undefined);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
