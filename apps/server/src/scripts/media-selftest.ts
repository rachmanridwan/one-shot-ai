import { versionsToPrune } from "../data/assets";
import { seedFor } from "../providers/fal";
import { extensionForMime, contentTypeFor } from "../storage/types";
import { parseByteRange } from "../storage/range";

/**
 * Self-test for the media plumbing that real providers will stress: file types,
 * version cleanup, byte ranges and image seeds. Pure functions only — no
 * database, network or keys.
 *
 *   pnpm --filter @cg/server media:selftest
 */

let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    console.log(`  ok    ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

// --- File extensions follow the real content type -------------------------

check("mp3 audio is saved as .mp3", extensionForMime("audio/mpeg", "wav") === "mp3");
check("wav audio is saved as .wav", extensionForMime("audio/wav", "mp3") === "wav");
check("png image is saved as .png", extensionForMime("image/png", "svg") === "png");
check("jpeg image is saved as .jpg", extensionForMime("image/jpeg", "png") === "jpg");
check("svg image is saved as .svg", extensionForMime("image/svg+xml", "png") === "svg");
check(
  "a content type with parameters still maps",
  extensionForMime("audio/mpeg; charset=binary", "wav") === "mp3",
);
check("an unknown type uses the fallback", extensionForMime("application/x-weird", "bin") === "bin");

for (const mime of ["audio/mpeg", "audio/wav", "image/png", "image/jpeg", "image/webp", "image/svg+xml", "video/mp4"]) {
  const ext = extensionForMime(mime, "bin");
  check(
    `${mime} round-trips through its extension`,
    contentTypeFor(`x.${ext}`) === mime,
    `.${ext} serves as ${contentTypeFor(`x.${ext}`)}`,
  );
}

// --- Version cleanup never deletes the one in use -------------------------

const versions = (selectedAt: number | null) =>
  Array.from({ length: 8 }, (_, i) => ({ id: `v${8 - i}`, isSelected: 8 - i === selectedAt }));

check(
  "cleanup keeps the 5 newest",
  versionsToPrune(versions(8), 5).map((row) => row.id).join(",") === "v3,v2,v1",
);
check(
  "cleanup spares an old selected version",
  !versionsToPrune(versions(2), 5).some((row) => row.id === "v2") &&
    versionsToPrune(versions(2), 5).map((row) => row.id).join(",") === "v3,v1",
  versionsToPrune(versions(2), 5).map((row) => row.id).join(","),
);
check("cleanup does nothing under the limit", versionsToPrune(versions(null).slice(0, 4), 5).length === 0);

// --- Byte ranges ----------------------------------------------------------

const size = 1000;
const range = (header: string) => parseByteRange(header, size);

check("explicit range", JSON.stringify(range("bytes=0-99")) === '{"kind":"range","start":0,"end":99}');
check("open-ended range", JSON.stringify(range("bytes=900-")) === '{"kind":"range","start":900,"end":999}');
check(
  "suffix range returns the LAST bytes",
  JSON.stringify(range("bytes=-100")) === '{"kind":"range","start":900,"end":999}',
  JSON.stringify(range("bytes=-100")),
);
check(
  "suffix larger than the file returns the whole file",
  JSON.stringify(range("bytes=-5000")) === '{"kind":"range","start":0,"end":999}',
);
check("end past the file is clamped", JSON.stringify(range("bytes=990-5000")) === '{"kind":"range","start":990,"end":999}');
check("start past the end is unsatisfiable", range("bytes=1000-").kind === "unsatisfiable");
check("reversed range is unsatisfiable", range("bytes=50-10").kind === "unsatisfiable");
check("empty range is unsatisfiable", range("bytes=-").kind === "unsatisfiable");
check("zero-length suffix is unsatisfiable", range("bytes=-0").kind === "unsatisfiable");
check("garbage is unsatisfiable", range("bytes=abc").kind === "unsatisfiable");
check("an empty file has no satisfiable range", parseByteRange("bytes=0-10", 0).kind === "unsatisfiable");

// --- Image seeds ----------------------------------------------------------

const base = { prompt: "a quiet street at dawn", ratio: "9:16" as const, index: 3, variant: 0 };
check(
  "same job reproduces the same seed (a retry gives the same picture)",
  seedFor({ ...base, seedSalt: "job-1" }) === seedFor({ ...base, seedSalt: "job-1" }),
);
check(
  "a different job gives a different seed (regenerate gives new art)",
  seedFor({ ...base, seedSalt: "job-1" }) !== seedFor({ ...base, seedSalt: "job-2" }),
);
check(
  "candidates within one job differ",
  seedFor({ ...base, variant: 0, seedSalt: "job-1" }) !== seedFor({ ...base, variant: 1, seedSalt: "job-1" }),
);

console.log(failures === 0 ? "media: all checks passed" : `media: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
