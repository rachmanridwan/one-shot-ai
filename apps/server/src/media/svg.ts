import type { AspectRatio } from "@cg/shared";

/**
 * Deterministic scene artwork as SVG.
 *
 * A mock image provider that emits real, rasterisable artwork with no binary
 * dependency and no network call: Chromium (the Remotion renderer) and every
 * browser draw SVG natively. Swapping in a real image model means implementing
 * the same interface and returning PNG bytes instead.
 */

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const PALETTES = [
  ["#0b0b0f", "#1b1030", "#ff5a1f", "#ffb37a"],
  ["#07110f", "#0d2b26", "#2ee6a8", "#a7ffe4"],
  ["#0c0a12", "#241226", "#f25f8b", "#ffc2d6"],
  ["#0a0d14", "#101b33", "#5b8cff", "#b9ccff"],
  ["#120d07", "#2b1a09", "#f2b23c", "#ffe3a3"],
];

export interface SvgArtwork {
  svg: string;
  width: number;
  height: number;
}

export function dimensionsForRatio(ratio: AspectRatio): { width: number; height: number } {
  switch (ratio) {
    case "9:16":
      return { width: 1080, height: 1920 };
    case "16:9":
      return { width: 1920, height: 1080 };
    case "1:1":
      return { width: 1080, height: 1080 };
  }
}

/** Escapes text so a prompt can never break out of the SVG document. */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function renderSceneArtwork(input: {
  prompt: string;
  ratio: AspectRatio;
  index: number;
  variant: number;
}): SvgArtwork {
  const { width, height } = dimensionsForRatio(input.ratio);
  const seed = hash(`${input.prompt}#${input.index}#${input.variant}`);
  const palette = PALETTES[seed % PALETTES.length] ?? PALETTES[0]!;
  const [background, mid, accent, tint] = palette as [string, string, string, string];

  // Geometry derived from the seed so regenerating gives visibly different art.
  const circles = Array.from({ length: 5 }, (_, i) => {
    const r = ((seed >> (i * 3)) % 100) / 100;
    const cx = width * (0.15 + r * 0.7);
    const cy = height * (0.12 + (((seed >> (i * 4)) % 100) / 100) * 0.6);
    const radius = width * (0.12 + r * 0.35);
    const opacity = 0.1 + r * 0.18;
    return `<circle cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" r="${radius.toFixed(0)}" fill="${i % 2 === 0 ? accent : tint}" opacity="${opacity.toFixed(2)}" />`;
  }).join("");

  const bars = Array.from({ length: 14 }, (_, i) => {
    const barWidth = width / 14;
    const h = height * (0.02 + (((seed >> i) % 40) / 40) * 0.05);
    return `<rect x="${(i * barWidth).toFixed(0)}" y="${(height - h).toFixed(0)}" width="${(barWidth * 0.62).toFixed(0)}" height="${h.toFixed(0)}" fill="${tint}" opacity="0.22" rx="${(barWidth * 0.12).toFixed(0)}" />`;
  }).join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${mid}" />
      <stop offset="55%" stop-color="${background}" />
      <stop offset="100%" stop-color="#000000" />
    </linearGradient>
    <radialGradient id="glow" cx="30%" cy="18%" r="70%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.55" />
      <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
    </radialGradient>
  </defs>

  <rect width="${width}" height="${height}" fill="url(#bg)" />
  <rect width="${width}" height="${height}" fill="url(#glow)" />
  ${circles}
  <g opacity="0.9">${bars}</g>
</svg>`;

  return { svg, width, height };
}
