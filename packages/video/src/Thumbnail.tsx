import type { VideoProps } from "@cg/shared";
import { Thumbnail } from "@remotion/player";
import type { CSSProperties } from "react";
import { totalDurationInFrames } from "./timing";
import { VideoComposition } from "./VideoComposition";

export interface VideoThumbnailProps {
  inputProps: VideoProps;
  /** Which frame to show. Default is partway into the first scene, where a caption is on screen. */
  frame?: number;
  style?: CSSProperties;
  className?: string;
}

/**
 * One still frame of the real composition: the same React tree the Player and the worker
 * use, so a preview of a caption style or a colour theme is exactly what the export will show.
 */
export function VideoThumbnail({ inputProps, frame = 40, style, className }: VideoThumbnailProps) {
  return (
    <Thumbnail
      component={VideoComposition}
      inputProps={inputProps}
      compositionWidth={inputProps.format.width}
      compositionHeight={inputProps.format.height}
      frameToDisplay={frame}
      durationInFrames={Math.max(frame + 1, totalDurationInFrames(inputProps))}
      fps={inputProps.format.fps}
      style={{ width: "100%", ...style }}
      className={className}
    />
  );
}
