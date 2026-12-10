import {
  AVAILABLE_PIPELINES,
  CAPTION_STYLES,
  MAX_WORKFLOW_CHARS,
  NO_STYLES,
  STYLE_KINDS,
  STYLE_PAYLOAD_SCHEMAS,
  assignBeats,
  budgetSettingsSchema,
  correctedPrice,
  excerptOf,
  projectListDetails,
  findBalanceShortfalls,
  spendWarnings,
  computeProjectProgress,
  criteriaFor,
  criterionLabel,
  describeBeats,
  matchBeat,
  normaliseContentInputs,
  createWorkflowInputSchema,
  parseWorkflowDocument,
  workflowPreamble,
  workflowStats,
  estSecondsForNarration,
  imageSettingsSchema,
  llmSettingsSchema,
  scriptLengthWithinSlack,
  summariseEstimate,
  voiceSettingsSchema,
} from "@cg/shared";
import { eq } from "drizzle-orm";
import { mergeSettings, readSetting, voiceUsdPerCharacter, writeSetting } from "../config";
import { db } from "../db/client";
import { settings as settingsTable } from "../db/schema";
import { buildCall } from "../prompts";
import type { PipelineContext } from "../providers/types";
import { isChatModel } from "../providers/openai";
import { toVoiceModelOption, toVoiceOption } from "../providers/elevenlabs";
import { FalImageProvider } from "../providers/fal";
import { versionsToPrune } from "../data/assets";
import { LEGACY_PRESETS, STYLE_SEEDS } from "../data/seed/style-options";
import { seedFor } from "../providers/fal";
import { extensionForMime, contentTypeFor } from "../storage/types";
import { parseByteRange } from "../storage/range";
import { parseLoudnormJson } from "../media/loudness";
import { DUCK_LEVEL, duckFactor, speechRanges } from "../../../../packages/video/src/ducking";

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

// --- Script length is measured, not trusted ------------------------------

check("timing comes from the real word count", estSecondsForNarration("satu dua tiga empat lima enam") === 3.1, String(estSecondsForNarration("satu dua tiga empat lima enam")));
check("empty narration is 0 seconds", estSecondsForNarration("   ") === 0);
check("a 15s script of 42 words is rejected (budget 27-32)", !scriptLengthWithinSlack(42, "15s"));
check("a 15s script of 34 words is accepted (within 10% slack)", scriptLengthWithinSlack(34, "15s"));
check("a 15s script of 20 words is rejected", !scriptLengthWithinSlack(20, "15s"));
check("a 60s script of 118 words is accepted", scriptLengthWithinSlack(118, "60s"));

// --- Project progress (the stepper) -----------------------------------------

type P = Parameters<typeof computeProjectProgress>[0];
const NOW = "2026-12-03T10:00:00.000Z";
const BEFORE = "2026-12-03T09:00:00.000Z";
const AFTER = "2026-12-03T11:00:00.000Z";
const scene = (n: number, extra: Record<string, unknown> = {}) => ({ id: `s${n}`, actualSeconds: null, staleFlags: [], updatedAt: BEFORE, ...extra });
const fresh = (): P =>
  ({
    project: { staleFlags: [] },
    styles: NO_STYLES,
    angles: [],
    hooks: [],
    scenes: [],
    review: null,
    packaging: null,
    assets: [],
    lastRenderAt: null,
  }) as unknown as P;
const state = (p: ReturnType<typeof computeProjectProgress>, step: number) => p.steps.find((s) => s.step === step)?.state;

const p0 = computeProjectProgress(fresh());
check("a new project: topic, default style and the optional edit are done, Angle is next", p0.completed === 3 && p0.next === 2 && state(p0, 1) === "done" && state(p0, 7) === "done" && state(p0, 2) === "todo");

const p1 = computeProjectProgress({ ...fresh(), angles: [{ isSelected: false }, { isSelected: false }] } as unknown as P);
check("angles shown but none chosen: partly done, still next", state(p1, 2) === "partial" && p1.next === 2 && p1.steps[1]?.detail === "choose one");

const text: P = {
  ...fresh(),
  angles: [{ isSelected: true }],
  hooks: [{ isSelected: true }],
  scenes: [scene(1), scene(2), scene(3)],
  review: { overall: 6.4 },
  packaging: { titleOptions: [] },
} as unknown as P;
const p2 = computeProjectProgress(text);
check("steps 1-7 done after the text steps (style is the default, the edit is optional); next is Voice", p2.completed === 8 && p2.next === 8 && state(p2, 4) === "done" && p2.steps[4]?.detail === "6.4/10");
check("an unchanged style says 'default'", p2.steps[6]?.state === "done" && p2.steps[6]?.detail === "default");
const p2b = computeProjectProgress({ ...text, styles: { ...NO_STYLES, visualStyle: { id: "v1", name: "Warm editorial", payload: {} } } } as unknown as P);
check("a style you picked shows its name", p2b.steps[6]?.state === "done" && p2b.steps[6]?.detail === "Warm editorial");

