import { scenesInUse, summariseEstimate, type CostEstimate } from "@cg/shared";
import { getBudgetSettings } from "../config";
import { spentUsd } from "../spend";
import { loadPricing } from "./pricing";
import { loadWorkspace } from "./workspace";

/**
 * What producing this video costs, from the same price constants the spend guard
 * reserves against, never from a number the language model made up.
 *
 * Only what is still missing is priced: a scene that already has real narration or
 * a real picture is not bought again, so asking late in a project does not
 * double-count what is already in `spentUsd`. "Real" matches the progress rules:
 * placeholder voice and placeholder art do not count as done.
 *
 * The worst case adds every voice line and every picture once more, which is the
 * "regenerate everything once" case. Past the per-video alert amount, a click asks
 * for confirmation first.
 *
 * Not included: the review and packaging writing calls (a fraction of a cent) and
 * optional motion clips. Free providers (every mock) contribute 0.
 */
export async function estimateProduction(projectId: string): Promise<CostEstimate> {
  const workspace = await loadWorkspace(projectId);
  if (!workspace) throw new Error(`project ${projectId} not found`);

  const { project, assets } = workspace;
  const scenes = scenesInUse(workspace.scenes, workspace.removedSceneIds);
  const alertUsd = (await getBudgetSettings()).settings.perVideoAlertUsd;
  const pricing = await loadPricing();

  const hasRealVoice = (sceneId: string, actualSeconds: number | null) => {
    const options = assets.filter((asset) => asset.kind === "voice" && asset.sceneId === sceneId);
    const chosen = options.find((asset) => asset.isSelected) ?? options[0];
    return (actualSeconds ?? 0) > 0 && chosen !== undefined && chosen.provider !== "mock";
  };
  const hasRealImage = (sceneId: string) =>
    assets.some(
      (asset) =>
        asset.kind === "image" &&
        asset.isSelected &&
        asset.sceneId === sceneId &&
        asset.provider !== "mock",
    );

  const isClips = project.pipeline === "clips";
  const hasRealClip = (sceneId: string) =>
    assets.some((asset) => asset.kind === "video" && asset.isSelected && asset.sceneId === sceneId && asset.provider !== "mock");
  let clipsToBuy = 0;
  let clipsFull = 0;
  let voiceToBuy = 0;
  let voiceFull = 0;
  let imagesToBuy = 0;
  let imagesFull = 0;

  for (const [index, scene] of scenes.entries()) {
    const voice = pricing.voice(scene.narration, project.language);
    voiceFull += voice;
    if (!hasRealVoice(scene.id, scene.actualSeconds)) voiceToBuy += voice;

    if (isClips) {
      // A clips scene is a clip, not a picture: its price is its length in seconds.
      const clip = pricing.clip(pricing.clipSeconds(scene, project.language));
      clipsFull += clip;
      if (!hasRealClip(scene.id)) clipsToBuy += clip;
      continue;
    }

    const pictures = pricing.pictures(scene, project.aspectRatio, index);
    imagesFull += pictures;
    if (!hasRealImage(scene.id)) imagesToBuy += pictures;
  }

  const seconds = scenes.reduce((sum, scene) => sum + (scene.estSeconds ?? 0), 0);
  const musicChosen = assets.some((asset) => asset.kind === "music" && asset.isSelected);

  return summariseEstimate({
    spentUsd: await spentUsd(projectId),
    voiceToBuyUsd: voiceToBuy,
    voiceFullUsd: voiceFull,
    imagesToBuyUsd: imagesToBuy,
    imagesFullUsd: imagesFull,
    // Music is optional in a clips project, so it is not counted there.
    musicToBuyUsd: musicChosen || isClips ? 0 : pricing.music(seconds),
    clipsToBuyUsd: clipsToBuy,
    clipsFullUsd: clipsFull,
    alertUsd,
  });
}

/** The expected total, which is what a saved review records. */
export async function estimateProductionUsd(projectId: string): Promise<number> {
  return (await estimateProduction(projectId)).expectedUsd;
}
