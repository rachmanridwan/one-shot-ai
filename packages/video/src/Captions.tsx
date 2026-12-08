import type { VideoScene, VideoTheme } from "@cg/shared";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { buildCaptionLines } from "./font";
import { captionFontSize } from "./theme";

interface CaptionsProps {
  scene: VideoScene;
  theme: VideoTheme;
  frameHeight: number;
}

/** How many words share one caption line, per style. Short lines for the punchy styles. */
const WORDS_PER_LINE = { karaoke: 6, plain: 9, bold: 7, pop: 4, minimal: 9 } as const;

/**
 * Burned-in captions.
 *
 * - **karaoke** lights up the word being spoken (needs word timings from step 8)
 * - **plain** shows the line as static subtitles
 * - **bold** shows the line with its longest word picked out in the accent colour
 * - **pop** reveals the words one by one, in capitals, each popping in as it is spoken
 * - **minimal** shows small, quiet lower-case lines
 * - **off** shows nothing
 *
 * Lines are pre-grouped so a caption never reflows mid-sentence: reflow is the single
 * most obvious tell of a generated video.
 */
export function Captions({ scene, theme, frameHeight }: CaptionsProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const timeMs = (frame / fps) * 1000;
  const style = theme.captionStyle;

  if (style === "off") return null;

  const lines = buildCaptionLines(scene.words, WORDS_PER_LINE[style]);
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

  // The word picked out in "bold": the longest in the line (the first, on a tie).
  let keywordIndex = -1;
  if (style === "bold") {
    let longest = 0;
    activeLine.forEach((word, index) => {
      if (word.word.length > longest) {
        longest = word.word.length;
        keywordIndex = index;
      }
    });
  }

  // "pop" shows only the words spoken so far in this line.
  const shown = style === "pop" ? activeLine.filter((word) => timeMs >= word.startMs) : activeLine;

  const minimal = style === "minimal";

  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: frameHeight * (minimal ? 0.07 : 0.11),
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
          fontWeight: minimal ? 500 : style === "pop" ? 900 : 800,
          letterSpacing: minimal ? "0" : "-0.01em",
          color: theme.foreground,
          textAlign: "center",
          textTransform: style === "pop" ? "uppercase" : minimal ? "lowercase" : "none",
          textShadow: minimal
            ? "0 1px 8px rgba(0,0,0,0.6)"
            : "0 2px 18px rgba(0,0,0,0.75), 0 1px 3px rgba(0,0,0,0.9)",
        }}
      >
        {shown.map((word, i) => {
          const spoken = timeMs >= word.startMs && timeMs < word.endMs;
          const isKeyword = style === "bold" && i === keywordIndex;
          const highlighted = style === "karaoke" ? spoken : style === "pop" ? spoken : isKeyword;

          let scale = 1;
          if (style === "karaoke" && spoken) {
            scale = interpolate(timeMs, [word.startMs, word.startMs + 70], [1, 1.08], {
              extrapolateRight: "clamp",
            });
          } else if (style === "pop") {
            // Each word grows in as it starts, and stays.
            scale = interpolate(timeMs, [word.startMs, word.startMs + 90], [0.6, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });
          } else if (isKeyword) {
            scale = 1.1;
          }

          return (
            <span
              key={`${word.word}-${i}`}
              style={{
                color: highlighted ? theme.accent : theme.foreground,
                display: "inline-block",
                transform: `scale(${scale})`,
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
