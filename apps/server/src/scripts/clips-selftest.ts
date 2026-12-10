import {
  CLIPS_STEPS,
  NARRATED_STEPS,
  clipSecondsForDialogue,
  clipSecondsForVoice,
  computeProjectProgress,
  dialogueKept,
  referenceLegend,
  speechFit,
  stepsFor,
  type ClipSettings,
} from "@cg/shared";
import { eq, inArray, sql } from "drizzle-orm";
import { createApp } from "../api/app";
import { issueSession } from "../auth";
import { getImageSettings, readSetting, writeSetting, getClipSettings } from "../config";
import { estimateProduction } from "../data/costEstimate";
import { quoteJob } from "../data/quote";
import { loadWorkspace } from "../data/workspace";
import { closeDb, db } from "../db/client";
import { assets, jobs, projects, styleOptions, users } from "../db/schema";
import { clipsHandler, referenceHandler } from "../jobs/handlers/clips";
import { llmHandler } from "../jobs/handlers/llm";
import { stylePreviewHandler } from "../jobs/handlers/style-previews";
import { listStyleOptions, stylePreviewTargets } from "../data/styles";
import { voiceHandler } from "../jobs/handlers/media";
import type { HandlerContext } from "../jobs/handler";
import { createJobRow } from "../jobs/store";
import { hashPassword } from "../lib/password";
import { clipUsd } from "../providers/clip";
import { storage } from "../storage";
import { buildVideoProps } from "../render/buildVideoProps";

