import type { VideoScene, VideoTheme } from "@cg/shared";
import {
  AbsoluteFill,
  Img,
  OffthreadVideo,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { Captions } from "./Captions";

interface SceneViewProps {
  scene: VideoScene;
  theme: VideoTheme;
  /** 1-based index, shown in the placeholder. */
  index: number;
  total: number;
}

/** Ken Burns motion keeps stills from looking like a slideshow. */
function motionTransform(
  motion: VideoScene["motion"],
  progress: number,
): string | undefined {
  switch (motion) {
    case "zoom_in":
      return `scale(${interpolate(progress, [0, 1], [1.03, 1.15])})`;
    case "zoom_out":
      return `scale(${interpolate(progress, [0, 1], [1.15, 1.03])})`;
    case "pan_left":
      return `scale(1.14) translateX(${interpolate(progress, [0, 1], [3, -3])}%)`;
    case "pan_right":
      return `scale(1.14) translateX(${interpolate(progress, [0, 1], [-3, 3])}%)`;
    case "none":
      return undefined;
  }
}

export function SceneView({ scene, theme, index, total }: SceneViewProps) {
  const frame = useCurrentFrame();
  const { durationInFrames, fps, height, width } = useVideoConfig();

  const progress =
    durationInFrames > 1 ? frame / (durationInFrames - 1) : 0;

  const fade = Math.min(8, Math.max(1, Math.floor(durationInFrames * 0.2)));
  // The first scene must never open at zero opacity: a transparent frame 0
  // exports as a black first frame and makes the paused Player look broken.
  // The last scene must never fade out either — a black final frame turns a
  // looping short into a visible flash on the restart.
  const isFirst = index === 1;
  const isLast = index === total;
  const opacity =
    durationInFrames > fade * 2 + 2
      ? interpolate(
          frame,
          [0, fade, durationInFrames - fade, durationInFrames - 1],
          [isFirst ? 1 : 0, 1, 1, isLast ? 1 : 0],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        )
      : 1;

  // On-screen text lands a beat after the cut, not on it.
  const textEnter = spring({
    frame: frame - Math.round(fps * 0.12),
    fps,
    config: { damping: 200, mass: 0.6, stiffness: 120 },
  });

  const headlineSize = Math.round(height * 0.062);
  const kickerSize = Math.round(height * 0.017);

  return (
    <AbsoluteFill style={{ backgroundColor: theme.background, opacity }}>
      {/* Visual layer */}
      <AbsoluteFill style={{ overflow: "hidden" }}>
        {scene.clipUrl ? (
          <OffthreadVideo
            src={scene.clipUrl}
            // A generated talking clip carries its own speech; a motion clip over narration is silent.
            muted={!scene.clipHasAudio}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : scene.visualUrl ? (
          <Img
            src={scene.visualUrl}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: motionTransform(scene.motion, progress),
              transformOrigin: "center",
            }}
          />
        ) : (
          <PlaceholderVisual
            theme={theme}
            scene={scene}
            index={index}
            total={total}
            kickerSize={kickerSize}
          />
        )}
      </AbsoluteFill>

      {/* Legibility scrim */}
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(to bottom, rgba(0,0,0,0.10) 0%, rgba(0,0,0,0.05) 40%, rgba(0,0,0,0.72) 100%)",
        }}
      />

      {/* On-screen text */}
      {scene.onScreenText ? (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: height * 0.13,
            paddingInline: width * 0.08,
            display: "flex",
            justifyContent: "center",
            opacity: textEnter,
            transform: `translateY(${interpolate(textEnter, [0, 1], [18, 0])}px)`,
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: height * 0.012,
            }}
          >
            <div
              style={{
                fontSize: headlineSize,
                fontWeight: 850,
                lineHeight: 1.08,
                letterSpacing: "-0.02em",
                textAlign: "center",
                textTransform: "uppercase",
                color: theme.foreground,
                textShadow: "0 4px 28px rgba(0,0,0,0.7)",
              }}
            >
              {scene.onScreenText}
            </div>
            <div
              style={{
                height: Math.max(3, Math.round(height * 0.005)),
                width: width * 0.14,
                backgroundColor: theme.accent,
                borderRadius: 999,
              }}
            />
          </div>
        </div>
      ) : null}

      <Captions scene={scene} theme={theme} frameHeight={height} />

      {/* Scene counter, useful while editing and harmless on export */}
      <div
        style={{
          position: "absolute",
          top: height * 0.05,
          right: width * 0.06,
          fontSize: kickerSize,
          fontWeight: 700,
          letterSpacing: "0.08em",
          color: theme.foreground,
          opacity: 0.55,
        }}
      >
        {String(index).padStart(2, "0")} / {String(total).padStart(2, "0")}
      </div>
    </AbsoluteFill>
  );
}

function PlaceholderVisual({
  theme,
  scene,
  index,
  total,
  kickerSize,
}: {
  theme: VideoTheme;
  scene: VideoScene;
  index: number;
  total: number;
  kickerSize: number;
}) {
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(120% 90% at 18% 0%, ${theme.accent}33 0%, transparent 55%), linear-gradient(165deg, #16161d 0%, ${theme.background} 60%, #000 100%)`,
        justifyContent: "center",
        alignItems: "center",
        padding: "8%",
      }}
    >
      <div
        style={{
          fontSize: kickerSize * 1.1,
          fontWeight: 700,
          letterSpacing: "0.22em",
          textTransform: "uppercase",
          color: theme.accent,
          marginBottom: kickerSize,
        }}
      >
        Scene {index} of {total}
      </div>
      <div
        style={{
          fontSize: kickerSize * 1.9,
          lineHeight: 1.45,
          color: theme.foreground,
          opacity: 0.72,
          textAlign: "center",
          maxWidth: "86%",
          display: "-webkit-box",
          WebkitLineClamp: 4,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
        }}
      >
        {scene.narration || scene.onScreenText || "No visual assigned yet"}
      </div>
    </AbsoluteFill>
  );
}
