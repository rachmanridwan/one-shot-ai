import { smokeJobInputSchema, type SmokeJobOutput } from "@cg/shared";
import { createLogger } from "../../logger";
import { storage, storageKeys } from "../../storage";
import type { JobHandler } from "../handler";

const log = createLogger("job:system");

/**
 * Phase 0 smoke test.
 *
 * Exercises the whole pipe in one job: API enqueues → worker picks up → writes
 * through the StorageAdapter → reads the bytes back → returns a signed URL the
 * browser can fetch. If this passes, every moving part of the architecture is
 * proven at least once.
 */
export const smokeHandler: JobHandler = async ({
  dbJobId,
  data,
  reportProgress,
}) => {
  const startedAt = Date.now();
  const input = smokeJobInputSchema.parse(data ?? {});

  await reportProgress(15);

  const payload = {
    note: input.note,
    jobId: dbJobId,
    workerPid: process.pid,
    generatedAt: new Date().toISOString(),
  };

  await reportProgress(45);

  const key = storageKeys.system(`smoke/${dbJobId}.json`);
  const stored = await storage.put(
    key,
    Buffer.from(JSON.stringify(payload, null, 2), "utf8"),
    { contentType: "application/json" },
  );

  await reportProgress(75);

  // Read it back — a write that cannot be read is not a working pipe.
  const readBack = await storage.get(key);
  const url = await storage.url(key);

  await reportProgress(100);

  const output: SmokeJobOutput = {
    storageKey: key,
    url,
    bytes: stored.bytes,
    readBackBytes: readBack.byteLength,
    roundTripMs: Date.now() - startedAt,
    workerPid: process.pid,
  };

  log.info(`smoke wrote ${stored.bytes}B to ${key}`);
  return output;
};
