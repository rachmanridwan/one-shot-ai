import type { VideoTheme } from "@cg/shared";

/**
 * Font handling.
 *
 * A theme may carry an absolute woff2 URL. We load it with FontFace and block
 * the render with delayRender until it is ready — otherwise Chromium can
 * screenshot a frame with the fallback font, producing a visible flicker on the
 * first scene of an export.
 */
export function fontStack(family: string): string {
  return [
    `"${family}"`,
    "-apple-system",
    "BlinkMacSystemFont",
    '"Segoe UI"',
    "Roboto",
    '"Helvetica Neue"',
    "Arial",
    "sans-serif",
  ].join(", ");
}

export function captionFontSize(theme: VideoTheme, frameHeight: number): number {
  return Math.round(frameHeight * theme.captionScale);
}
