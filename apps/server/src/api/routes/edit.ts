import { editDocSchema, reconcileEdit } from "@cg/shared";
import { Hono } from "hono";
import { z } from "zod";
import { loadEditState, saveEditDoc } from "../../data/edit";
import { buildVideoProps } from "../../render/buildVideoProps";

/**
 * The timeline edit of the active script version (see packages/shared/src/edit.ts).
 *
 * GET gives everything the editor needs in one answer: the video as the pipeline made it (so the
 * editor can apply edits itself while the person works), the edit, and its revision. PUT saves a
 * whole document, and is refused with 409 when someone saved since the revision it names.
 * Ownership of the project is already checked for everything under /projects/:id.
 */
export const editRoutes = new Hono();

async function baseVideo(projectId: string) {
  const base = await buildVideoProps(projectId, { applyEdit: false });
  return { base, sources: base.scenes.map((scene) => ({ sceneId: scene.id, seconds: scene.durationInSeconds })) };
}

editRoutes.get("/:id/edit", async (c) => {
  const projectId = c.req.param("id");
  try {
    const { base, sources } = await baseVideo(projectId);
    const state = await loadEditState(projectId);
    return c.json({
      versionId: state.versionId,
      revision: state.revision,
      edit: reconcileEdit(state.doc, sources),
      base,
    });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : "could not load the edit" }, 400);
  }
});

const saveSchema = z.object({ revision: z.number().int().min(0), edit: editDocSchema });

editRoutes.put("/:id/edit", async (c) => {
  const projectId = c.req.param("id");
  const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid body", detail: parsed.error.issues.slice(0, 3) }, 400);

  let sources;
  try {
    ({ sources } = await baseVideo(projectId));
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : "the project has no video yet" }, 400);
  }
  const state = await loadEditState(projectId);
  if (!state.versionId) return c.json({ error: "the project has no script yet" }, 400);

  const known = new Set(sources.map((source) => source.sceneId));
  const { edit } = parsed.data;
  if (edit.items.length === 0) return c.json({ error: "a video needs at least one piece" }, 400);
  if ([...edit.items, ...edit.removed].some((item) => !known.has(item.sceneId))) {
    return c.json({ error: "the edit names a scene this version does not have" }, 400);
  }

  const reconciled = reconcileEdit(edit, sources);
  const saved = await saveEditDoc(projectId, state.versionId, reconciled, parsed.data.revision);
  if (!saved.ok) {
    return c.json(
      { error: "stale", message: "This video was changed somewhere else since you opened it. Reload to see the latest.", revision: saved.revision },
      409,
    );
  }
  return c.json({ revision: saved.revision, edit: reconciled });
});