/**
 * Self-test for the clips pipeline: the pure rules, then a whole clips project run through the
 * real handlers on the free mock providers (plan, references, voice, clips, preview props,
 * quote, estimate, progress). It never reaches a paid provider: the three settings that choose
 * one are switched to mock for the duration and put back afterwards, and the price checks use
 * the real provider's arithmetic only, never its network.
 *
 *   pnpm clips:selftest
 */

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) console.log(`  ok    ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const tag = `selftest-clips-${Date.now()}`;

console.log("rules");
check("a clip is the voice plus about a second, in whole seconds", clipSecondsForVoice(3.5) === 5 && clipSecondsForVoice(8.9) === 10);
check("a clip is never shorter than 4 s or longer than the limit", clipSecondsForVoice(0.5) === 4 && clipSecondsForVoice(40) === 15 && clipSecondsForVoice(40, 10) === 10);
check("a clip is sized from its words before a voice exists", clipSecondsForDialogue("satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas dua belas tiga belas", "id") === 6);
check("a line far shorter than its clip is flagged as short", speechFit(3.85, 5.04).fit === "good" && speechFit(3.0, 10).fit === "short");
check("a line that fills the clip is flagged as long, one that fits is good", speechFit(9.9, 10).fit === "long" && speechFit(8.9, 10).fit === "good");
check("dialogue is kept when only split across clips", dialogueKept("Waktu nggak ada. Ya udah, fuck it, we ball.", [{ dialogue: "Waktu nggak ada." }, { dialogue: "Ya udah, fuck it, we ball." }]));
check("... ignoring case and punctuation", dialogueKept("Hello there, friend!", [{ dialogue: "hello there friend" }]));
check("... but not when a word is changed, added, dropped or reordered", !dialogueKept("a b c", [{ dialogue: "a b d" }]) && !dialogueKept("a b c", [{ dialogue: "a b c d" }]) && !dialogueKept("a b c", [{ dialogue: "a b" }]) && !dialogueKept("a b c", [{ dialogue: "b a c" }]));
check("the legend names every reference's role and the voice", referenceLegend(["character", "prop"], true).split("\n").length === 3 && referenceLegend(["character"], false).includes("IMAGE 1 = MAIN CHARACTER REFERENCE"));
const fal480 = { resolution: "480p" as const, usdPer1kTokens: 0.0112 };
check("a 5 s 480p clip is priced as fal billed it ($0.567146)", Math.abs(clipUsd(5, fal480) - 0.5672) < 0.0005, String(clipUsd(5, fal480)));
check("720p is priced at fal's published $0.2419 per second", Math.abs(clipUsd(10, { ...fal480, resolution: "720p" }) / 10 - 0.2419) < 0.002);
check("the two pipelines have their own steps", NARRATED_STEPS.length === 12 && CLIPS_STEPS.length === 8 && stepsFor("clips") === CLIPS_STEPS && CLIPS_STEPS.map((s) => s.id).join() === "topic,clipplan,references,voice,clips,music,edit,export");

console.log("a clips project, on the mock providers");
const previous = {
  llm: await readSetting("llm"),
  voice: await readSetting("voice"),
  clips: await readSetting("clips"),
  images: await readSetting("images"),
};
const restore = async (key: "llm" | "voice" | "clips" | "images", value: unknown) => {
  if (value === null || value === undefined) await db.execute(sql`delete from settings where key = ${key}`);
  else await writeSetting(key, value);
};

let userId = "";
let projectId = "";
let createdStyleId = "";
try {
  const base = (await getClipSettings()).settings;
  const mockClips: ClipSettings = { ...base, provider: "mock" };
  await writeSetting("llm", { provider: "mock", model: "mock-deterministic-v1", inputUsdPer1M: 0, outputUsdPer1M: 0, maxOutputTokens: 4000, reasoningEffort: "" });
  await writeSetting("voice", { provider: "mock", modelId: "eleven_multilingual_v2", usdPer1kCredits: 0.2, creditFactor: 1 });
  await writeSetting("clips", mockClips);
  const baseImages = (await getImageSettings()).settings;
  await writeSetting("images", { ...baseImages, provider: "mock" });

  const [user] = await db
    .insert(users)
    .values({ email: `${tag}@example.test`, name: "clips selftest", passwordHash: await hashPassword("correct horse battery"), role: "member" })
    .returning();
  if (!user) throw new Error("no test user");
  userId = user.id;

  const dialogue = "Waktu nggak ada, duit nggak ada, restu juga nggak ada. Orang-orang bilang tunggu sampai siap. Gue udah capek nunggu. Ya udah. Fuck it, we ball.";
  const [project] = await db
    .insert(projects)
    .values({ ownerId: userId, topic: tag, durationFormat: "60s", platform: "tiktok", aspectRatio: "9:16", language: "id", pipeline: "clips", dialogue })
    .returning();
  if (!project) throw new Error("no test project");
  projectId = project.id;

  const ctx = async (data: unknown): Promise<HandlerContext> => {
    const job = await createJobRow({ type: "llm", userId, projectId });
    return { dbJobId: job.id, projectId, userId, sceneId: null, data, reportProgress: async () => undefined };
  };

  // Before anything exists, the steps are the clips steps and nothing past the topic is done.
  let workspace = await loadWorkspace(projectId);
  if (!workspace) throw new Error("no workspace");
  let progress = computeProjectProgress(workspace);
  check("progress uses the clips steps", progress.steps.length === 8 && progress.steps[4]?.id === "clips" && progress.steps[0]?.state === "done");
  check("... and the next step is the clip plan", progress.next === 2);

  // Plan.
  await llmHandler(await ctx({ task: "clip_plan" }));
  workspace = (await loadWorkspace(projectId))!;
  const planned = workspace.scenes;
  check("the plan makes clips from the dialogue", planned.length >= 1, String(planned.length));
  check("... that say exactly the dialogue, in order", dialogueKept(dialogue, planned.map((scene) => ({ dialogue: scene.narration }))));
  check("... each with a prompt and a length of 4 to 15 s", planned.every((scene) => scene.clipPrompt.length > 0 && (scene.clipSeconds ?? 0) >= 4 && (scene.clipSeconds ?? 99) <= 15));
  check("... and the planned length is what the scene lasts", planned.every((scene) => scene.estSeconds === scene.clipSeconds));
  progress = computeProjectProgress(workspace);
  check("the plan step is done and says how many clips", progress.steps[1]?.state === "done" && (progress.steps[1]?.detail ?? "").includes("clip"));

  // Planning without dialogue is refused, and a narrated project cannot be planned.
  await db.update(projects).set({ dialogue: "" }).where(eq(projects.id, projectId));
  let refused = false;
  try { await llmHandler(await ctx({ task: "clip_plan" })); } catch (error) { refused = /dialogue/i.test(String(error)); }
  check("a plan without dialogue is refused with a reason", refused);
  await db.update(projects).set({ dialogue }).where(eq(projects.id, projectId));

  // Clips need a reference picture first.
  let noRefs = false;
  try { await clipsHandler(await ctx({})); } catch (error) { noRefs = /reference picture/i.test(String(error)); }
  check("clips are refused until there is a reference picture", noRefs);

  // The export is refused until every clip exists.
  const app = createApp();
  const cookie = `cg_session=${issueSession(userId).token}`;
  const early = await app.request(`/api/projects/${projectId}/render`, { method: "POST", headers: { cookie } });
  const earlyBody = (await early.json()) as { error?: string };
  check("an export before the clips exist is refused with a reason", early.status === 400 && /not made yet/.test(earlyBody.error ?? ""), `${early.status} ${earlyBody.error}`);

  // References: several can be in use at once.
  await referenceHandler(await ctx({ reference: { role: "character", prompt: "a tall young man in a white tee" } }));
  await referenceHandler(await ctx({ reference: { role: "prop", prompt: "a worn orange basketball" } }));
  workspace = (await loadWorkspace(projectId))!;
  const refs = workspace.assets.filter((asset) => asset.kind === "reference");
  check("two reference pictures are saved and both are in use", refs.length === 2 && refs.every((asset) => asset.isSelected));
  check("each keeps what it is for", refs.map((asset) => asset.meta.role).sort().join() === "character,prop");
  check("... and they belong to the project, not to a scene", refs.every((asset) => asset.sceneId === null));
  check("the references step is done", computeProjectProgress(workspace).steps[2]?.state === "done");

  // Voice lines, then clips.
  await voiceHandler(await ctx({}));
  await clipsHandler(await ctx({}));
  workspace = (await loadWorkspace(projectId))!;
  const videos = workspace.assets.filter((asset) => asset.kind === "video" && asset.isSelected);
  check("every scene gets a selected clip", videos.length === workspace.scenes.length && videos.every((asset) => asset.sceneId !== null));
  check("each clip has its length and its prompt on record", videos.every((asset) => (asset.durationMs ?? 0) > 0 && typeof asset.meta.prompt === "string"));
  const promptOf = String(videos[0]?.meta.prompt ?? "");
  check("the prompt starts with the reference legend", promptOf.startsWith("IMAGE 1 = MAIN CHARACTER REFERENCE") && promptOf.includes("IMAGE 2 = PROP REFERENCE") && promptOf.includes("AUDIO 1 = VOICE REFERENCE"));
  check("... then carries the exact words of that clip", promptOf.includes(`"${workspace.scenes[0]?.narration.trim()}"`));
  progress = computeProjectProgress(workspace);
  check("a placeholder clip does not count as a real one", progress.steps[4]?.detail === "placeholder" && progress.steps[4]?.state === "partial");

  // Re-making keeps the old version and selects the new one.
  const first = videos[0];
  await clipsHandler(await ctx({ sceneIds: [workspace.scenes[0]!.id] }));
  const sceneVideos = (await db.select().from(assets).where(eq(assets.sceneId, workspace.scenes[0]!.id))).filter((row) => row.kind === "video");
  check("making a clip again keeps the old one and selects the new one", sceneVideos.length === 2 && sceneVideos.filter((row) => row.isSelected).length === 1 && sceneVideos.find((row) => row.isSelected)?.id !== first?.id);

  // The preview props.
  const props = await buildVideoProps(projectId);
  check("the preview plays each clip with its own sound", props.scenes.every((scene) => scene.clipUrl !== null && scene.clipHasAudio === true));
  check("... with no separate narration track and no captions", props.scenes.every((scene) => scene.audioUrl === null && scene.words.length === 0) && props.theme.captionStyle === "off");
  check("... and each scene lasts as long as its clip", props.scenes.every((scene) => Math.abs(scene.durationInSeconds - 3) < 0.15), JSON.stringify(props.scenes.map((s) => s.durationInSeconds)));

  // The export passes its checks now (the job itself cannot queue here, so any answer but 400 is right).
  const late = await app.request(`/api/projects/${projectId}/render`, { method: "POST", headers: { cookie } });
  check("with every clip made, the export is no longer refused", late.status !== 400, String(late.status));

  // Prices, using the real provider's arithmetic only.
  check("the mock makes clips for free", (await quoteJob(projectId, "video", {})) === 0);
  await writeSetting("clips", { ...mockClips, provider: "fal" });
  const expected = workspace.scenes.reduce((sum, scene) => sum + clipUsd(scene.clipSeconds ?? 4, { resolution: mockClips.resolution, usdPer1kTokens: mockClips.usdPer1kTokens }), 0);
  const quote = await quoteJob(projectId, "video", {});
  check("a real clip job is quoted from each clip's length", Math.abs(quote - expected) < 1e-6 && quote > 0, `${quote} vs ${expected}`);
  const one = await quoteJob(projectId, "video", { sceneIds: [workspace.scenes[0]!.id] });
  check("one clip is quoted alone", Math.abs(one - clipUsd(workspace.scenes[0]!.clipSeconds ?? 4, { resolution: mockClips.resolution, usdPer1kTokens: mockClips.usdPer1kTokens })) < 1e-6);
  check("a reference picture is quoted at its price", Math.abs((await quoteJob(projectId, "image", { reference: { role: "character", prompt: "x" } })) - mockClips.referenceUsdPerImage) < 1e-9);
  const estimate = await estimateProduction(projectId);
  check("the production estimate counts the clips still to buy", estimate.clipsUsd > 0 && estimate.expectedUsd >= estimate.clipsUsd, JSON.stringify(estimate));
  check("... and the worst case is above the expected cost", estimate.worstCaseUsd > estimate.expectedUsd);

  // --- Sample pictures for visual styles -----------------------------------------------
  console.log("style previews");
  const member = { id: userId, email: `${tag}@example.test`, name: "clips selftest", role: "member" as const };
  const [ownStyle] = await db
    .insert(styleOptions)
    .values({
      kind: "visual_style",
      name: `${tag} look`,
      payload: { imageStyle: "flat paper cut-out look, soft pastel colours", theme: { fontFamily: "Inter", background: "#101820", foreground: "#ffffff", accent: "#ff8800" } },
      ownerId: userId,
    })
    .returning();
  if (!ownStyle) throw new Error("no test style");
  createdStyleId = ownStyle.id;

  check("a member's own visual style with no picture is a target", (await stylePreviewTargets(member)).some((row) => row.id === ownStyle.id));
  check("... and a shared one, which they may not change, is not", !(await stylePreviewTargets(member)).some((row) => row.ownerId === null));

  await stylePreviewHandler(await ctx({ stylePreview: { styleIds: [ownStyle.id] } }));
  const [made] = await db.select().from(styleOptions).where(eq(styleOptions.id, ownStyle.id));
  check("the picture is made, saved and recorded on the style", Boolean(made?.previewKey) && (await storage.exists(made!.previewKey!)));
  const listed = (await listStyleOptions(member, "visual_style")).find((option) => option.id === ownStyle.id);
  check("the style list gives a link to the picture", typeof listed?.previewUrl === "string" && listed.previewUrl.length > 0);
  check("a style with a picture is no longer a target unless asked for by id", !(await stylePreviewTargets(member)).some((row) => row.id === ownStyle.id) && (await stylePreviewTargets(member, [ownStyle.id])).length === 1);

  const firstKey = made!.previewKey!;
  await stylePreviewHandler(await ctx({ stylePreview: { styleIds: [ownStyle.id] } }));
  const [again] = await db.select().from(styleOptions).where(eq(styleOptions.id, ownStyle.id));
  check("making it again replaces the picture and removes the old file", again?.previewKey !== firstKey && !(await storage.exists(firstKey)) && (await storage.exists(again!.previewKey!)));

  const sharedStyle = (await db.select().from(styleOptions).where(eq(styleOptions.kind, "visual_style"))).find((row) => row.ownerId === null);
  let previewRefused = false;
  try { await stylePreviewHandler(await ctx({ stylePreview: { styleIds: [sharedStyle!.id] } })); } catch (error) { previewRefused = /no visual styles/i.test(String(error)); }
  const [sharedAfter] = await db.select().from(styleOptions).where(eq(styleOptions.id, sharedStyle!.id));
  check("a member cannot make a picture for a shared style, and it is left untouched", previewRefused && sharedAfter?.previewKey === sharedStyle?.previewKey);

  const noUserAsked = await app.request("/api/styles/previews/generate", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ styleIds: [sharedStyle!.id] }) });
  check("asking for a shared style by id through the API is refused", noUserAsked.status === 400);

  await writeSetting("images", { ...baseImages, provider: "fal" });
  const twoPictures = await quoteJob(null, "image", { stylePreview: { styleIds: [ownStyle.id, ownStyle.id] } });
  const onePicture = await quoteJob(null, "image", { stylePreview: { styleIds: [ownStyle.id] } });
  check("sample pictures are quoted one picture each at the current price", onePicture > 0 && Math.abs(twoPictures - 2 * onePicture) < 1e-9, `${onePicture} ${twoPictures}`);
  check("a quote for pictures that belong to no project needs no project", (await quoteJob(null, "image", { stylePreview: { styleIds: [] } })) === 0);
} finally {
  await restore("llm", previous.llm);
  await restore("voice", previous.voice);
  await restore("clips", previous.clips);
  await restore("images", previous.images);

  if (createdStyleId) {
    const [row] = await db.select().from(styleOptions).where(eq(styleOptions.id, createdStyleId));
    if (row?.previewKey) await storage.delete(row.previewKey).catch(() => undefined);
    await db.execute(sql`delete from usage_logs where user_id = ${userId} and project_id is null`);
    await db.delete(styleOptions).where(eq(styleOptions.id, createdStyleId));
  }

  if (projectId) {
    const rows = await db.select({ key: assets.storageKey }).from(assets).where(eq(assets.projectId, projectId));
    for (const row of rows) await storage.delete(row.key).catch(() => undefined);
    await db.execute(sql`delete from usage_logs where project_id = ${projectId}`);
    await db.delete(jobs).where(eq(jobs.projectId, projectId));
    await db.delete(projects).where(eq(projects.id, projectId));
  }
  if (userId) await db.delete(users).where(inArray(users.id, [userId]));
  await closeDb();
}

console.log(failures === 0 ? "clips: all checks passed" : `clips: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
