import { env } from "../env";
import { createLogger } from "../logger";
import { LocalStorage } from "./local";
import type { StorageAdapter } from "./types";

const log = createLogger("storage");

function build(): StorageAdapter {
  switch (env.STORAGE_DRIVER) {
    case "local":
      log.info(`local disk at ${env.storageDir}`);
      return new LocalStorage(env.storageDir);
  }
}

export const storage: StorageAdapter = build();

export * from "./types";
export { verifyStorageSignature } from "./local";