const p3 = computeProjectProgress({ ...text, project: { staleFlags: ["review"] } } as unknown as P);
check("a changed script makes the review 'redo' and it becomes next", state(p3, 5) === "stale" && p3.next === 5 && p3.steps[4]?.detail === "redo");

const voiced = (count: number): P =>
  ({ ...text, scenes: [1, 2, 3, 4].map((n) => scene(n, n <= count ? { actualSeconds: 4.2 } : {})) }) as unknown as P;
const p4 = computeProjectProgress(voiced(2));
check("2 of 4 scenes voiced: partly done with a count", state(p4, 8) === "partial" && p4.steps[7]?.detail === "2/4");
check("all scenes voiced: done", state(computeProjectProgress(voiced(4)), 8) === "done");
check("no scenes voiced: not started", state(computeProjectProgress(voiced(0)), 8) === "todo");

const img = (sceneId: string, selected = true) => ({ kind: "image", isSelected: selected, sceneId, createdAt: BEFORE });
const p5 = computeProjectProgress({ ...voiced(4), assets: [img("s1"), img("s2"), img("s3", false)] } as unknown as P);
check("only chosen pictures count toward Visuals", state(p5, 9) === "partial" && p5.steps[8]?.detail === "2/4");

const voiceAsset = (sceneId: string, provider: string) => ({ kind: "voice", isSelected: true, sceneId, provider, createdAt: BEFORE });
const beeps = computeProjectProgress({ ...voiced(4), assets: [1, 2, 3, 4].map((n) => voiceAsset(`s${n}`, "mock")) } as unknown as P);
check("voice made only by the placeholder is not 'done': it says placeholder", state(beeps, 8) === "partial" && beeps.steps[7]?.detail === "placeholder");
const mixed = computeProjectProgress({ ...voiced(4), assets: [voiceAsset("s1", "elevenlabs"), voiceAsset("s2", "elevenlabs"), voiceAsset("s3", "mock"), voiceAsset("s4", "mock")] } as unknown as P);
check("2 of 4 scenes with a real voice counts as 2/4", state(mixed, 8) === "partial" && mixed.steps[7]?.detail === "2/4");
const realVoice = computeProjectProgress({ ...voiced(4), assets: [1, 2, 3, 4].map((n) => voiceAsset(`s${n}`, "elevenlabs")) } as unknown as P);
check("every scene with a real voice is done", state(realVoice, 8) === "done");
const art = (sceneId: string, provider: string) => ({ kind: "image", isSelected: true, sceneId, provider, createdAt: BEFORE });
const flat = computeProjectProgress({ ...voiced(4), assets: [1, 2, 3, 4].map((n) => art(`s${n}`, "mock")) } as unknown as P);
check("placeholder pictures are not 'done'", state(flat, 9) === "partial" && flat.steps[8]?.detail === "placeholder");
const realArt = computeProjectProgress({ ...voiced(4), assets: [1, 2, 3, 4].map((n) => art(`s${n}`, "fal")) } as unknown as P);
check("real pictures on every scene are done", state(realArt, 9) === "done");

const all: P = {
  ...voiced(4),
  project: { staleFlags: [] },
  assets: [img("s1"), img("s2"), img("s3"), img("s4"), { kind: "music", isSelected: true, sceneId: null, createdAt: BEFORE }],
  lastRenderAt: NOW,
} as unknown as P;
const p6 = computeProjectProgress(all);
check("everything finished and exported: 12 of 12", p6.completed === 12 && p6.next === 12);
const p7 = computeProjectProgress({ ...all, assets: [...all.assets, { kind: "voice", isSelected: true, sceneId: "s1", createdAt: AFTER }] } as unknown as P);
check("media changed after the export: Export is out of date", state(p7, 12) === "stale" && p7.next === 12 && p7.completed === 11);

// --- Style choices ---------------------------------------------------------

const noHook = { ...NO_STYLES, contentType: { id: "c1", name: "Sleep", payload: { skipHook: true, beats: [], inputs: [], reviewCriteria: [] } } };
const skipped = computeProjectProgress({ ...fresh(), styles: noHook } as unknown as P);
check("a content type with no hook step counts step 3 as done and says skipped", state(skipped, 3) === "done" && skipped.steps[2]?.detail === "skipped");
check("... so the next step is the angle, not a hook nobody needs", skipped.next === 2);
check("without that, step 3 is still a real step", state(computeProjectProgress(fresh()), 3) === "todo");

const beats3 = [{ name: "Setup", share: 20 }, { name: "Escalation", share: 50 }, { name: "Twist", share: 30 }];
check("ten scenes are placed in beats by their share: 2, 5 and 3", JSON.stringify(assignBeats(10, beats3).reduce<Record<string, number>>((acc, n) => ({ ...acc, [n]: (acc[n] ?? 0) + 1 }), {})) === JSON.stringify({ Setup: 2, Escalation: 5, Twist: 3 }));
check("beats keep their order across the scenes", assignBeats(10, beats3).join(",") === "Setup,Setup,Escalation,Escalation,Escalation,Escalation,Escalation,Twist,Twist,Twist");
check("a single scene lands in the beat at its midpoint", assignBeats(1, beats3)[0] === "Escalation");
check("no scenes, or no beats, gives no labels", assignBeats(0, beats3).length === 0 && assignBeats(5, []).length === 0);
check("a writer's label is matched to a real beat, ignoring case", matchBeat("  twist ", beats3) === "Twist");
check("a label that is not a beat is not accepted", matchBeat("Finale", beats3) === null && matchBeat(null, beats3) === null);
check("the beats are described in order with their share", describeBeats([{ name: "Setup", share: 20, guidance: "who and where" }]) === "1. Setup (about 20% of the time): who and where");

