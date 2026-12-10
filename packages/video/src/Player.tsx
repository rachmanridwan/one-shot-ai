import type { VideoProps } from "@cg/shared";
import { Player, type PlayerRef } from "@remotion/player";
import type { CSSProperties, Ref } from "react";
import { totalDurationInFrames } from "./timing";
import { VideoComposition } from "./VideoComposition";

export interface VideoPlayerProps {
  inputProps: VideoProps;
  controls?: boolean;
  loop?: boolean;
  autoPlay?: boolean;
  style?: CSSProperties;
  className?: string;
  /** Lets a screen seek, play and read the current frame (the timeline editor does). */
  playerRef?: Ref<PlayerRef>;
  /** Space plays and pauses while the player has focus. The timeline editor turns it off and handles the key itself. */
  spaceToPlay?: boolean;
}

/**
 * In-browser preview (step 11).
 *
 * Wraps the same composition the worker renders, so scrubbing here is an honest
 * preview of the export rather than an approximation.
 */
export function VideoPlayer({
  inputProps,
  controls = true,
  loop = true,
  autoPlay = false,
  style,
  className,
  playerRef,
  spaceToPlay = true,
}: VideoPlayerProps) {
  return (
    <Player
      ref={playerRef}
      spaceKeyToPlayOrPause={spaceToPlay}
      component={VideoComposition}
      inputProps={inputProps}
      durationInFrames={Math.max(1, totalDurationInFrames(inputProps))}
      fps={inputProps.format.fps}
      compositionWidth={inputProps.format.width}
      compositionHeight={inputProps.format.height}
      controls={controls}
      loop={loop}
      autoPlay={autoPlay}
      style={{ width: "100%", ...style }}
      className={className}
      acknowledgeRemotionLicense
    />
  );
}
