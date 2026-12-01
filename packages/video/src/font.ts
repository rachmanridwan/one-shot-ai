import { useEffect, useMemo, useState } from "react";
import { continueRender, delayRender } from "remotion";

/**
 * Loads a theme font into the document and holds the render until it resolves.
 * No-op when the theme has no fontUrl (the default until presets land in 7).
 */
export function useThemeFont(family: string, url: string | null): void {
  const [handle] = useState(() =>
    url ? delayRender(`font:${family}`) : null,
  );

  useEffect(() => {
    if (!url || handle === null) return;
    let cancelled = false;

    const face = new FontFace(family, `url(${url})`);
    face
      .load()
      .then((loaded) => {
        if (!cancelled) document.fonts.add(loaded);
      })
      .catch(() => {
        // A missing font must never fail a render; fall back to the stack.
      })
      .finally(() => {
        if (!cancelled) continueRender(handle);
      });

    return () => {
      cancelled = true;
    };
  }, [family, url, handle]);
}

/** Groups words into caption lines that never reflow mid-line. */
export function buildCaptionLines(
  words: ReadonlyArray<{ word: string; startMs: number; endMs: number }>,
  maxWords = 6,
): ReadonlyArray<ReadonlyArray<{ word: string; startMs: number; endMs: number }>> {
  return useMemo(() => {
    const lines: Array<Array<{ word: string; startMs: number; endMs: number }>> =
      [];
    let current: Array<{ word: string; startMs: number; endMs: number }> = [];

    for (const word of words) {
      current.push(word);
      const endsSentence = /[.!?…]["')\]]?$/.test(word.word);
      if (current.length >= maxWords || endsSentence) {
        lines.push(current);
        current = [];
      }
    }
    if (current.length > 0) lines.push(current);
    return lines;
  }, [words, maxWords]);
}