check("with no content type a review scores the five standard criteria", criteriaFor(null, { usesChapters: false }).join() === "hook,pacing,clarity,cta,loopability");
check("a long video is not scored on loopability", !criteriaFor(null, { usesChapters: true }).includes("loopability"));
check("a content type chooses its own criteria", criteriaFor({ reviewCriteria: ["pacing", "calm"] }, { usesChapters: false }).join() === "pacing,calm");
check("criterion labels read well", criterionLabel("pacing") === "Pacing" && criterionLabel("cta") === "CTA" && criterionLabel("atmosphere") === "Atmosphere");

const defs = [
  { key: "audience", label: "Who it is for", kind: "text" as const, required: true },
  { key: "itemCount", label: "How many items", kind: "number" as const, required: false },
];
const okInputs = normaliseContentInputs(defs, { audience: "  students ", itemCount: "7", stray: "x" });
check("extra details are trimmed and unknown keys dropped", JSON.stringify(okInputs.values) === JSON.stringify({ audience: "students", itemCount: "7" }));
check("a required detail left empty is reported by its label", normaliseContentInputs(defs, {}).missing.join() === "Who it is for");
check("a number detail that is not a number is reported", normaliseContentInputs(defs, { audience: "a", itemCount: "many" }).invalid.join() === "How many items");
check("an optional detail left empty is fine", normaliseContentInputs(defs, { audience: "a" }).missing.length === 0);

check("there are six caption styles including off", CAPTION_STYLES.length === 6 && CAPTION_STYLES.includes("off"));
check("every starter style is valid for its kind", STYLE_SEEDS.every((seed) => STYLE_PAYLOAD_SCHEMAS[seed.kind].safeParse(seed.payload).success), STYLE_SEEDS.filter((seed) => !STYLE_PAYLOAD_SCHEMAS[seed.kind].safeParse(seed.payload).success).map((seed) => seed.name).join(", "));
check("every kind has starter choices", STYLE_KINDS.every((kind) => STYLE_SEEDS.some((seed) => seed.kind === kind)));
check("starter names are unique within their kind", STYLE_KINDS.every((kind) => { const names = STYLE_SEEDS.filter((s) => s.kind === kind).map((s) => s.name); return new Set(names).size === names.length; }));
check("every old preset maps to starter choices that exist", Object.values(LEGACY_PRESETS).every((m) => ["visual_style:" + m.visualStyle, "tone:" + m.tone, "caption_style:" + m.captionStyle, "music_mood:" + m.musicMood].every((key) => STYLE_SEEDS.some((s) => s.kind + ":" + s.name === key))));
check("a content type needs at least one beat", !STYLE_PAYLOAD_SCHEMAS.content_type.safeParse({ beats: [] }).success);
check("two beats cannot share a name", !STYLE_PAYLOAD_SCHEMAS.content_type.safeParse({ beats: [{ name: "A", share: 50 }, { name: "a", share: 50 }] }).success);
check("two extra details cannot share a key", !STYLE_PAYLOAD_SCHEMAS.content_type.safeParse({ beats: [{ name: "A", share: 100 }], inputs: [{ key: "x", label: "X" }, { key: "x", label: "Y" }] }).success);
check("a visual style needs real hex colours", !STYLE_PAYLOAD_SCHEMAS.visual_style.safeParse({ imageStyle: "x", theme: { background: "black", foreground: "#ffffff", accent: "#ff0000" } }).success);
check("a caption style must be one the renderer knows", !STYLE_PAYLOAD_SCHEMAS.caption_style.safeParse({ style: "sparkle" }).success);

// --- Workflows ---------------------------------------------------------------

