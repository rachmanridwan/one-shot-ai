import type { ReferenceRole } from "@cg/shared";
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import { assets, type AssetRow } from "../db/schema";
import { extensionForMime, storage } from "../storage";
import { addAsset } from "./assets";

/**
 * Reference pictures: project-level images that tell a generated clip who or what to show.
 * Each says what it is for (`meta.role`), and every selected one is sent with every clip.
 */

export interface SaveReferenceInput {
  projectId: string;
  data: Buffer;
  mimeType: string;
  role: ReferenceRole;
  source: "ai" | "upload";
  prompt?: string;
  provider?: string | null;
  model?: string | null;
  width?: number | null;
  height?: number | null;
}

export async function saveReference(input: SaveReferenceInput): Promise<AssetRow> {
  const key = `projects/${input.projectId}/references/${randomBytes(6).toString("hex")}.${extensionForMime(input.mimeType, "png")}`;
  await storage.put(key, input.data, { contentType: input.mimeType });

  const row = await addAsset({
    projectId: input.projectId,
    sceneId: null,
    kind: "reference",
    storageKey: key,
    source: input.source,
    meta: {
      role: input.role,
      mimeType: input.mimeType,
      bytes: input.data.length,
      ...(input.prompt ? { prompt: input.prompt } : {}),
    },
    width: input.width ?? null,
    height: input.height ?? null,
    provider: input.provider ?? null,
    model: input.model ?? null,
    // addAsset's "select" deselects its siblings. Several references are in use at once, so
    // it is switched on by hand below.
    select: false,
  });
  await db.update(assets).set({ isSelected: true }).where(eq(assets.id, row.id));
  return { ...row, isSelected: true };
}

/** Removes a reference picture and its file. Other kinds of asset are left alone. */
export async function removeReference(projectId: string, assetId: string): Promise<boolean> {
  const [row] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.projectId, projectId), eq(assets.kind, "reference")))
    .limit(1);
  if (!row) return false;
  await db.delete(assets).where(eq(assets.id, row.id));
  await storage.delete(row.storageKey).catch(() => undefined);
  return true;
}
