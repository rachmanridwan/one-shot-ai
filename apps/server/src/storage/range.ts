/**
 * HTTP `Range: bytes=…` parsing (RFC 7233), single range only.
 *
 * Kept separate from the route so the edge cases can be tested without a server.
 * Browsers use ranges for video seeking, and Safari in particular opens with
 * `bytes=0-1` and sometimes asks for the end of the file with a suffix range.
 */

export type ByteRangeResult =
  | { kind: "range"; start: number; end: number }
  /** Syntax we do not accept, or a range that cannot be satisfied: answer 416. */
  | { kind: "unsatisfiable" };

/**
 * `size` is the total file size in bytes. Returns an inclusive [start, end].
 *
 *   bytes=0-99     first 100 bytes
 *   bytes=500-     from byte 500 to the end
 *   bytes=-200     the LAST 200 bytes (a suffix range, not "0 to 200")
 */
export function parseByteRange(header: string, size: number): ByteRangeResult {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return { kind: "unsatisfiable" };

  const [, rawStart = "", rawEnd = ""] = match;
  if (rawStart === "" && rawEnd === "") return { kind: "unsatisfiable" };
  if (size <= 0) return { kind: "unsatisfiable" };

  // Suffix range: the final N bytes.
  if (rawStart === "") {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: "unsatisfiable" };
    return { kind: "range", start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start >= size) return { kind: "unsatisfiable" };

  if (rawEnd === "") return { kind: "range", start, end: size - 1 };

  const end = Math.min(Number(rawEnd), size - 1);
  if (!Number.isSafeInteger(end) || start > end) return { kind: "unsatisfiable" };
  return { kind: "range", start, end };
}
