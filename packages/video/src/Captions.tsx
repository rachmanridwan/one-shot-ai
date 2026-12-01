import type { VideoScene, VideoTheme } from "@cg/shared";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { buildCaptionLines } from "./font";
import { captionFontSize } from "./theme";

interface CaptionsProps {
  scene: VideoScene;
  theme: VideoTheme;
  frameHeight: number;
}

/**
 * Burned-in captions.
 *
 * "karaoke" highlights the word being spoken (needs word timings from step 8);
 * "plain" shows the line as static subtitles. Lines are pre-grouped so a caption
 * never reflows mid-sentence — reflow is the single most obvious tell of a
 * generated video.
 */
export function Captions({ scene, theme, frameHeight }: CaptionsProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const timeMs = (frame / fps) * 1000;

  const lines = buildCaptionLines(
    scene.words,
    theme.captionStyle === "karaoke" ? 6 : 9,
  );

  if (lines.length === 0) return null;

  // Give a line a short tail so it lingers between words.
  const TAIL_MS = 280;
  const activeLine = lines.find((line) => {
    const first = line[0];
    const last = line[line.length - 1];
    if (!first || !last) return false;
    return timeMs >= first.startMs && timeMs < last.endMs + TAIL_MS;
  });

  if (!activeLine) return null;

  const fontSize = captionFontSize(theme, frameHeight);
  const isKaraoke = theme.captionStyle === "karaoke";

  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: frameHeight * 0.11,
        display: "flex",
        justifyContent: "center",
        paddingInline: frameHeight * 0.06,
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          gap: `0 ${fontSize * 0.34}px`,
          maxWidth: "100%",
          fontSize,
          lineHeight: 1.25,
          fontWeight: 800,
          letterSpacing: "-0.01em",
          color: theme.foreground,
          textAlign: "center",
          textShadow: "0 2px 18px rgba(0,0,0,0.75), 0 1px 3px rgba(0,0,0,0.9)",
        }}
      >
        {activeLine.map((word, i) => {
          const isActive = isKaraoke
            ? timeMs >= word.startMs && timeMs < word.endMs
            : false;
          const pop = isActive
            ? interpolate(
                timeMs,
                [word.startMs, word.startMs + 70],
                [1, 1.08],
                { extrapolateRight: "clamp" },
              )
            : 1;

          return (
            <span
              key={`${word.word}-${i}`}
              style={{
                color: isActive ? theme.accent : theme.foreground,
                display: "inline-block",
                transform: `scale(${pop})`,
                transition: "none",
              }}
            >
              {word.word}
            </span>
          );
        })}
      </div>
    </div>
  );
}
