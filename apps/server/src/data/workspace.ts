import type { LlmTask, Workspace } from "@cg/shared";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../db/client";
import {
  angles,
  assets,
  hooks,
  jobs,
  packaging,
  projects,
  reviews,
  scenes,
  type ProjectRow,
} from "../db/schema";
import {
  toWireAngle,
  toWireAsset,
  toWireHook,
  toWirePackaging,
  toWireProject,
  toWireReview,
  toWireScene,
} from "../api/mappers";
import type { PipelineContext } from "../providers/types";
import { getClipSettings } from "../config";
import { resolveProjectStyles } from "./styles";
import { loadProjectWorkflow } from "./workflows";
import { storage } from "../storage";
import { loadEditState } from "./edit";
import { listVersions } from "./versions";
import { removedSceneIds } from "@cg/shared";

/** Data access shared by the HTTP routes and the job handlers. */

export async function getProjectRow(id: string): Promise<ProjectRow | undefined> {
  const [row] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  return row;
}

/**
 * A project, but only if `userId` owns it. Returns undefined for someone else's
 * project exactly as for one that does not exist, so a URL never reveals which
 * projects exist.
 */
export async function getOwnedProjectRow(
  userId: string,
  id: string,
): Promise<ProjectRow | undefined> {
  if (!UUID.test(id)) return undefined;
  const [row] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, userId)))
    .limit(1);
  return row;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Everything the step workspace needs, in one round trip.
 *
 * The SPA re-fetches this after every generation or edit instead of stitching
 * six endpoints together, so the stepper can never show a half-updated project.
 */
export async function loadWorkspace(
  projectId: string,
  options: { versionId?: string } = {},
): Promise<Workspace | null> {
  const projectRow = await getProjectRow(projectId);
  if (!projectRow) return null;
  // Only one script version is ever shown or worked on; the others wait with their media.
  const versionId = options.versionId ?? projectRow.activeVersionId;

  const [angleRows, hookRows, sceneRows, reviewRows, packagingRows, assetRows] =
    await Promise.all([
      db.select().from(angles).where(eq(angles.projectId, projectId)).orderBy(asc(angles.createdAt)),
      db.select().from(hooks).where(eq(hooks.projectId, projectId)).orderBy(asc(hooks.createdAt)),
      versionId
        ? db.select().from(scenes).where(and(eq(scenes.projectId, projectId), eq(scenes.versionId, versionId))).orderBy(asc(scenes.order))
        : Promise.resolve([]),
      db
        .select()
        .from(reviews)
        .where(eq(reviews.projectId, projectId))
        .orderBy(desc(reviews.createdAt))
        .limit(1),
      db.select().from(packaging).where(eq(packaging.projectId, projectId)).limit(1),
      db.select().from(assets).where(eq(assets.projectId, projectId)).orderBy(desc(assets.version)),
    ]);

  // When the video was last exported, so the stepper can tell "exported" from
  // "exported, then changed". Renders are jobs, not assets.
  const [lastRender] = await db
    .select({ finishedAt: jobs.finishedAt, output: jobs.output })
    .from(jobs)
    .where(and(eq(jobs.projectId, projectId), eq(jobs.type, "render"), eq(jobs.status, "completed")))
    .orderBy(desc(jobs.finishedAt))
    .limit(1);

  // Media of the other versions stays in the database but is not part of this one.
  const sceneIds = new Set(sceneRows.map((row) => row.id));
  const visibleAssets = assetRows.filter((row) => !row.sceneId || sceneIds.has(row.sceneId));

  const editState = await loadEditState(projectId, versionId);

  const reviewRow = reviewRows[0];
  const packagingRow = packagingRows[0];

  return {
    project: toWireProject(projectRow),
    angles: angleRows.map(toWireAngle),
    hooks: hookRows.map(toWireHook),
    scenes: sceneRows.map(toWireScene),
    review: reviewRow ? toWireReview(reviewRow) : null,
    packaging: packagingRow ? toWirePackaging(packagingRow) : null,
    assets: await Promise.all(
      visibleAssets.map(async (row) => toWireAsset(row, await storage.url(row.storageKey))),
    ),
    musicVolume: projectRow.musicVolume,
    lastRenderAt: lastRender?.finishedAt ? lastRender.finishedAt.toISOString() : null,
    lastRenderVersionId:
      typeof (lastRender?.output as { versionId?: unknown } | null)?.versionId === "string"
        ? ((lastRender?.output as { versionId: string }).versionId)
        : null,
    activeEditRevision: editState.revision,
    lastRenderEditRevision:
      typeof (lastRender?.output as { editRevision?: unknown } | null)?.editRevision === "number"
        ? (lastRender?.output as { editRevision: number }).editRevision
        : null,
    removedSceneIds: removedSceneIds(editState.doc),
    versions: await listVersions(projectId, versionId),
    activeVersionId: versionId,
    styles: await resolveProjectStyles(projectRow),
    workflow: await workflowSummary(projectRow.workflowId),
  };
}