const withFront = parseWorkflowDocument("---\nname: My method\ndescription: \"Short and tidy\"\n---\n\nStep one.\nStep two.\n", "ignored.md");
check("front matter gives the name and description and is removed from the text", withFront.name === "My method" && withFront.description === "Short and tidy" && withFront.instructions === "Step one.\nStep two.");
const plainHeader = parseWorkflowDocument("name: Plain header\ndescription: Two lines\n\nBody text here.");
check("leading name and description lines work without dashes", plainHeader.name === "Plain header" && plainHeader.description === "Two lines" && plainHeader.instructions === "Body text here.");
const noHeader = parseWorkflowDocument("Always start with the ending.\nname: this is just a sentence later", "My-Great_method.txt");
check("text with no header is left whole and takes its name from the file", noHeader.instructions.startsWith("Always start with") && noHeader.instructions.includes("name: this is just") && noHeader.name === "My Great method");
check("no header and no file name is called Untitled workflow", parseWorkflowDocument("Just text").name === "Untitled workflow");
check("a byte order mark and Windows line endings are handled", parseWorkflowDocument("﻿name: Win\r\n\r\nA\r\nB").instructions === "A\nB");
check("an unclosed front matter fence is not treated as a header", parseWorkflowDocument("---\nname: Oops\nstill going").instructions.startsWith("---"));
check("size is counted in characters and about a quarter as many tokens", workflowStats("x".repeat(401)).chars === 401 && workflowStats("x".repeat(401)).approxTokens === 101);
check("an empty method is refused", !createWorkflowInputSchema.safeParse({ name: "A", instructions: "   " }).success);
check("a method over the size cap is refused", !createWorkflowInputSchema.safeParse({ name: "A", instructions: "x".repeat(MAX_WORKFLOW_CHARS + 1) }).success);
check("a workflow defaults to the narrated pipeline with nothing locked", (() => { const w = createWorkflowInputSchema.parse({ name: "A", instructions: "B" }); return w.pipeline === "narrated" && w.locks.captionStyle === null && !w.inputs.dialogue; })());
check("both the narrated and the clips pipeline can run", AVAILABLE_PIPELINES.join() === "narrated,clips");

const fakeContext = (workflow: PipelineContext["workflow"]) => ({
  project: { topic: "Tea", notes: "", durationFormat: "60s", platform: "tiktok", aspectRatio: "9:16", goal: "educate", language: "en", contentInputs: {} },
  styles: NO_STYLES,
  workflow,
  angle: null,
  hook: null,
  scenes: [],
}) as unknown as PipelineContext;
const wf = { id: "w1", name: "Test method", instructions: "Open on the ending. Never use the word amazing." };
const plain = buildCall("angles", fakeContext(null));
const guided = buildCall("angles", fakeContext(wf));
check("without a workflow the writer is told nothing extra", !plain.system.includes("<workflow>"));
check("with a workflow its text is in the writer instructions", guided.system.includes("Open on the ending. Never use the word amazing.") && guided.system.includes('"Test method"'));
check("the workflow comes first and the output rules stay last", guided.system.startsWith("The person who asked") && guided.system.endsWith(plain.system));
check("every writing task gets the workflow", (["angles", "hooks", "script", "review", "packaging"] as const).every((task) => buildCall(task, fakeContext(wf)).system.includes("<workflow>")));
check("the user message and schema are unchanged by a workflow", guided.prompt === plain.prompt && JSON.stringify(guided.jsonSchema) === JSON.stringify(plain.jsonSchema));
check("a longer method makes the call longer, so the price estimate rises", guided.system.length > plain.system.length + wf.instructions.length);
check("the preamble names the workflow and wraps the text", workflowPreamble(wf).includes("<workflow>\n" + wf.instructions + "\n</workflow>"));

// --- Balance warnings and price correction ---------------------------------------

const quotaOk = (left: number) => ({ status: "ok" as const, data: { usedCharacters: 0, limitCharacters: left, remainingCharacters: left, tier: "starter", resetsAt: null } });
const falOk = (balanceUsd: number) => ({ status: "ok" as const, data: { balanceUsd, currency: "USD" } });
const notSetUp = { status: "not_configured" as const };

const shortVoice = findBalanceShortfalls({ type: "tts", voiceCredits: 900.2, quoteUsd: 0.2, elevenlabs: quotaOk(500), fal: null });
check("voice that needs more characters than are left is flagged with both numbers", shortVoice.length === 1 && shortVoice[0]?.code === "elevenlabs_characters" && shortVoice[0].needed === 901 && shortVoice[0].available === 500 && shortVoice[0].message.includes("500") && shortVoice[0].message.includes("901"));
check("voice that fits is not flagged", findBalanceShortfalls({ type: "tts", voiceCredits: 400, quoteUsd: 0.2, elevenlabs: quotaOk(500), fal: null }).length === 0);
check("an unconfigured or unreadable provider gives no warning", findBalanceShortfalls({ type: "tts", voiceCredits: 9999, quoteUsd: 0.2, elevenlabs: notSetUp, fal: null }).length === 0 && findBalanceShortfalls({ type: "tts", voiceCredits: 9999, quoteUsd: 0.2, elevenlabs: { status: "error", message: "x" }, fal: null }).length === 0);
check("free work (price 0) is never flagged", findBalanceShortfalls({ type: "tts", voiceCredits: 9999, quoteUsd: 0, elevenlabs: quotaOk(1), fal: null }).length === 0);
const shortPics = findBalanceShortfalls({ type: "image", voiceCredits: 0, quoteUsd: 0.45, elevenlabs: null, fal: falOk(0.3) });
check("pictures dearer than the fal balance are flagged", shortPics.length === 1 && shortPics[0]?.code === "fal_balance" && shortPics[0].message.includes("$0.30") && shortPics[0].message.includes("$0.45"));
check("pictures within the fal balance are not flagged", findBalanceShortfalls({ type: "image", voiceCredits: 0, quoteUsd: 0.45, elevenlabs: null, fal: falOk(5) }).length === 0);
check("other job types are never checked", findBalanceShortfalls({ type: "music", voiceCredits: 0, quoteUsd: 5, elevenlabs: quotaOk(0), fal: falOk(0) }).length === 0);

