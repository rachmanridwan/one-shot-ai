import type { Workspace } from "./pipeline";

/**
 * How far along a project really is.
 *
 * Progress is READ FROM WHAT EXISTS (a chosen angle, a script, voiced scenes, a
 * finished render), never from a stored counter. A counter only moves when some
 * code remembers to move it, and the media steps never did, so a fully voiced
 * project still looked untouched. One function, used by the stepper and tested.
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
  state: StepState;
  /** Short text for the stepper, such as "3/10" or "6.4/10". */
  detail: string | null;
}

export interface ProjectProgress {
  steps: StepProgress[];
  /** How many of the 11 steps are fully done. */
  completed: number;
  /** The first step that is not fully done: where the user should go next. */
  next: number;
}

type ProgressInput = Pick<
  Workspace,
  "project" | "angles" | "hooks" | "scenes" | "review" | "packaging" | "assets" | "lastRenderAt" | "styles"
>;

const fraction = (done: number, total: number): StepState =>
  total > 0 && done >= total ? "done" : done > 0 ? "partial" : "todo";

export function computeProjectProgress(input: ProgressInput): ProjectProgress {
  const { project, angles, hooks, scenes, review, packaging, assets, lastRenderAt, styles } = input;
  const stale = new Set<string>(project.staleFlags);
  const steps: StepProgress[] = [];
  const add = (step: number, state: StepState, detail: string | null = null) =>
    steps.push({ step, state, detail });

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

  // 8. Voice: every scene has REAL audio. Placeholder beeps (made by the free mock
  // voice) do not count: they are not the narration the video will be judged on.
  const voiceOf = (sceneId: string) => {
    const options = assets.filter((asset) => asset.kind === "voice" && asset.sceneId === sceneId);
    return options.find((asset) => asset.isSelected) ?? options[0];
  };
  const voiced = scenes.filter((scene) => scene.actualSeconds !== null && scene.actualSeconds > 0);
  const realVoiced = voiced.filter((scene) => voiceOf(scene.id)?.provider !== "mock").length;
  const voiceStale = scenes.some((scene) => scene.staleFlags.includes("voice"));
  add(
    8,
    voiceStale && voiced.length > 0 ? "stale" : fraction(realVoiced, scenes.length) === "todo" && voiced.length > 0 ? "partial" : fraction(realVoiced, scenes.length),
    voiced.length === 0
      ? null
      : voiceStale
        ? "redo"
        : realVoiced === 0
          ? "placeholder"
          : `${realVoiced}/${scenes.length}`,
  );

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

  // 11. Exported, and nothing changed since. Newest change to scenes or media vs the render.
  if (!lastRenderAt) {
    add(11, "todo");
  } else {
    const rendered = Date.parse(lastRenderAt);
    const lastChange = Math.max(
      0,
      ...scenes.map((scene) => Date.parse(scene.updatedAt)),
      ...assets.map((asset) => Date.parse(asset.createdAt)),
    );
    add(11, lastChange > rendered ? "stale" : "done", lastChange > rendered ? "changed" : null);
  }

  return {
    steps,
    completed: steps.filter((step) => step.state === "done").length,
    next: steps.find((step) => step.state !== "done")?.step ?? steps.length,
  };
}
