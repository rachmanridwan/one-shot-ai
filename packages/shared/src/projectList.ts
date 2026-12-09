import type { Asset } from "./entities";
import type { Workspace } from "./pipeline";
import type { ProjectProgress, StepState } from "./progress";

/**
 * What the Projects list shows to tell one project from another: a picture, the line it opens
 * with (titles repeat, openings rarely do) and where each step stands. Pure, so it is tested.
 */

const EXCERPT_CHARS = 140;

export function excerptOf(text: string, max: number = EXCERPT_CHARS): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

export interface ProjectListDetails {
  /** A signed picture URL, or null when the project has no picture yet. */
  thumbnailUrl: string | null;
  /** The opening line, or what the project is about when nothing is written yet. */
  excerpt: string;
  sceneCount: number;
  /** One state per step of the project's own pipeline, for the segmented progress. */
  stepStates: StepState[];
}

export function projectListDetails(
  workspace: Pick<Workspace, "project" | "scenes" | "assets" | "angles">,
  progress: ProjectProgress,
): ProjectListDetails {
  const { project, scenes, assets, angles } = workspace;
  const isClips = project.pipeline === "clips";
  const withUrl = (asset: Asset) => asset.url !== null;

  let thumbnail: Asset | undefined;
  if (isClips) {
    // The main character comes first: references are numbered oldest first.
    thumbnail = assets
      .filter((asset) => asset.kind === "reference" && withUrl(asset))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  } else {
    const chosen = assets.filter((asset) => asset.kind === "image" && asset.isSelected && withUrl(asset));
    const firstScene = [...scenes].sort((a, b) => a.order - b.order)[0];
    // The opening scene's picture is what a viewer sees first.
    thumbnail = chosen.find((asset) => asset.sceneId === firstScene?.id) ?? chosen[0];
  }

  const firstScene = [...scenes].sort((a, b) => a.order - b.order)[0];
  const angle = angles.find((item) => item.isSelected);
  const excerpt = isClips
    ? excerptOf(project.dialogue)
    : excerptOf(firstScene?.narration || angle?.text || "");

  return {
    thumbnailUrl: thumbnail?.url ?? null,
    excerpt,
    sceneCount: scenes.length,
    stepStates: progress.steps.map((step) => step.state),
  };
}
