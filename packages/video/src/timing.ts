import type { VideoProps } from "@cg/shared";

/**
 * Frame math for the composition.
 *
 * Kept separate from the React code so the worker can compute an expected
 * duration without mounting anything.
 */

export function sceneFrameLength(
  durationInSeconds: number,
  fps: number,
): number {
  return Math.max(1, Math.round(durationInSeconds * fps));
}

export function totalDurationInFrames(props: Pick<VideoProps, "scenes" | "format">): number {
  return props.scenes.reduce(
    (sum, scene) => sum + sceneFrameLength(scene.durationInSeconds, props.format.fps),
    0,
  );
}

export interface SceneOffset {
  id: string;
  from: number;
  durationInFrames: number;
}

/** Non-overlapping offsets; scenes are butt-joined for now. */
export function sceneOffsets(
  props: Pick<VideoProps, "scenes" | "format">,
): SceneOffset[] {
  let cursor = 0;
  return props.scenes.map((scene) => {
    const durationInFrames = sceneFrameLength(
      scene.durationInSeconds,
      props.format.fps,
    );
    const offset: SceneOffset = {
      id: scene.id,
      from: cursor,
      durationInFrames,
    };
    cursor += durationInFrames;
    return offset;
  });
}

/** Seconds of timeline consumed by all scenes. */
export function totalDurationInSeconds(
  props: Pick<VideoProps, "scenes">,
): number {
  return props.scenes.reduce((sum, s) => sum + s.durationInSeconds, 0);
}
