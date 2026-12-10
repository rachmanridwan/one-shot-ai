import { editDocSchema, removedSceneIds, type EditDoc } from "@cg/shared";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client";
import { projects, scriptVersions } from "../db/schema";
import { getActiveVersionId } from "./versions";

/**
 * Storage of the edit of a script version (see packages/shared/src/edit.ts). The document is a
 * column of the version; `edit_revision` counts saves, so two browser tabs cannot silently
 * overwrite each other: a save names the revision it was made from and is refused if it moved.
 */

export interface EditState {
  versionId: string | null;
  /** Null until the first save: the project plays exactly as the pipeline made it. */
  doc: EditDoc | null;
  revision: number;
}

export async function loadEditState(projectId: string, versionId?: string | null): Promise<EditState> {
  const wanted = versionId ?? (await getActiveVersionId(projectId));
  if (!wanted) return { versionId: null, doc: null, revision: 0 };
  const [row] = await db
    .select({ edit: scriptVersions.edit, revision: scriptVersions.editRevision })
    .from(scriptVersions)
    .where(and(eq(scriptVersions.id, wanted), eq(scriptVersions.projectId, projectId)))
    .limit(1);
  if (!row) return { versionId: null, doc: null, revision: 0 };
  // A stored document that no longer parses (an older shape) is treated as no edit rather than breaking the project.
  const parsed = row.edit ? editDocSchema.safeParse(row.edit) : null;
  return { versionId: wanted, doc: parsed?.success ? parsed.data : null, revision: row.revision };
}

/** Scenes the edit has taken off the timeline, so nothing is made or priced for them. */
export async function removedScenesOf(projectId: string, versionId?: string | null): Promise<string[]> {
  return removedSceneIds((await loadEditState(projectId, versionId)).doc);
}

export type SaveResult = { ok: true; revision: number } | { ok: false; revision: number };

/** Saves a document if nobody saved since `expectedRevision`. */
export async function saveEditDoc(
  projectId: string,
  versionId: string,
  doc: EditDoc,
  expectedRevision: number,
): Promise<SaveResult> {
  const [updated] = await db
    .update(scriptVersions)
    .set({ edit: doc, editRevision: sql`${scriptVersions.editRevision} + 1`, updatedAt: new Date() })
    .where(
      and(
        eq(scriptVersions.id, versionId),
        eq(scriptVersions.projectId, projectId),
        eq(scriptVersions.editRevision, expectedRevision),
      ),
    )
    .returning({ revision: scriptVersions.editRevision });

  if (updated) {
    await db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, projectId));
    return { ok: true, revision: updated.revision };
  }
  const [current] = await db
    .select({ revision: scriptVersions.editRevision })
    .from(scriptVersions)
    .where(eq(scriptVersions.id, versionId))
    .limit(1);
  return { ok: false, revision: current?.revision ?? expectedRevision };
}
