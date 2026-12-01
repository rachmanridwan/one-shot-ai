import { resolve } from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createLogger } from "../logger";
import { closeDb, db } from "./client";

const log = createLogger("migrate");
const migrationsFolder = resolve(import.meta.dirname, "../../drizzle");

log.info(`applying migrations from ${migrationsFolder}`);

await migrate(db, { migrationsFolder });
await closeDb();

log.info("migrations applied");
