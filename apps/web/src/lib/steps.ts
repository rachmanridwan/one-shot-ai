import { stepsFor, type PhaseId, type StepDefinition } from "@cg/shared";

/**
 * The steps of a project are data (`@cg/shared` steps.ts), one list per kind of project.
 * This file only adds how the phases look in the stepper.
 */

export type { PhaseId, StepDefinition };
export { stepsFor };

/** Phase labels share one quiet colour; the stepper's state colours carry the meaning. */
export const PHASES: Record<PhaseId, { label: string; color: string }> = {
  idea: { label: "Idea", color: "text-muted-foreground" },
  content: { label: "Content", color: "text-muted-foreground" },
  visuals: { label: "Visualization", color: "text-muted-foreground" },
  finishing: { label: "Finishing", color: "text-muted-foreground" },
};

export function stepsForPhase(steps: StepDefinition[], phase: PhaseId): StepDefinition[] {
  return steps.filter((step) => step.phase === phase);
}