check("the Spend page warns when voice cannot cover a typical video", spendWarnings({ elevenlabs: quotaOk(1000), fal: null, averageVideoCredits: 2500, averageVideoCostUsd: null }).length === 1);
check("... and when fal cannot cover one", spendWarnings({ elevenlabs: null, fal: falOk(0.2), averageVideoCredits: null, averageVideoCostUsd: 0.4 }).length === 1);
check("... but not with plenty left, or with no history to call typical", spendWarnings({ elevenlabs: quotaOk(9000), fal: falOk(5), averageVideoCredits: 2500, averageVideoCostUsd: 0.4 }).length === 0 && spendWarnings({ elevenlabs: quotaOk(1), fal: falOk(0), averageVideoCredits: null, averageVideoCostUsd: null }).length === 0);

const prices = {
  llm: { provider: "openai" as const, model: "gpt-x", inputUsdPer1M: 1, outputUsdPer1M: 4, maxOutputTokens: 1000, reasoningEffort: "" as const },
  voice: { provider: "elevenlabs" as const, modelId: "eleven_flash_v2_5", usdPer1kCredits: 0.2, creditFactor: 0.5 },
  images: { provider: "fal" as const, tier: "draft" as const, draftModel: "fal-ai/flux/schnell", finalModel: "fal-ai/flux/dev", draftUsdPerMegapixel: 0.003, finalUsdPerMegapixel: 0.025 },
};
const llmFix = correctedPrice({ capability: "llm", model: "gpt-x" }, 1.5, prices as never);
check("a writing price correction scales the input and output prices", llmFix.ok && llmFix.section === "llm" && (llmFix.settings as { inputUsdPer1M: number }).inputUsdPer1M === 1.5 && (llmFix.settings as { outputUsdPer1M: number }).outputUsdPer1M === 6);
const voiceFix = correctedPrice({ capability: "tts", model: "eleven_flash_v2_5" }, 0.5, prices as never);
check("a voice correction scales the value of 1,000 credits", voiceFix.ok && voiceFix.section === "voice" && (voiceFix.settings as { usdPer1kCredits: number }).usdPer1kCredits === 0.1);
const draftFix = correctedPrice({ capability: "image", model: "fal-ai/flux/schnell" }, 2, prices as never);
const finalFix = correctedPrice({ capability: "image", model: "fal-ai/flux/dev" }, 2, prices as never);
check("a picture correction changes only the tier whose model it is", draftFix.ok && (draftFix.settings as { draftUsdPerMegapixel: number; finalUsdPerMegapixel: number }).draftUsdPerMegapixel === 0.006 && (draftFix.settings as { finalUsdPerMegapixel: number }).finalUsdPerMegapixel === 0.025 && finalFix.ok && (finalFix.settings as { finalUsdPerMegapixel: number }).finalUsdPerMegapixel === 0.05);
check("a row for a model that is no longer set cannot be applied", !correctedPrice({ capability: "llm", model: "old-model" }, 1.2, prices as never).ok && !correctedPrice({ capability: "image", model: "fal-ai/other" }, 1.2, prices as never).ok);
check("a nonsense factor or unknown purchase is refused", !correctedPrice({ capability: "llm", model: "gpt-x" }, 0, prices as never).ok && !correctedPrice({ capability: "llm", model: "gpt-x" }, Number.NaN, prices as never).ok && !correctedPrice({ capability: "music", model: "m" }, 1.2, prices as never).ok);
check("a correction past the allowed maximum is refused, not saved wrong", !correctedPrice({ capability: "tts", model: "eleven_flash_v2_5" }, 1000, prices as never).ok);
check("a corrected price is rounded to six significant digits", (correctedPrice({ capability: "tts", model: "eleven_flash_v2_5" }, 1 / 3, prices as never) as { settings: { usdPer1kCredits: number } }).settings.usdPer1kCredits === 0.0666667);

// --- Projects list: what tells projects apart -------------------------------------

const listAsset = (over: Record<string, unknown>) => ({ id: "a", projectId: "p", sceneId: null, kind: "image", storageKey: "k", source: "ai", version: 1, isSelected: true, meta: {}, durationMs: null, width: null, height: null, provider: null, model: null, url: "https://x/a.png", createdAt: "2026-12-01T00:00:00.000Z", ...over });
const listScene = (id: string, order: number, narration: string) => ({ id, order, narration });
const listProgress = { steps: [{ step: 1, id: "topic", state: "done", detail: null }, { step: 2, id: "angle", state: "todo", detail: null }], completed: 1, next: 2 };
const listFor = (pipeline: string, over: Record<string, unknown>) => projectListDetails({ project: { pipeline, dialogue: "" }, scenes: [], assets: [], angles: [], ...over } as never, listProgress as never);

