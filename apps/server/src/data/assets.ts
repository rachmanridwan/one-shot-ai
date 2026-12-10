import type { AssetKind, AssetMeta, AssetSource } from "@cg/shared";
import { and, desc, eq, inArray, isNull, max } from "drizzle-orm";
import { db } from "../db/client";
import { assets, projects, scenes, type AssetRow } from "../db/schema";
import { createLogger } from "../logger";
import { storage } from "../storage";

const log = createLogger("assets");

/** The PRD keeps the five most recent versions of anything regenerable. */
const MAX_VERSIONS = 5;

export interface AddAssetInput {
  projectId: string;
  sceneId?: string | null;
  kind: AssetKind;
  storageKey: string;
  source: AssetSource;
  meta?: AssetMeta;
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  provider?: string | null;
  model?: string | null;
  /**
   * Whether this version becomes the active one. False for extra candidates —
   * generating three visual options must not silently switch the chosen one.
   */
  select?: boolean;
}

/**
 * Inserts a new version of an asset and selects it.
 *
 * Versioning is per (project, scene, kind): regenerating one scene's visual
 * never renumbers another scene's. The previous version is kept but deselected,
 * so "undo" is a selection change rather than a re-generation (and re-billing).
 */
export async function addAsset(input: AddAssetInput): Promise<AssetRow> {
  const scope = input.sceneId
    ? and(
        eq(assets.projectId, input.projectId),
        eq(assets.sceneId, input.sceneId),
        eq(assets.kind, input.kind),
      )
    : and(
        eq(assets.projectId, input.projectId),
        isNull(assets.sceneId),
        eq(assets.kind, input.kind),
      );

  const [current] = await db
    .select({ version: max(assets.version) })
    .from(assets)
    .where(scope);

  const version = (current?.version ?? 0) + 1;
  const select = input.select ?? true;

  if (select) {
    await db.update(assets).set({ isSelected: false }).where(scope);
  }

  const [row] = await db
    .insert(assets)
    .values({
      projectId: input.projectId,
      sceneId: input.sceneId ?? null,
      kind: input.kind,
      storageKey: input.storageKey,
      source: input.source,
      version,
      isSelected: select,
      meta: (input.meta ?? {}) as never,
      durationMs: input.durationMs ?? null,
      width: input.width ?? null,
      height: input.height ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
    })
    .returning();

  if (!row) throw new Error("failed to insert asset");

  await pruneVersions(input.projectId, input.sceneId ?? null, input.kind);
  return row;
}

/** Free placeholder output (made by a mock provider) can be thrown away; anything else cost money or was uploaded. */
export const isDisposable = (row: { provider?: string | null }) => row.provider == null || row.provider === "mock";

/**
 * Which versions to delete: the placeholder ones beyond the newest `keep`, EXCEPT the one in
 * use. Rows must be sorted newest first. The selected version has to survive even when it is
 * old: pick an older image, regenerate other candidates, and a plain "keep the 5 newest" would
 * delete the picture the video is using. A version that was paid for or uploaded is never
 * deleted, however old: it is the person's work and may be needed when going back to an older
 * script version.
 */
export function versionsToPrune<T extends { isSelected: boolean; provider?: string | null }>(
  rowsNewestFirst: T[],
  keep: number,
): T[] {
  return rowsNewestFirst.slice(keep).filter((row) => !row.isSelected && isDisposable(row));
}

/** Deletes versions beyond the retention window, files included. */
async function pruneVersions(
  projectId: string,
  sceneId: string | null,
  kind: AssetKind,
): Promise<void> {
  const scope = sceneId
    ? and(eq(assets.projectId, projectId), eq(assets.sceneId, sceneId), eq(assets.kind, kind))
    : and(eq(assets.projectId, projectId), isNull(assets.sceneId), eq(assets.kind, kind));

  const rows = await db
    .select({ id: assets.id, storageKey: assets.storageKey, isSelected: assets.isSelected, provider: assets.provider })
    .from(assets)
    .where(scope)
    .orderBy(desc(assets.version));

  const doomed = versionsToPrune(rows, MAX_VERSIONS);
  if (doomed.length === 0) return;

  await db.delete(assets).where(inArray(assets.id, doomed.map((row) => row.id)));

  for (const row of doomed) {
    // A duplicated script version points at the same file, so keep it while any row still uses it.
    const [stillUsed] = await db.select({ id: assets.id }).from(assets).where(eq(assets.storageKey, row.storageKey)).limit(1);
    if (stillUsed) continue;
    await storage.delete(row.storageKey).catch((error: unknown) => {
      log.warn(`could not delete ${row.storageKey}: ${String(error)}`);
    });
  }
}

/** Switches which version of an asset is active. */
export async function selectAsset(
  projectId: string,
  assetId: string,
): Promise<AssetRow | null> {
  const [target] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.projectId, projectId)))
    .limit(1);

  if (!target) return null;

  const scope = target.sceneId
    ? and(
        eq(assets.projectId, projectId),
        eq(assets.sceneId, target.sceneId),
        eq(assets.kind, target.kind),
      )
    : and(
        eq(assets.projectId, projectId),
        isNull(assets.sceneId),
        eq(assets.kind, target.kind),
      );

  await db.update(assets).set({ isSelected: false }).where(scope);
  const [selected] = await db
    .update(assets)
    .set({ isSelected: true })
    .where(eq(assets.id, assetId))
    .returning();

  // Selecting a different take changes the scene's real length, which is what
  // the composition times everything against.
  if (selected && selected.kind === "voice" && selected.sceneId && selected.durationMs) {
    await db
      .update(scenes)
      .set({
        actualSeconds: Math.round((selected.durationMs / 1000) * 10) / 10,
        updatedAt: new Date(),
      })
      .where(eq(scenes.id, selected.sceneId));
  }

  return selected ?? null;
}

/** Selected assets for a whole project, keyed by scene then kind. */
export async function selectedAssetsByScene(
  projectId: string,
): Promise<Map<string, { voice?: AssetRow; image?: AssetRow }>> {
  const rows = await db
    .select()
    .from(assets)
    .where(and(eq(assets.projectId, projectId), eq(assets.isSelected, true)));

  const map = new Map<string, { voice?: AssetRow; image?: AssetRow }>();
  for (const row of rows) {
    if (!row.sceneId) continue;
    const entry = map.get(row.sceneId) ?? {};
    if (row.kind === "voice") entry.voice = row;
    if (row.kind === "image") entry.image = row;
    map.set(row.sceneId, entry);
  }
  return map;
}

export async function selectedProjectAsset(
  projectId: string,
  kind: AssetKind,
): Promise<AssetRow | undefined> {
  const [row] = await db
    .select()
    .from(assets)
    .where(
      and(
        eq(assets.projectId, projectId),
        isNull(assets.sceneId),
        eq(assets.kind, kind),
        eq(assets.isSelected, true),
      ),
    )
    .limit(1);
  return row;
}

export async function setMusicVolume(projectId: string, volume: number): Promise<void> {
  await db
    .update(projects)
    .set({ musicVolume: volume, updatedAt: new Date() })
    .where(eq(projects.id, projectId));
}
