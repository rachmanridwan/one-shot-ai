import {
  scenesInUse,
  STYLE_PREVIEW_SUBJECT,
  stylePreviewJobInputSchema,
  clipsJobInputSchema,
  llmJobInputSchema,
  motionJobInputSchema,
  musicJobInputSchema,
  visualsJobInputSchema,
  voiceJobInputSchema,
  type JobType,
} from "@cg/shared";
import { getLlmSettings } from "../config";
import { MAX_SCRIPT_REWRITES } from "../jobs/handlers/llm";
import { buildCall } from "../prompts";
import { llmProviderFor } from "../providers";
import type { LlmCall } from "../providers/types";
import { loadPricing } from "./pricing";
import { loadPipelineContext, loadWorkspace } from "./workspace";

/**
 * What one job will cost, worked out before it is queued.
 *
 * This is the price the person sees on the button, the number the per-video alert
 * compares, and the cap the spend guard holds the job to while it runs (see
 * `reserve()` in spend.ts). It uses exactly the same per-scene prices as the
 * production estimate (data/pricing.ts), so the two cannot disagree.
 *
 * Returns 0 for free work (a render, or any mock provider).
 */
export async function quoteJob(projectId: string | null, type: JobType, data: unknown): Promise<number> {
  if (type === "render") return 0;

  // Sample pictures for visual styles belong to no project: one picture each, the same price
  // as any picture at the current settings.
  if (type === "image" && data && typeof data === "object" && "stylePreview" in data) {
    const { stylePreview } = stylePreviewJobInputSchema.parse(data);
    const pricing = await loadPricing();
    const one = pricing.pictures({ narration: "", visualDesc: STYLE_PREVIEW_SUBJECT }, "9:16", 0, 1);
    return one * (stylePreview.styleIds?.length ?? 0);
  }
  if (!projectId) throw new Error("this kind of job needs a project");

  if (type === "llm") {
    const { task } = llmJobInputSchema.parse(data);
    const context = await loadPipelineContext(projectId, task);
    const { settings: llmConfig } = await getLlmSettings();
    const call: LlmCall = { ...buildCall(task, context), config: llmConfig };
    const perCall = llmProviderFor(llmConfig.provider).estimateUsd?.(call) ?? 0;
    // The script is rewritten up to MAX_SCRIPT_REWRITES times when its length is off.
    return perCall * (task === "script" ? 1 + MAX_SCRIPT_REWRITES : 1);
  }

  const workspace = await loadWorkspace(projectId);
  if (!workspace) throw new Error(`project ${projectId} not found`);
  const { project, assets } = workspace;
  // A scene taken off the timeline is not made or paid for.
  const scenes = scenesInUse(workspace.scenes, workspace.removedSceneIds);
  const pricing = await loadPricing();
  const only = (ids: string[] | undefined) => (ids ? scenes.filter((scene) => ids.includes(scene.id)) : scenes);

  switch (type) {
    case "tts": {
      const input = voiceJobInputSchema.parse(data ?? {});
      return only(input.sceneIds).reduce((sum, scene) => sum + pricing.voice(scene.narration, project.language), 0);
    }
    case "image": {
      // One reference picture for a clips project.
      if (data && typeof data === "object" && "reference" in data) return pricing.reference();
      const input = visualsJobInputSchema.parse(data ?? {});
      const chosen = new Set(only(input.sceneIds).map((scene) => scene.id));
      return scenes.reduce(
        (sum, scene, index) =>
          chosen.has(scene.id) ? sum + pricing.pictures(scene, project.aspectRatio, index, input.variants) : sum,
        0,
      );
    }
    case "music": {
      const input = musicJobInputSchema.parse(data ?? {});
      const seconds = input.seconds ?? scenes.reduce((sum, scene) => sum + (scene.estSeconds ?? 0), 0);
      return pricing.music(seconds);
    }
    case "video": {
      // Generated talking clips, one per planned scene, at each scene's own length.
      if (project.pipeline === "clips") {
        const clipsInput = clipsJobInputSchema.parse(data ?? {});
        return only(clipsInput.sceneIds).reduce(
          (sum, scene) => sum + pricing.clip(pricing.clipSeconds(scene, project.language)),
          0,
        );
      }
      const input = motionJobInputSchema.parse(data ?? {});
      // Only scenes with a chosen picture get a clip, as in the video handler.
      const withPicture = new Set(
        assets.filter((asset) => asset.kind === "image" && asset.isSelected).map((asset) => asset.sceneId),
      );
      return only(input.sceneIds)
        .filter((scene) => withPicture.has(scene.id))
        .reduce(
          (sum, scene) => sum + pricing.motion(input.seconds ?? Math.round(scene.actualSeconds ?? scene.estSeconds ?? 5)),
          0,
        );
    }
    default:
      return 0;
  }
}