check("an excerpt is whitespace-tidied and cut with an ellipsis", excerptOf("  one   two \n three ") === "one two three" && excerptOf("x".repeat(300)).length === 140 && excerptOf("x".repeat(300)).endsWith("…"));
const opening = listFor("narrated", {
  scenes: [listScene("s2", 1, "Second line."), listScene("s1", 0, "Opening line.")],
  assets: [listAsset({ id: "i2", sceneId: "s2", url: "https://x/second.png" }), listAsset({ id: "i1", sceneId: "s1", url: "https://x/first.png" })],
});
check("a narrated project shows the opening scene's picture and its opening line", opening.thumbnailUrl === "https://x/first.png" && opening.excerpt === "Opening line.");
check("without the opening scene's picture, any chosen picture will do", listFor("narrated", { scenes: [listScene("s1", 0, "a")], assets: [listAsset({ sceneId: "s9", url: "https://x/other.png" })] }).thumbnailUrl === "https://x/other.png");
check("a picture that was not chosen is never the thumbnail", listFor("narrated", { scenes: [listScene("s1", 0, "a")], assets: [listAsset({ sceneId: "s1", isSelected: false })] }).thumbnailUrl === null);
check("a project with nothing yet has no picture and no opening line", (() => { const d = listFor("narrated", {}); return d.thumbnailUrl === null && d.excerpt === "" && d.sceneCount === 0; })());
check("before a script, the chosen angle stands in for the opening line", listFor("narrated", { angles: [{ text: "Why coffee waits", isSelected: true }] }).excerpt === "Why coffee waits");
const clipsList = listFor("clips", {
  project: { pipeline: "clips", dialogue: "Waktu nggak ada. Ya udah." },
  assets: [listAsset({ id: "r2", kind: "reference", url: "https://x/prop.png", createdAt: "2026-12-02T00:00:00.000Z" }), listAsset({ id: "r1", kind: "reference", url: "https://x/character.png", createdAt: "2026-12-01T00:00:00.000Z" })],
});
check("a clips project shows its main character and its words", clipsList.thumbnailUrl === "https://x/character.png" && clipsList.excerpt === "Waktu nggak ada. Ya udah.");
check("the step states follow the project's own steps", clipsList.stepStates.join() === "done,todo");

// --- Settings layer ------------------------------------------------------

const llmDefaults = {
  provider: "mock" as const,
  model: "env-model",
  inputUsdPer1M: 0.1,
  outputUsdPer1M: 0.5,
  maxOutputTokens: 4000,
  reasoningEffort: "none" as const,
  temperature: null,
};
const none = mergeSettings(llmSettingsSchema, llmDefaults, null);
check("nothing saved: .env values are used", none.saved === false && none.settings.model === "env-model");
const partial = mergeSettings(llmSettingsSchema, llmDefaults, { model: "saved-model", temperature: 0.7 });
check(
  "a saved field overrides .env, the rest still comes from .env",
  partial.saved && partial.settings.model === "saved-model" && partial.settings.temperature === 0.7 && partial.settings.inputUsdPer1M === 0.1,
);
check(
  "a saved blob that fails validation is ignored whole",
  !mergeSettings(llmSettingsSchema, llmDefaults, { model: "x", inputUsdPer1M: -5 }).saved,
);
check("an empty saved object counts as nothing saved", !mergeSettings(llmSettingsSchema, llmDefaults, {}).saved);
check(
  "a saved provider choice overrides .env (switching on the Settings page works)",
  mergeSettings(llmSettingsSchema, llmDefaults, { provider: "openai" }).settings.provider === "openai" &&
    mergeSettings(llmSettingsSchema, llmDefaults, null).settings.provider === "mock",
);
const voiceDefaults = { provider: "mock" as const, modelId: "m", usdPer1kCredits: 0.2, creditFactor: 1 };
check(
  "the voice provider can be switched to ElevenLabs from the app",
  mergeSettings(voiceSettingsSchema, voiceDefaults, { provider: "elevenlabs" }).settings.provider === "elevenlabs",
);
check("an unknown voice provider is rejected", !voiceSettingsSchema.safeParse({ ...voiceDefaults, provider: "robot" }).success);
check("saved temperature null means 'do not send it'", mergeSettings(llmSettingsSchema, { ...llmDefaults, temperature: 0.7 }, { temperature: null }).settings.temperature === null);
check(
  "voice cost per character = price per 1k credits x credit factor / 1000",
  Math.abs(voiceUsdPerCharacter({ ...voiceDefaults, creditFactor: 0.5 }) - 0.0001) < 1e-12,
);
check("voice settings reject a negative price", !voiceSettingsSchema.safeParse({ modelId: "m", usdPer1kCredits: -1, creditFactor: 1 }).success);

// real round trip through the database, on a throwaway key
const testKey = `selftest-${Date.now()}`;
await writeSetting(testKey, { model: "round-trip" });
check("a saved setting reads back", (await readSetting(testKey) as { model?: string } | null)?.model === "round-trip");
await writeSetting(testKey, { model: "second" });
check("saving again overwrites instead of duplicating", (await readSetting(testKey) as { model?: string } | null)?.model === "second");
await db.delete(settingsTable).where(eq(settingsTable.key, testKey));
check("an unknown setting reads as nothing", (await readSetting(testKey)) === null);

