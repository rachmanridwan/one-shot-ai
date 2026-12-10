import type { Asset, Scene } from "./entities";
import type { Workspace } from "./pipeline";
import { scenesInUse } from "./edit";
import { stepsFor } from "./steps";

/**
 * How far along a project really is.
 *
 * Progress is READ FROM WHAT EXISTS (a chosen angle, a script, voiced scenes, a
 * finished render), never from a stored counter. A counter only moves when some
 * code remembers to move it, and the media steps never did, so a fully voiced
 * project still looked untouched. One function, used by the stepper and tested.
 *
 * Each kind of project (pipeline) has its own list of steps (see steps.ts); this reads the
 * list for the project's pipeline.
 */

export type StepState =
  /** Finished. */
  | "done"
  /** Started, not finished (3 of 10 scenes voiced, or options shown but none chosen). */
  | "partial"
  /** Was finished, but something it depends on changed since (script edited after review). */
  | "stale"
  /** Not started. */
  | "todo";

export interface StepProgress {
  step: number;
  /** The step's stable name from its pipeline's list, such as "voice" or "clips". */
  id: string;
  state: StepState;
  /** Short text for the stepper, such as "3/10" or "6.4/10". */
  detail: string | null;
}

export interface ProjectProgress {
  steps: StepProgress[];
  /** How many of the steps are fully done. */
  completed: number;
  /** The first step that is not fully done: where the user should go next. */
  next: number;
}

type ProgressInput = Pick<
  Workspace,
  | "project"
  | "angles"
  | "hooks"
  | "scenes"
  | "review"
  | "packaging"
  | "assets"
  | "lastRenderAt"
  | "styles"
  | "lastRenderVersionId"
  | "activeVersionId"
  | "activeEditRevision"
  | "lastRenderEditRevision"
  | "removedSceneIds"
>;

const fraction = (done: number, total: number): StepState =>
  total > 0 && done >= total ? "done" : done > 0 ? "partial" : "todo";

/**
 * Voice: every scene has REAL audio. Placeholder beeps (made by the free mock voice) do
 * not count: they are not the narration the video will be judged on.
 */
function voiceProgress(scenes: Scene[], assets: Asset[]): { state: StepState; detail: string | null } {
  const voiceOf = (sceneId: string) => {
    const options = assets.filter((asset) => asset.kind === "voice" && asset.sceneId === sceneId);
    return options.find((asset) => asset.isSelected) ?? options[0];
  };
  const voiced = scenes.filter((scene) => scene.actualSeconds !== null && scene.actualSeconds > 0);
  const realVoiced = voiced.filter((scene) => voiceOf(scene.id)?.provider !== "mock").length;
  const voiceStale = scenes.some((scene) => scene.staleFlags.includes("voice"));
  return {
    state:
      voiceStale && voiced.length > 0
        ? "stale"
        : fraction(realVoiced, scenes.length) === "todo" && voiced.length > 0
          ? "partial"
          : fraction(realVoiced, scenes.length),
    detail:
      voiced.length === 0
        ? null
        : voiceStale
          ? "redo"
          : realVoiced === 0
            ? "placeholder"
            : `${realVoiced}/${scenes.length}`,
  };
}

/** Exported, and nothing changed since. Newest change to scenes or media against the render. */
function exportProgress(
  scenes: Scene[],
  assets: Asset[],
  lastRenderAt: string | null,
  renderedVersionId: string | null,
  activeVersionId: string | null,
  renderedEditRevision: number | null,
  activeEditRevision: number,
): { state: StepState; detail: string | null } {
  if (!lastRenderAt) return { state: "todo", detail: null };
  // An edit saved after the export changes the video. Exports from before edits existed carry no revision.
  if (renderedEditRevision !== null && renderedEditRevision !== activeEditRevision) {
    return { state: "stale", detail: "changed" };
  }
  // Switching to another script version changes what would be exported, whatever the dates say.
  // Exports made before versions existed carry no version and are only judged by date.
  if (renderedVersionId && activeVersionId && renderedVersionId !== activeVersionId) {
    return { state: "stale", detail: "changed" };
  }
  const rendered = Date.parse(lastRenderAt);
  const lastChange = Math.max(
    0,
    ...scenes.map((scene) => Date.parse(scene.updatedAt)),
    ...assets.map((asset) => Date.parse(asset.createdAt)),
  );
  return lastChange > rendered ? { state: "stale", detail: "changed" } : { state: "done", detail: null };
}

