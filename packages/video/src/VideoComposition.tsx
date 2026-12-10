import type { VideoProps } from "@cg/shared";
import { useMemo } from "react";
import { AbsoluteFill, Audio, Sequence } from "remotion";
import { duckFactor, speechRanges } from "./ducking";
import { useThemeFont } from "./font";
import { SceneView } from "./SceneView";
import { fontStack } from "./theme";
import { sceneOffsets } from "./timing";

/**
 * The one composition.
 *
 * `@remotion/player` mounts this in the browser and `@remotion/renderer` renders
 * it from the worker. Anything that only works in one of the two (or that reads
 * the clock, network or random values) breaks the promise that the preview is
 * the export. Keep this component pure with respect to props.
 */
export function VideoComposition(props: VideoProps) {
  const { scenes, theme, format, musicUrl, musicVolume, showSafeArea } = props;

  useThemeFont(theme.fontFamily, theme.fontUrl);

  const offsets = sceneOffsets(props);
  const ranges = useMemo(() => speechRanges({ scenes, format }), [scenes, format]);
  const sceneById = new Map(scenes.map((scene) => [scene.id, scene]));

  return (
    <AbsoluteFill
      style={{
        backgroundColor: theme.background,
        fontFamily: fontStack(theme.fontFamily),
      }}
    >
      {offsets.map((offset, i) => {
        const scene = sceneById.get(offset.id);
        if (!scene) return null;

        return (
          <Sequence
            key={offset.id}
            from={offset.from}
            durationInFrames={offset.durationInFrames}
            name={`Scene ${i + 1}`}
            layout="none"
          >
            {/* Narration lives inside its Sequence so it is bound to this scene's
                timeline rather than the whole composition. */}
            {scene.audioUrl ? (
              <Audio
                src={scene.audioUrl}
                // A trimmed scene starts partway into its sound.
                trimBefore={Math.round(scene.mediaStartSeconds * format.fps)}
                volume={scene.volume}
              />
            ) : null}
            <SceneView
              scene={scene}
              theme={theme}
              index={i + 1}
              total={offsets.length}
            />
          </Sequence>
        );
      })}

      {musicUrl ? (
        <Audio
          src={musicUrl}
          // The mix level where nobody speaks, lowered under speech. "extend" keeps the
          // curve running across loops of a short bed; the default would restart it.
          volume={(frame) => musicVolume * duckFactor(frame, ranges, format.fps)}
          loopVolumeCurveBehavior="extend"
          loop
        />
      ) : null}

      {showSafeArea ? (
        <SafeAreaOverlay
          width={format.width}
          height={format.height}
          accent={theme.accent}
        />
      ) : null}
    </AbsoluteFill>
  );
}

/** Title-safe guides for the editor. Never part of an export. */
function SafeAreaOverlay({
  width,
  height,
  accent,
}: {
  width: number;
  height: number;
  accent: string;
}) {
  return (
    <AbsoluteFill
      style={{
        border: `${Math.max(2, Math.round(width * 0.004))}px dashed ${accent}66`,
        margin: `${height * 0.08}px ${width * 0.06}px`,
        borderRadius: Math.round(width * 0.02),
      }}
    />
  );
}
