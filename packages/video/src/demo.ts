import { videoPropsSchema, type VideoProps, type WordTiming } from "@cg/shared";
import { DEFAULT_VIDEO_THEME } from "@cg/shared";

/**
 * Demo props used by Remotion Studio, the in-app Player demo and the Phase 0
 * render smoke test. Deliberately Indonesian — the pipeline must prove non-ASCII
 * text and word timings survive bundling, rendering and font fallback.
 */

function timeWords(
  text: string,
  startMs: number,
  msPerWord = 330,
): WordTiming[] {
  const parts = text.split(/\s+/).filter(Boolean);
  let cursor = startMs;
  return parts.map((word) => {
    const start = cursor;
    cursor += msPerWord;
    return { word, startMs: start, endMs: cursor };
  });
}

function sceneFromNarration(
  index: number,
  narration: string,
  onScreenText: string | null,
  motion: "zoom_in" | "zoom_out" | "pan_left" | "pan_right",
) {
  const words = timeWords(narration, 0);
  const last = words[words.length - 1];
  const seconds = Math.max(2, Math.ceil(((last?.endMs ?? 2000) + 500) / 100) / 10);
  return {
    id: `demo-scene-${index}`,
    durationInSeconds: seconds,
    narration,
    onScreenText,
    visualUrl: null,
    words,
    motion,
  };
}

export const demoVideoProps: VideoProps = videoPropsSchema.parse({
  format: { width: 1080, height: 1920, fps: 30 },
  theme: {
    ...DEFAULT_VIDEO_THEME,
    accent: "#ff5a1f",
  },
  scenes: [
    sceneFromNarration(
      1,
      "Kamu minum kopi jam tujuh pagi? Itu justru kesalahan.",
      "STOP KOPI JAM 7",
      "zoom_in",
    ),
    sceneFromNarration(
      2,
      "Kortisol alami tubuh memuncak di pagi hari. Kafein datang terlalu cepat.",
      "KORTISOL PUNCAK PAGI",
      "pan_right",
    ),
    sceneFromNarration(
      3,
      "Tunggu sembilan puluh menit. Energi lebih rata, tidur lebih nyenyak.",
      "TUNGGU 90 MENIT",
      "zoom_out",
    ),
  ] as unknown as VideoProps["scenes"],
  musicUrl: null,
  musicVolume: 0.12,
  showSafeArea: false,
});

/** A 16:9 variant so both aspect ratios can be exercised from one demo. */
export const demoVideoPropsWide: VideoProps = videoPropsSchema.parse({
  ...demoVideoProps,
  format: { width: 1920, height: 1080, fps: 30 },
});

/**
 * A one-scene sample for previewing a look: the first demo scene with the given theme and
 * caption style. Used by the Styles page to show what a style does.
 */
export function styleSampleProps(theme: Partial<VideoProps["theme"]>, imageUrl: string | null = null): VideoProps {
  return videoPropsSchema.parse({
    ...demoVideoProps,
    // With a picture, the scene shows it behind the text, as a real scene would.
    scenes: demoVideoProps.scenes.slice(0, 1).map((scene) => ({ ...scene, visualUrl: imageUrl })),
    theme: { ...demoVideoProps.theme, ...theme },
  });
}