export function computeProjectProgress(input: ProgressInput): ProjectProgress {
  if (input.project.pipeline === "clips") return computeClipsProgress(input);

  const { project, angles, hooks, review, packaging, assets, lastRenderAt, styles } = input;
  // A scene taken off the timeline plays nothing, so it does not hold the steps back.
  const scenes = scenesInUse(input.scenes, input.removedSceneIds);
  const ids = stepsFor("narrated");
  const stale = new Set<string>(project.staleFlags);
  const steps: StepProgress[] = [];
  const add = (step: number, state: StepState, detail: string | null = null) =>
    steps.push({ step, id: ids[step - 1]?.id ?? String(step), state, detail });

  // 1. The project exists, so the topic and format were given.
  add(1, "done");

  // 2. Angle: options generated, one chosen.
  add(
    2,
    angles.some((angle) => angle.isSelected) ? "done" : angles.length > 0 ? "partial" : "todo",
    angles.length > 0 && !angles.some((angle) => angle.isSelected) ? "choose one" : null,
  );

  // 3. Hook. A content type that opens straight into its story has no hook step: it
  // counts as done, and says so, rather than blocking the steps after it.
  if (styles.contentType?.payload.skipHook) {
    add(3, "done", "skipped");
  } else {
    add(
      3,
      hooks.some((hook) => hook.isSelected) ? "done" : hooks.length > 0 ? "partial" : "todo",
      hooks.length > 0 && !hooks.some((hook) => hook.isSelected) ? "choose one" : null,
    );
  }

  // 4. Script.
  add(4, scenes.length > 0 ? "done" : "todo", scenes.length > 0 ? `${scenes.length} scenes` : null);

  // 5. Review (out of date once the script changed).
  if (!review) add(5, "todo");
  else add(5, stale.has("review") ? "stale" : "done", stale.has("review") ? "redo" : `${review.overall}/10`);

  // 6. Packaging.
  if (!packaging) add(6, "todo");
  else add(6, stale.has("packaging") ? "stale" : "done", stale.has("packaging") ? "redo" : null);

  // 7. Style: always in effect (an unset choice is the plain default look), so it
  // counts as done, and says "default" until a visual style is picked, which is when
  // it names it.
  add(7, "done", styles.visualStyle?.name ?? "default");

  // 8. Voice.
  const voice = voiceProgress(scenes, assets);
  add(8, voice.state, voice.detail);

  // 9. Visuals: every scene has a chosen REAL picture (placeholder art does not count).
  const imageOf = new Map(
    assets
      .filter((asset) => asset.kind === "image" && asset.isSelected && asset.sceneId)
      .map((asset) => [asset.sceneId as string, asset] as const),
  );
  const imaged = scenes.filter((scene) => imageOf.has(scene.id));
  const realImaged = imaged.filter((scene) => imageOf.get(scene.id)?.provider !== "mock").length;
  const visualStale = scenes.some((scene) => scene.staleFlags.includes("visual"));
  add(
    9,
    visualStale && imaged.length > 0 ? "stale" : fraction(realImaged, scenes.length) === "todo" && imaged.length > 0 ? "partial" : fraction(realImaged, scenes.length),
    imaged.length === 0
      ? null
      : visualStale
        ? "redo"
        : realImaged === 0
          ? "placeholder"
          : `${realImaged}/${scenes.length}`,
  );

  // 10. Music bed chosen.
  add(10, assets.some((asset) => asset.kind === "music" && asset.isSelected) ? "done" : "todo");

  // 11. Edit is optional: it counts as done either way, and says so once something was edited.
  add(11, "done", input.activeEditRevision > 0 ? "edited" : "optional");

  // 12. Exported.
  const exported = exportProgress(
    scenes,
    assets,
    lastRenderAt,
    input.lastRenderVersionId ?? null,
    input.activeVersionId ?? null,
    input.lastRenderEditRevision ?? null,
    input.activeEditRevision ?? 0,
  );
  add(12, exported.state, exported.detail);

  return {
    steps,
    completed: steps.filter((step) => step.state === "done").length,
    next: steps.find((step) => step.state !== "done")?.step ?? steps.length,
  };
}

/** Progress of a generated-clips project: topic, plan, references, voice line, clips, music, edit, export. */
function computeClipsProgress(input: ProgressInput): ProjectProgress {
  const { assets, lastRenderAt } = input;
  const scenes = scenesInUse(input.scenes, input.removedSceneIds);
  const ids = stepsFor("clips");
  const steps: StepProgress[] = [];
  const add = (step: number, state: StepState, detail: string | null = null) =>
    steps.push({ step, id: ids[step - 1]?.id ?? String(step), state, detail });

  // 1. Topic and dialogue: the project exists.
  add(1, "done");

  // 2. Clip plan: the dialogue is split into clips.
  add(2, scenes.length > 0 ? "done" : "todo", scenes.length > 0 ? `${scenes.length} ${scenes.length === 1 ? "clip" : "clips"}` : null);

  // 3. References: at least one picture says who or what to show.
  const references = assets.filter((asset) => asset.kind === "reference");
  add(3, references.length > 0 ? "done" : "todo", references.length > 0 ? `${references.length}` : null);

  // 4. The voice line, used as the voice reference.
  const voice = voiceProgress(scenes, assets);
  add(4, voice.state, voice.detail);

  // 5. Clips: every scene has a chosen REAL clip (the free placeholder does not count).
  const videoOf = new Map(
    assets
      .filter((asset) => asset.kind === "video" && asset.isSelected && asset.sceneId)
      .map((asset) => [asset.sceneId as string, asset] as const),
  );
  const made = scenes.filter((scene) => videoOf.has(scene.id));
  const realMade = made.filter((scene) => videoOf.get(scene.id)?.provider !== "mock").length;
  add(
    5,
    fraction(realMade, scenes.length) === "todo" && made.length > 0 ? "partial" : fraction(realMade, scenes.length),
    made.length === 0 ? null : realMade === 0 ? "placeholder" : `${realMade}/${scenes.length}`,
  );

  // 6. Music is optional: it counts as done either way, and says so when there is none.
  const hasMusic = assets.some((asset) => asset.kind === "music" && asset.isSelected);
  add(6, "done", hasMusic ? null : "optional");

  // 7. Edit is optional, like music.
  add(7, "done", input.activeEditRevision > 0 ? "edited" : "optional");

  // 8. Exported.
  const exported = exportProgress(
    scenes,
    assets,
    lastRenderAt,
    input.lastRenderVersionId ?? null,
    input.activeVersionId ?? null,
    input.lastRenderEditRevision ?? null,
    input.activeEditRevision ?? 0,
  );
  add(8, exported.state, exported.detail);

  return {
    steps,
    completed: steps.filter((step) => step.state === "done").length,
    next: steps.find((step) => step.state !== "done")?.step ?? steps.length,
  };
}
