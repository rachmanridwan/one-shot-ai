import { summariseEstimate, visualsJobInputSchema, type CostEstimate } from "@cg/shared";
import { getBudgetSettings, getImageSettings, getVoiceSettings } from "../config";
import { imageProviderFor, musicProvider, ttsProviderFor } from "../providers";
import { spentUsd } from "../spend";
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
 * "regenerate everything once" case the per-video budget has to absorb.
 *
 * Not included: the review and packaging writing calls (a fraction of a cent) and
 * optional motion clips. Free providers (every mock) contribute 0.
 */
export async function estimateProduction(projectId: string): Promise<CostEstimate> {
  const workspace = await loadWorkspace(projectId);
  if (!workspace) throw new Error(`project ${projectId} not found`);

  const { project, scenes, assets } = workspace;

  const { settings: imageConfig } = await getImageSettings();
  const { settings: voiceConfig } = await getVoiceSettings();
  const budgetUsd = (await getBudgetSettings()).settings.perVideoUsd;
  const image = imageProviderFor(imageConfig.provider);
  const tts = ttsProviderFor(voiceConfig.provider);
  const music = musicProvider();
  const variants = visualsJobInputSchema.parse({}).variants;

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

  let voiceToBuy = 0;
  let voiceFull = 0;
  let imagesToBuy = 0;
  let imagesFull = 0;

  for (const [index, scene] of scenes.entries()) {
    const voice =
      tts.estimateUsd?.({
        text: scene.narration,
        language: project.language,
        voiceId: null,
        config: voiceConfig,
      }) ?? 0;
    voiceFull += voice;
    if (!hasRealVoice(scene.id, scene.actualSeconds)) voiceToBuy += voice;

    let pictures = 0;
    for (let variant = 0; variant < variants; variant += 1) {
      pictures +=
        image.estimateUsd?.({
          prompt: scene.visualDesc || scene.narration,
          ratio: project.aspectRatio,
          index: index + 1,
          variant,
          config: imageConfig,
        }) ?? 0;
    }
    imagesFull += pictures;
    if (!hasRealImage(scene.id)) imagesToBuy += pictures;
  }

  const seconds = scenes.reduce((sum, scene) => sum + (scene.estSeconds ?? 0), 0);
  const musicChosen = assets.some((asset) => asset.kind === "music" && asset.isSelected);
  const musicToBuy = musicChosen
    ? 0
    : (music.estimateUsd?.({ seconds: Math.max(4, seconds), mood: "ambient" }) ?? 0);

  return summariseEstimate({
    spentUsd: await spentUsd(projectId),
    voiceToBuyUsd: voiceToBuy,
    voiceFullUsd: voiceFull,
    imagesToBuyUsd: imagesToBuy,
    imagesFullUsd: imagesFull,
    musicToBuyUsd: musicToBuy,
    budgetUsd,
  });
}

/** The expected total, which is what a saved review records. */
export async function estimateProductionUsd(projectId: string): Promise<number> {
  return (await estimateProduction(projectId)).expectedUsd;
}
