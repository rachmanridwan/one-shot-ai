import {
  clipSecondsForDialogue,
  visualsJobInputSchema,
  type AspectRatio,
  type Language,
} from "@cg/shared";
import { getClipSettings, getImageSettings, getVoiceSettings } from "../config";
import {
  clipProviderFor,
  referencePictureProviderFor,
  imageProviderFor,
  musicProvider,
  ttsProviderFor,
  videoMotionProvider,
} from "../providers";

/**
 * What each kind of paid work costs, from the current settings and providers.
 *
 * The one place per-scene prices are worked out, so the production estimate (what a
 * whole video should cost) and the job quote (what this one click costs) can never
 * disagree about the price of a voice line or a picture.
 */
export interface Pricing {
  /** How many picture candidates a scene gets by default. */
  defaultVariants: number;
  voice(narration: string, language: Language): number;
  /** All candidates for one scene. `index` is the scene's 0-based position. */
  pictures(
    scene: { narration: string; visualDesc: string },
    ratio: AspectRatio,
    index: number,
    variants?: number,
  ): number;
  music(seconds: number): number;
  /** One motion clip. */
  motion(seconds: number): number;
  /** One generated talking clip (clips projects). */
  clip(seconds: number): number;
  /** The length a clips scene will be made at: its own, else sized from its words. */
  clipSeconds(scene: { narration: string; clipSeconds: number | null }, language: Language): number;
  /** One generated reference picture. */
  reference(): number;
}

export async function loadPricing(): Promise<Pricing> {
  const { settings: imageConfig } = await getImageSettings();
  const { settings: voiceConfig } = await getVoiceSettings();
  const image = imageProviderFor(imageConfig.provider);
  const tts = ttsProviderFor(voiceConfig.provider);
  const music = musicProvider();
  const motion = videoMotionProvider();
  const defaultVariants = visualsJobInputSchema.parse({}).variants;
  const { settings: clipConfig } = await getClipSettings();
  const clips = clipProviderFor(clipConfig.provider);
  const references = referencePictureProviderFor(clipConfig.provider);

  return {
    defaultVariants,
    voice: (narration, language) =>
      tts.estimateUsd?.({ text: narration, language, voiceId: null, config: voiceConfig }) ?? 0,
    pictures: (scene, ratio, index, variants = defaultVariants) => {
      let total = 0;
      for (let variant = 0; variant < variants; variant += 1) {
        total +=
          image.estimateUsd?.({
            prompt: scene.visualDesc || scene.narration,
            ratio,
            index: index + 1,
            variant,
            config: imageConfig,
          }) ?? 0;
      }
      return total;
    },
    music: (seconds) => music.estimateUsd?.({ seconds: Math.max(4, seconds), mood: "ambient" }) ?? 0,
    motion: (seconds) => motion?.estimateUsd({ imageUrl: "", prompt: "", seconds }) ?? 0,
    clip: (seconds) => clips.estimateUsd({ seconds, config: clipConfig }),
    clipSeconds: (scene, language) =>
      Math.min(
        clipConfig.maxClipSeconds,
        scene.clipSeconds ?? clipSecondsForDialogue(scene.narration, language, clipConfig.maxClipSeconds),
      ),
    reference: () => references.estimateUsd(clipConfig),
  };
}
