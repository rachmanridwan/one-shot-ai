/**
 * The 11 steps of the creation flow, grouped into the PRD's four phases.
 *
 * Kept as data because the stepper, the project page and (later) the mode logic
 * all need the same ordering and phase boundaries.
 */

export type PhaseId = "idea" | "content" | "visuals" | "finishing";

export interface StepDefinition {
  step: number;
  phase: PhaseId;
  title: string;
  summary: string;
  /** Steps 1–6 are text-only and cheap; 7–11 spend money on media. */
  cheap: boolean;
}

/** Phase labels share one quiet colour; the stepper's state colours carry the meaning. */
export const PHASES: Record<PhaseId, { label: string; color: string }> = {
  idea: { label: "Idea", color: "text-muted-foreground" },
  content: { label: "Content", color: "text-muted-foreground" },
  visuals: { label: "Visualization", color: "text-muted-foreground" },
  finishing: { label: "Finishing", color: "text-muted-foreground" },
};

export const STEPS: StepDefinition[] = [
  { step: 1, phase: "idea", title: "Topic + format", summary: "Topic, goal, duration, platform", cheap: true },
  { step: 2, phase: "idea", title: "Angle", summary: "Five angles fitted to the duration", cheap: true },
  { step: 3, phase: "idea", title: "Hook", summary: "Spoken line, opening visual, on-screen text", cheap: true },
  { step: 4, phase: "content", title: "A/V script", summary: "Scene list with narration and visuals", cheap: true },
  { step: 5, phase: "content", title: "AI review", summary: "Score the script, one-click fixes, cost estimate", cheap: true },
  { step: 6, phase: "content", title: "Packaging", summary: "Titles, thumbnail concept, caption, hashtags", cheap: true },
  { step: 7, phase: "visuals", title: "Style", summary: "Style choices: type, look, tone, captions, music", cheap: false },
  { step: 8, phase: "visuals", title: "Voice", summary: "Per-scene narration with word timings", cheap: false },
  { step: 9, phase: "visuals", title: "Visuals", summary: "Image candidates per scene, optional motion", cheap: false },
  { step: 10, phase: "finishing", title: "Music, captions, SFX", summary: "Music bed with ducking, caption style", cheap: false },
  { step: 11, phase: "finishing", title: "Preview + export", summary: "Timeline preview, render MP4", cheap: false },
];

export const TOTAL_STEPS = STEPS.length;

export function stepsForPhase(phase: PhaseId): StepDefinition[] {
  return STEPS.filter((step) => step.phase === phase);
}
