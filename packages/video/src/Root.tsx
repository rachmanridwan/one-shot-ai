import { COMPOSITION_ID, type VideoProps } from "@cg/shared";
import { Composition } from "remotion";
import { demoVideoProps } from "./demo";
import { totalDurationInFrames } from "./timing";
import { VideoComposition } from "./VideoComposition";

/**
 * Composition registry.
 *
 * `calculateMetadata` is what makes a single composition serve every project:
 * scene count determines duration, and the frame format travels in props so the
 * same component renders 9:16 and 16:9.
 */
export function RemotionRoot() {
  return (
    <Composition
      id={COMPOSITION_ID}
      component={VideoComposition}
      durationInFrames={totalDurationInFrames(demoVideoProps)}
      fps={demoVideoProps.format.fps}
      width={demoVideoProps.format.width}
      height={demoVideoProps.format.height}
      defaultProps={demoVideoProps}
      calculateMetadata={({ props }) => {
        const videoProps = props as VideoProps;
        return {
          durationInFrames: Math.max(
            1,
            totalDurationInFrames(videoProps),
          ),
          fps: videoProps.format.fps,
          width: videoProps.format.width,
          height: videoProps.format.height,
        };
      }}
    />
  );
}
