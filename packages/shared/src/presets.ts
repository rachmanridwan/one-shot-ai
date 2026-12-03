import type { CaptionStyle } from "./enums";

/**
 * Style presets (step 7).
 *
 * Ids are fixed UUIDs so they can be seeded once and referenced by the
 * project's `presetId` foreign key without a migration per preset. The theme is
 * the same shape the Remotion composition consumes, so a preset is the only
 * place visual identity is defined.
 */

export interface PresetTheme {
  fontFamily: string;
  background: string;
  foreground: string;
  accent: string;
  captionStyle: CaptionStyle;
  captionScale: number;
}

export interface StylePreset {
  id: string;
  name: string;
  description: string;
  tone: string;
  musicMood: string;
  /**
   * One sentence of art direction, in English, appended to every scene's image
   * prompt. Scenes are generated independently, so this shared sentence is what
   * gives them one consistent look instead of eleven unrelated styles.
   */
  imageStyle: string;
  theme: PresetTheme;
}

export const STYLE_PRESETS: readonly StylePreset[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Clean dark",
    description: "Near-black, high contrast, one warm accent. The default.",
    tone: "calm, factual",
    musicMood: "ambient",
    imageStyle:
      "cinematic photography, moody low-key lighting, near-black background with a single warm orange accent light, shallow depth of field, high contrast, no text, no watermark",
    theme: {
      fontFamily: "Inter",
      background: "#0b0b0f",
      foreground: "#f4f4f6",
      accent: "#ff5a1f",
      captionStyle: "karaoke",
      captionScale: 0.048,
    },
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Warm editorial",
    description: "Off-white type on deep umber. Reads like a magazine, not an app.",
    tone: "considered, narrative",
    musicMood: "lo-fi",
    imageStyle:
      "editorial documentary photography, warm natural light, muted earthy palette of umber and cream, soft film grain, candid composition, no text, no watermark",
    theme: {
      fontFamily: "Inter",
      background: "#14100c",
      foreground: "#f7efe3",
      accent: "#e8a33d",
      captionStyle: "plain",
      captionScale: 0.044,
    },
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Neon tech",
    description: "Cold blue-black with a cyan accent. Suits explainers and product.",
    tone: "direct, technical",
    musicMood: "synth",
    imageStyle:
      "sleek futuristic digital art, cold blue-black environment with cyan neon glow, clean geometric forms, volumetric light, high detail, no text, no watermark",
    theme: {
      fontFamily: "Inter",
      background: "#05070d",
      foreground: "#eaf6ff",
      accent: "#38e1ff",
      captionStyle: "karaoke",
      captionScale: 0.05,
    },
  },
];

export const DEFAULT_PRESET_ID = STYLE_PRESETS[0]!.id;

export function presetById(id: string | null | undefined): StylePreset {
  return STYLE_PRESETS.find((preset) => preset.id === id) ?? STYLE_PRESETS[0]!;
}