// --- Pictures and budget settings ----------------------------------------

const imageDefaults = {
  provider: "mock" as const,
  tier: "draft" as const,
  draftModel: "fal-ai/flux/schnell",
  finalModel: "fal-ai/flux/dev",
  draftUsdPerMegapixel: 0.005,
  finalUsdPerMegapixel: 0.025,
};
check(
  "the picture provider can be switched to fal from the app",
  mergeSettings(imageSettingsSchema, imageDefaults, { provider: "fal" }).settings.provider === "fal",
);
check("an unknown picture provider is rejected", !imageSettingsSchema.safeParse({ ...imageDefaults, provider: "robot" }).success);
check("a negative picture price is rejected", !imageSettingsSchema.safeParse({ ...imageDefaults, draftUsdPerMegapixel: -1 }).success);
const fal = new FalImageProvider();
const portrait = { prompt: "p", ratio: "9:16" as const, index: 1, variant: 0 };
const draftCost = fal.estimateUsd({ ...portrait, config: imageDefaults });
const finalCost = fal.estimateUsd({ ...portrait, config: { ...imageDefaults, tier: "final" } });
check("a 1080x1920 draft picture is priced by its 2.07 megapixels", Math.abs(draftCost - 0.005 * 2.0736) < 1e-6, String(draftCost));
check("the final tier uses the final price", Math.abs(finalCost - 0.025 * 2.0736) < 1e-6 && finalCost > draftCost * 4);
check("a saved price changes the estimate (not .env)", fal.estimateUsd({ ...portrait, config: { ...imageDefaults, draftUsdPerMegapixel: 0.01 } }) > draftCost);
check("limits must be non-negative dollar amounts", budgetSettingsSchema.safeParse({ perVideoAlertUsd: 0.5, userMonthlyLimitUsd: 20, installMonthlyLimitUsd: 20 }).success && !budgetSettingsSchema.safeParse({ perVideoAlertUsd: -1, userMonthlyLimitUsd: 20, installMonthlyLimitUsd: 20 }).success);

// --- Production cost estimate ----------------------------------------------

const estimateInput = { spentUsd: 0.01, voiceToBuyUsd: 0.08, voiceFullUsd: 0.08, imagesToBuyUsd: 0.2, imagesFullUsd: 0.2, musicToBuyUsd: 0, alertUsd: 0.5 };
const fresh0 = summariseEstimate(estimateInput);
check("a project with only a script: expected is spent plus everything still to buy", Math.abs(fresh0.expectedUsd - 0.29) < 1e-9, String(fresh0.expectedUsd));
check("the worst case buys every voice line and picture once more", Math.abs(fresh0.worstCaseUsd - 0.57) < 1e-9, String(fresh0.worstCaseUsd));
const finished0 = summariseEstimate({ ...estimateInput, spentUsd: 0.29, voiceToBuyUsd: 0, imagesToBuyUsd: 0 });
check("a finished project is not priced twice: expected equals what was spent", Math.abs(finished0.expectedUsd - 0.29) < 1e-9, String(finished0.expectedUsd));
check("a finished project still has a worst case for redoing everything", Math.abs(finished0.worstCaseUsd - 0.57) < 1e-9, String(finished0.worstCaseUsd));
check("the alert verdicts are separate for expected and worst case", fresh0.expectedWithinAlert && !fresh0.worstCaseWithinAlert);
check("a cost exactly at the budget is within it", summariseEstimate({ ...estimateInput, spentUsd: 0.22, alertUsd: 0.5 }).expectedWithinAlert);
check("free providers give a zero estimate", summariseEstimate({ spentUsd: 0, voiceToBuyUsd: 0, voiceFullUsd: 0, imagesToBuyUsd: 0, imagesFullUsd: 0, musicToBuyUsd: 0, alertUsd: 0.5 }).worstCaseUsd === 0);
check("amounts are rounded to four decimals", summariseEstimate({ ...estimateInput, spentUsd: 0.1, voiceToBuyUsd: 0.2, voiceFullUsd: 0, imagesToBuyUsd: 0, imagesFullUsd: 0 }).expectedUsd === 0.3);

// --- Model and voice lists --------------------------------------------------

check("chat models are kept", ["gpt-4.1", "gpt-5.4-mini", "gpt-6-luna", "o3"].every(isChatModel));
check("audio, image, embedding and search models are dropped", !["gpt-4o-audio-preview", "gpt-image-1", "text-embedding-3-small", "gpt-4o-search-preview", "whisper-1", "tts-1", "gpt-live-1"].some(isChatModel));

