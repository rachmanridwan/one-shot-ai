import {
  editDocSchema,
  scenesInUse,
  type EditDoc,
  type ScriptVersion,
  type ScriptVersionSource,
  type TimelineItem,
} from "@cg/shared";
import { and, asc, eq, inArray, max, sql } from "drizzle-orm";
import { db } from "../db/client";
import {
  assets,
  projects,
  scenes,
  scriptVersions,
  type SceneRow,
  type ScriptVersionRow,
} from "../db/schema";
import { removedScenesOf } from "./edit";
import { setStaleFlags } from "./workspace";

/**
 * Script versions.
 *
 * A version is one script (or clip plan) with its scenes and the media made for them. Making a
 * new script adds a version and makes it the active one; the old one stays, with every picture,
 * voice and clip that was paid for. Everything the app shows, prices or spends on reads only the
 * active version, so a project always behaves as if it had a single script.
 */

/** The database, or a transaction on it: both can run these queries. */
export type DbOrTx = Pick<typeof db, "select" | "insert" | "update" | "delete">;

export async function getActiveVersionId(projectId: string, client: DbOrTx = db): Promise<string | null> {
  const [row] = await client
    .select({ id: projects.activeVersionId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Adds a version to the project and makes it the active one. Pass a transaction, so the version
 * and its scenes appear together or not at all.
 */
export async function createVersion(
  client: DbOrTx,
  input: { projectId: string; source: ScriptVersionSource; label?: string },
): Promise<ScriptVersionRow> {
  const [current] = await client
    .select({ number: max(scriptVersions.number) })
    .from(scriptVersions)
    .where(eq(scriptVersions.projectId, input.projectId));

  const [version] = await client
    .insert(scriptVersions)
    .values({
      projectId: input.projectId,
      number: (current?.number ?? 0) + 1,
      label: input.label ?? "",
      source: input.source,
    })
    .returning();
  if (!version) throw new Error("could not create the script version");

  await client
    .update(projects)
    .set({ activeVersionId: version.id, updatedAt: new Date() })
    .where(eq(projects.id, input.projectId));
  return version;
}

/** Every version of a project, oldest first, with how many scenes each holds. */
export async function listVersions(projectId: string, activeId: string | null): Promise<ScriptVersion[]> {
  const rows = await db
    .select()
    .from(scriptVersions)
    .where(eq(scriptVersions.projectId, projectId))
    .orderBy(asc(scriptVersions.number));
  if (rows.length === 0) return [];

  const counts = await db.execute<{ version_id: string; scenes: number }>(sql`
    select version_id, count(*)::int as scenes from scenes where project_id = ${projectId} group by version_id
  `);
  const sceneCount = new Map(counts.rows.map((row) => [row.version_id, Number(row.scenes)]));

  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    label: row.label,
    source: row.source,
    sceneCount: sceneCount.get(row.id) ?? 0,
    isActive: row.id === activeId,
    createdAt: row.createdAt.toISOString(),
  }));
}

async function versionOf(projectId: string, versionId: string): Promise<ScriptVersionRow | undefined> {
  const [row] = await db
    .select()
    .from(scriptVersions)
    .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.projectId, projectId)))
    .limit(1);
  return row;
}

/**
 * Switches the project to another of its versions. The review and the packaging were written
 * for the version that was active, so they are marked out of date. Returns false when the
 * version is not this project's.
 */
export async function activateVersion(projectId: string, versionId: string): Promise<boolean> {
  if (!(await versionOf(projectId, versionId))) return false;
  if ((await getActiveVersionId(projectId)) === versionId) return true;

  await db.update(projects).set({ activeVersionId: versionId, updatedAt: new Date() }).where(eq(projects.id, projectId));
  await setStaleFlags(projectId, ["review", "packaging"], "add");
  return true;
}

export async function renameVersion(projectId: string, versionId: string, label: string): Promise<boolean> {
  const [row] = await db
    .update(scriptVersions)
    .set({ label: label.trim(), updatedAt: new Date() })
    .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.projectId, projectId)))
    .returning({ id: scriptVersions.id });
  return Boolean(row);
}

/**
 * Copies a version, its scenes and the media rows of those scenes, and makes the copy active.
 * The copied media rows point at the same files, which is why a file is only ever removed when
 * no row uses it any more (see `pruneVersions`). Returns null when the version is not this project's.
 */
export async function duplicateVersion(projectId: string, versionId: string): Promise<ScriptVersionRow | null> {
  const source = await versionOf(projectId, versionId);
  if (!source) return null;

  return db.transaction(async (tx) => {
    const copy = await createVersion(tx, { projectId, source: "duplicate" });
    await tx
      .update(scriptVersions)
      .set({ label: source.label ? `${source.label} (copy)` : "" })
      .where(eq(scriptVersions.id, copy.id));

    const sceneRows = await tx.select().from(scenes).where(eq(scenes.versionId, source.id)).orderBy(asc(scenes.order));
    const idMap = new Map<string, string>();
    for (const row of sceneRows) {
      const { id: oldId, versionId: _version, createdAt: _created, updatedAt: _updated, ...rest } = row;
      const [inserted] = await tx.insert(scenes).values({ ...rest, versionId: copy.id }).returning({ id: scenes.id });
      if (inserted) idMap.set(oldId, inserted.id);
    }

    // The edit names scenes by id, and the copy's scenes have new ones: carry the edit over to them.
    const stored = source.edit ? editDocSchema.safeParse(source.edit) : null;
    if (stored?.success) {
      const carry = (item: TimelineItem): TimelineItem[] => {
        const sceneId = idMap.get(item.sceneId);
        // The first piece of a scene shares the scene's id; the pieces made by splitting keep their own.
        return sceneId ? [{ ...item, sceneId, id: idMap.get(item.id) ?? item.id }] : [];
      };
      const edit: EditDoc = { ...stored.data, items: stored.data.items.flatMap(carry), removed: stored.data.removed.flatMap(carry) };
      await tx.update(scriptVersions).set({ edit }).where(eq(scriptVersions.id, copy.id));
    }

    if (idMap.size > 0) {
      const mediaRows = await tx.select().from(assets).where(eq(assets.projectId, projectId));
      for (const row of mediaRows) {
        const newSceneId = row.sceneId ? idMap.get(row.sceneId) : undefined;
        if (!newSceneId) continue;
        const { id: _id, createdAt: _created, sceneId: _scene, ...rest } = row;
        await tx.insert(assets).values({ ...rest, sceneId: newSceneId });
      }
    }
    return copy;
  });
}

/**
 * The scenes a media job works on: the ones it was told to (by id), or else every scene of the
 * version it was queued for (so a click made on one version never spends on another), or else
 * of the active version.
 */
export async function loadJobScenes(
  projectId: string,
  sceneIds?: string[],
  versionId?: string,
): Promise<SceneRow[]> {
  if (sceneIds && sceneIds.length > 0) {
    return db
      .select()
      .from(scenes)
      .where(and(eq(scenes.projectId, projectId), inArray(scenes.id, sceneIds)))
      .orderBy(asc(scenes.order));
  }
  const wanted = versionId ?? (await getActiveVersionId(projectId));
  if (!wanted) return [];
  const all = await db
    .select()
    .from(scenes)
    .where(and(eq(scenes.projectId, projectId), eq(scenes.versionId, wanted)))
    .orderBy(asc(scenes.order));
  // A scene the edit took off the timeline plays nothing, so nothing is made or paid for it.
  return scenesInUse(all, await removedScenesOf(projectId, wanted));
}
