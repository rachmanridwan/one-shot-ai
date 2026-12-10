import type { WorkflowPipeline } from "./workflows";

/**
 * The steps of a project, as data, one list per kind of project (pipeline). The stepper,
 * the project page and the progress rules all read the same list, so a new pipeline is a
 * new list and the screen is the same.
 */

export type PhaseId = "idea" | "content" | "visuals" | "finishing";

export interface StepDefinition {
  /** 1-based position in this pipeline's list. */
  step: number;
  /** Stable name; the project page chooses its panel by this, not by the number. */
  id: string;
  phase: PhaseId;
  title: string;
  summary: string;
  /** Text-only and cheap, against steps that spend money on media. */
  cheap: boolean;
}

const list = (defs: ReadonlyArray<Omit<StepDefinition, "step">>): StepDefinition[] =>
  defs.map((def, index) => ({ ...def, step: index + 1 }));

export const NARRATED_STEPS: StepDefinition[] = list([
  { id: "topic", phase: "idea", title: "Topic + format", summary: "Topic, goal, duration, platform", cheap: true },
  { id: "angle", phase: "idea", title: "Angle", summary: "Five angles fitted to the duration", cheap: true },
  { id: "hook", phase: "idea", title: "Hook", summary: "Spoken line, opening visual, on-screen text", cheap: true },
  { id: "script", phase: "content", title: "A/V script", summary: "Scene list with narration and visuals", cheap: true },
  { id: "review", phase: "content", title: "AI review", summary: "Score the script, one-click fixes, cost estimate", cheap: true },
  { id: "packaging", phase: "content", title: "Packaging", summary: "Titles, thumbnail concept, caption, hashtags", cheap: true },
  { id: "style", phase: "visuals", title: "Style", summary: "Style choices: type, look, tone, captions, music", cheap: false },
  { id: "voice", phase: "visuals", title: "Voice", summary: "Per-scene narration with word timings", cheap: false },
  { id: "visuals", phase: "visuals", title: "Visuals", summary: "Image candidates per scene, optional motion", cheap: false },
  { id: "music", phase: "finishing", title: "Music, captions, SFX", summary: "Music bed with ducking, caption style", cheap: false },
  { id: "edit", phase: "finishing", title: "Edit", summary: "Trim, reorder and adjust the timeline", cheap: true },
  { id: "export", phase: "finishing", title: "Preview + export", summary: "Timeline preview, render MP4", cheap: false },
]);

export const CLIPS_STEPS: StepDefinition[] = list([
  { id: "topic", phase: "idea", title: "Topic + dialogue", summary: "The idea and the exact words spoken", cheap: true },
  { id: "clipplan", phase: "content", title: "Clip plan", summary: "Dialogue split into clips, with a prompt for each", cheap: true },
  { id: "references", phase: "visuals", title: "References", summary: "Character, clothing and prop pictures", cheap: false },
  { id: "voice", phase: "visuals", title: "Voice line", summary: "The spoken line, used as the voice reference", cheap: false },
  { id: "clips", phase: "visuals", title: "Clips", summary: "One talking clip per scene", cheap: false },
  { id: "music", phase: "finishing", title: "Music", summary: "Optional music bed", cheap: false },
  { id: "edit", phase: "finishing", title: "Edit", summary: "Trim, reorder and adjust the timeline", cheap: true },
  { id: "export", phase: "finishing", title: "Preview + export", summary: "Join the clips, render MP4", cheap: false },
]);

export function stepsFor(pipeline: WorkflowPipeline): StepDefinition[] {
  return pipeline === "clips" ? CLIPS_STEPS : NARRATED_STEPS;
}