const account = toVoiceOption({ voice_id: "v1", name: "Roger", labels: { gender: "male", accent: "american", language: "en" }, preview_url: "https://x/y.mp3" }, "account");
check("account voice facts are read from labels", account?.gender === "male" && account.language === "en" && account.source === "account" && account.previewUrl === "https://x/y.mp3");
const library = toVoiceOption({ voice_id: "v2", name: "Citra", gender: "female", accent: "standard", language: "id", use_case: "narrative_story", description: " Gentle ", preview_url: null }, "library");
check("library voice facts are read from the top level", library?.gender === "female" && library.language === "id" && library.useCase === "narrative_story" && library.description === "Gentle" && library.previewUrl === null);
check("a voice with no id is dropped, not fatal", toVoiceOption({ name: "No id" }, "library") === null);
const flash = toVoiceModelOption({ model_id: "eleven_flash_v2_5", name: "Flash", can_do_text_to_speech: true, token_cost_factor: 1, model_rates: { character_cost_multiplier: 0.5 }, languages: [{ language_id: "en", name: "English" }, { language_id: "id", name: "Indonesian" }] });
check("a model that speaks Indonesian is flagged", flash?.supportsIndonesian === true && flash.creditFactor === 0.5 && flash.languageCount === 2);
check("a model that cannot do text to speech is dropped", toVoiceModelOption({ model_id: "sts", can_do_text_to_speech: false }) === null);
check("a model without Indonesian is flagged as such", toVoiceModelOption({ model_id: "old", can_do_text_to_speech: true, languages: [{ language_id: "en", name: "English" }] })?.supportsIndonesian === false);

// --- Music ducking and loudness ----------------------------------------------

const duckScene = (id: string, seconds: number, extra: Record<string, unknown>) => ({
  id,
  durationInSeconds: seconds,
  narration: "",
  onScreenText: null,
  visualUrl: null,
  audioUrl: null,
  clipUrl: null,
  clipHasAudio: false,
  words: [] as Array<{ word: string; startMs: number; endMs: number }>,
  mediaStartSeconds: 0,
  volume: 1,
  textY: null,
  motion: "none" as const,
  ...extra,
});
const duckFormat = { width: 1080, height: 1920, fps: 30 };
const duckVoiced = duckScene("a", 10, {
  audioUrl: "x",
  words: [
    { word: "satu", startMs: 1000, endMs: 1400 },
    { word: "dua", startMs: 1600, endMs: 2000 },
    { word: "tiga", startMs: 6000, endMs: 6400 },
  ],
});
const ranges = speechRanges({ scenes: [duckVoiced], format: duckFormat });
check("words close together share one speech range", ranges.length === 2, JSON.stringify(ranges));
check("a speech range covers its words, in frames", ranges[0]?.[0] === 30 && ranges[0]?.[1] === 60, JSON.stringify(ranges[0]));
check("far from speech the music is at full level", duckFactor(0, ranges, 30) === 1 && duckFactor(120, ranges, 30) === 1);
check("under speech the music is ducked", Math.abs(duckFactor(45, ranges, 30) - DUCK_LEVEL) < 1e-9);
check("the music eases down before speech and back up after it", duckFactor(28, ranges, 30) < 1 && duckFactor(28, ranges, 30) > DUCK_LEVEL && duckFactor(70, ranges, 30) > DUCK_LEVEL && duckFactor(70, ranges, 30) < 1);
let stays = true;
for (let frame = 0; frame < 300; frame += 1) {
  const value = duckFactor(frame, ranges, 30);
  if (value < DUCK_LEVEL - 1e-9 || value > 1 + 1e-9) stays = false;
}
check("the music level always stays between the ducked and the full level", stays);
check("a silent scene never ducks the music", speechRanges({ scenes: [duckScene("s", 5, {})], format: duckFormat }).length === 0);
check("a duckVoiced scene without word timings ducks for its whole length", JSON.stringify(speechRanges({ scenes: [duckScene("v", 4, { audioUrl: "x" })], format: duckFormat })) === "[[0,120]]");
const talking = speechRanges({ scenes: [duckScene("t1", 4, { clipUrl: "c", clipHasAudio: true }), duckScene("t2", 4, { clipUrl: "c", clipHasAudio: true })], format: duckFormat });
check("back-to-back talking clips make one range", JSON.stringify(talking) === "[[0,240]]", JSON.stringify(talking));
check("a clip with no sound of its own does not duck the music", speechRanges({ scenes: [duckScene("m", 4, { clipUrl: "c" })], format: duckFormat }).length === 0);

const sampleLog = `[Parsed_loudnorm_0 @ 0000] 
{
	"input_i" : "-21.34",
	"input_tp" : "-3.10",
	"input_lra" : "6.20",
	"input_thresh" : "-31.80",
	"output_i" : "-14.05",
	"target_offset" : "0.05"
}
`;
const parsed = parseLoudnormJson(sampleLog);
check("loudnorm output is read", parsed?.inputI === -21.34 && parsed.inputTp === -3.1 && parsed.targetOffset === 0.05 && parsed.outputI === -14.05, JSON.stringify(parsed));
check("a silent video is reported as unmeasurable", parseLoudnormJson(sampleLog.replace("-21.34", "-inf")) === null);
check("a log with no loudness block is reported as unmeasurable", parseLoudnormJson("Output file does not contain any stream") === null);
check("broken JSON in the log is reported as unmeasurable", parseLoudnormJson("{ not json }") === null);

console.log(failures === 0 ? "media: all checks passed" : `media: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
