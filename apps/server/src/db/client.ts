import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../env";
import { createLogger } from "../logger";
import * as schema from "./schema";

const log = createLogger("db");

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

pool.on("error", (error) => {
  log.error("idle client error", error);
});

export const db = drizzle(pool, { schema });
export type Database = typeof db;
export { schema };

export async function closeDb(): Promise<void> {
  await pool.end();
}