async function workflowSummary(workflowId: string | null) {
  const workflow = await loadProjectWorkflow(workflowId);
  return workflow
    ? { id: workflow.id, name: workflow.name, pipeline: workflow.pipeline, locks: workflow.locks }
    : null;
}

/** The project plus whatever earlier steps the task depends on. */
export async function loadPipelineContext(
  projectId: string,
  task: LlmTask,
): Promise<PipelineContext> {
  const projectRow = await getProjectRow(projectId);
  if (!projectRow) throw new Error(`project ${projectId} not found`);

  const [angleRow] = await db
    .select()
    .from(angles)
    .where(and(eq(angles.projectId, projectId), eq(angles.isSelected, true)))
    .limit(1);

  const [hookRow] = await db
    .select()
    .from(hooks)
    .where(and(eq(hooks.projectId, projectId), eq(hooks.isSelected, true)))
    .limit(1);

  // Angles and hooks do not need the script; everything later does.
  const needsScenes = task === "review" || task === "packaging";
  const sceneRows = needsScenes
    ? await db
        .select()
        .from(scenes)
        .where(
          projectRow.activeVersionId
            ? and(eq(scenes.projectId, projectId), eq(scenes.versionId, projectRow.activeVersionId))
            : sql`false`,
        )
        .orderBy(asc(scenes.order))
    : [];

  return {
    project: toWireProject(projectRow),
    styles: await resolveProjectStyles(projectRow),
    workflow: await loadProjectWorkflow(projectRow.workflowId),
    clips: projectRow.pipeline === "clips" ? { maxSeconds: (await getClipSettings()).settings.maxClipSeconds } : null,
    angle: angleRow ? toWireAngle(angleRow) : null,
    hook: hookRow ? toWireHook(hookRow) : null,
    scenes: sceneRows.map(toWireScene),
  };
}

/**
 * Marks a project as in progress and touches its update time.
 *
 * Progress itself is never stored: the stepper reads it from what exists (see
 * `computeProjectProgress`), so there is no counter to keep in step.
 */
export async function markInProgress(projectId: string): Promise<void> {
  await db
    .update(projects)
    .set({ status: "in_progress", updatedAt: new Date() })
    .where(eq(projects.id, projectId));
}

/** Adds or removes a project-level stale flag. */
export async function setStaleFlags(
  projectId: string,
  flags: string[],
  mode: "add" | "remove",
): Promise<void> {
  const [row] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!row) return;

  const current = new Set(row.staleFlags ?? []);
  for (const flag of flags) {
    if (mode === "add") current.add(flag as never);
    else current.delete(flag as never);
  }

  await db
    .update(projects)
    .set({ staleFlags: [...current] as never, updatedAt: new Date() })
    .where(eq(projects.id, projectId));
}
