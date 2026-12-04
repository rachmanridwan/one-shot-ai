import { visualsJobInputSchema } from "@cg/shared";
import { getImageSettings, getVoiceSettings } from "../config";
import { imageProviderFor, musicProvider, ttsProviderFor } from "../providers";
import type { PipelineContext } from "../providers/types";
import { spentUsd } from "../spend";

/**
 * What producing this video will cost in total, from the same price constants the
 * spend guard reserves against — not a number the language model made up.
 *
 * = money already spent on the project (script generation so far)
 * + voice for every scene
 * + the default number of image candidates per scene
 * + the music bed
 *
 * Motion clips are optional and left out. Free providers (every mock) contribute 0.
 */
export async function estimateProductionUsd(
  projectId: string,
  context: PipelineContext,
): Promise<number> {
  const { project } = context;
  const scenes = context.scenes ?? [];

  const { settings: imageConfig } = await getImageSettings();
  const image = imageProviderFor(imageConfig.provider);
  const music = musicProvider();
  const variants = visualsJobInputSchema.parse({}).variants;

  const { settings: voiceConfig } = await getVoiceSettings();
  const tts = ttsProviderFor(voiceConfig.provider);
  let total = await spentUsd(projectId);

  for (const [index, scene] of scenes.entries()) {
    total +=
      tts.estimateUsd?.({
        text: scene.narration,
        language: project.language,
        voiceId: null,
        config: voiceConfig,
      }) ?? 0;

    for (let variant = 0; variant < variants; variant += 1) {
      total +=
        image.estimateUsd?.({
          prompt: scene.visualDesc || scene.narration,
          ratio: project.aspectRatio,
          index: index + 1,
          variant,
          config: imageConfig,
        }) ?? 0;
    }
  }

  const seconds = scenes.reduce((sum, scene) => sum + (scene.estSeconds ?? 0), 0);
  total += music.estimateUsd?.({ seconds: Math.max(4, seconds), mood: "ambient" }) ?? 0;

  return Number(total.toFixed(4));
}
