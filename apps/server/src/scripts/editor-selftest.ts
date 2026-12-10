import {
  EditError,
  applyOps,
  defaultEdit,
  editDocSchema,
  editOpSchema,
  reconcileEdit,
  removedSceneIds,
  resolveVideoProps,
  scenesInUse,
  computeProjectProgress,
  videoPropsSchema,
  type EditDoc,
  type EditOp,
  type EditSource,
} from "@cg/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createApp } from "../api/app";
import { issueSession } from "../auth";
import { getClipSettings, getImageSettings, readSetting, writeSetting } from "../config";
import { addAsset } from "../data/assets";
import { quoteJob } from "../data/quote";
import { duplicateVersion, loadJobScenes } from "../data/versions";
import { loadWorkspace } from "../data/workspace";
import { closeDb, db } from "../db/client";
import { assets, jobs, projects, scenes, users } from "../db/schema";
import { clipsHandler, referenceHandler } from "../jobs/handlers/clips";
import { llmHandler } from "../jobs/handlers/llm";
import { voiceHandler } from "../jobs/handlers/media";
import type { HandlerContext } from "../jobs/handler";
import { createJobRow } from "../jobs/store";
import { hashPassword } from "../lib/password";
import { buildVideoProps } from "../render/buildVideoProps";
import { storage } from "../storage";

/**
 * Self-test for the edit layer: first the pure rules (every operation, repair after the media
 * changed, how an edit becomes a video), then the routes and what an edit does to prices, jobs and
 * progress, on a clips project run through the real handlers on the free mock providers.
 *
 *   pnpm editor:selftest
 */

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) console.log(`  ok    ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const throwsEdit = (fn: () => unknown, pattern: RegExp) => {
  try {
    fn();
    return false;
  } catch (error) {
    return error instanceof EditError && pattern.test(error.message);
  }
};

console.log("the rules");
const sources: EditSource[] = [
  { sceneId: "a", seconds: 6 },
  { sceneId: "b", seconds: 4 },
  { sceneId: "c", seconds: 5 },
];
const words = (offsetMs: number) => [
  { word: "satu", startMs: offsetMs, endMs: offsetMs + 400 },
  { word: "dua", startMs: offsetMs + 600, endMs: offsetMs + 1000 },
  { word: "tiga", startMs: offsetMs + 3000, endMs: offsetMs + 3400 },
];
const base = videoPropsSchema.parse({
  scenes: sources.map((source, i) => ({
    id: source.sceneId,
    durationInSeconds: source.seconds,
    narration: `scene ${source.sceneId}`,
    onScreenText: `text ${source.sceneId}`,
    visualUrl: `https://x/${source.sceneId}.png`,
    audioUrl: `https://x/${source.sceneId}.mp3`,
    words: words(i * 100),
    motion: "zoom_in",
  })),
});
let counter = 0;
const ctx = { sources, newId: () => `n${++counter}` };
const start = defaultEdit(sources);
const ops = (...list: EditOp[]) => list;

check("the default edit is every scene, whole, with the scene's own id", start.items.map((i) => i.id).join() === "a,b,c" && start.items.every((i) => i.trimStart === 0 && i.trimEnd === null && i.volume === 1));
check("a project nobody edited resolves to exactly the video it was built as", resolveVideoProps(base, null) === base);
check("... and so does the default edit, scene for scene", same(resolveVideoProps(base, start), base), JSON.stringify(resolveVideoProps(base, start).scenes[0]).slice(0, 200));

const trimmed = applyOps(start, ops({ op: "trim", itemId: "a", start: 1, end: 5 }), ctx);
check("trimming sets where a piece starts and ends", trimmed.items[0]?.trimStart === 1 && trimmed.items[0]?.trimEnd === 5);
check("trimming leaves the document it was given alone", start.items[0]?.trimStart === 0 && start.items[0]?.trimEnd === null);
const resolvedTrim = resolveVideoProps(base, trimmed);
check("a trimmed scene lasts as long as what is left, and starts partway into its sound", resolvedTrim.scenes[0]?.durationInSeconds === 4 && resolvedTrim.scenes[0]?.mediaStartSeconds === 1);
check("caption words move with the trim and the ones outside it are dropped", same(resolvedTrim.scenes[0]?.words.map((w) => [w.word, w.startMs]), [["tiga", 2000]]), JSON.stringify(resolvedTrim.scenes[0]?.words));
const partial = resolveVideoProps(base, applyOps(start, ops({ op: "trim", itemId: "a", start: 0.5, end: 5 }), ctx));
check("a word cut by the trim stays, from the start of the piece", same(partial.scenes[0]?.words.map((w) => [w.word, w.startMs, w.endMs]), [["dua", 100, 500], ["tiga", 2500, 2900]]), JSON.stringify(partial.scenes[0]?.words));
check("trimming the end back to the media's own end means no trim", applyOps(trimmed, ops({ op: "trim", itemId: "a", end: 6 }), ctx).items[0]?.trimEnd === null);
check("a piece cannot be made shorter than half a second", throwsEdit(() => applyOps(start, ops({ op: "trim", itemId: "a", start: 1, end: 1.2 }), ctx), /shorter than/));
check("a trim cannot end past the media", throwsEdit(() => applyOps(start, ops({ op: "trim", itemId: "a", end: 7 }), ctx), /past the end/));
check("an operation on a piece that is not there is refused", throwsEdit(() => applyOps(start, ops({ op: "trim", itemId: "zzz", start: 1 }), ctx), /not on the timeline/));

counter = 0;
const split = applyOps(start, ops({ op: "split", itemId: "a", at: 2.5 }), ctx);
check("splitting makes two pieces of the same scene that meet at the cut", split.items.length === 4 && split.items[0]?.trimEnd === 2.5 && split.items[1]?.trimStart === 2.5 && split.items[1]?.sceneId === "a" && split.items[1]?.id === "n1");
const resolvedSplit = resolveVideoProps(base, split);
check("the two halves last as long as the scene did", Math.abs((resolvedSplit.scenes[0]?.durationInSeconds ?? 0) + (resolvedSplit.scenes[1]?.durationInSeconds ?? 0) - 6) < 1e-9 && resolvedSplit.scenes[1]?.mediaStartSeconds === 2.5);
check("... and every caption word lands in exactly one half", (resolvedSplit.scenes[0]?.words.length ?? 0) + (resolvedSplit.scenes[1]?.words.length ?? 0) === 3);
check("a cut too close to either end is refused", throwsEdit(() => applyOps(start, ops({ op: "split", itemId: "a", at: 0.2 }), ctx), /at least/) && throwsEdit(() => applyOps(start, ops({ op: "split", itemId: "a", at: 5.9 }), ctx), /at least/));
check("a piece can be cut again", applyOps(split, ops({ op: "split", itemId: "n1", at: 4 }), ctx).items.length === 5);

check("a piece can be moved", applyOps(start, ops({ op: "move", itemId: "c", toIndex: 0 }), ctx).items.map((i) => i.id).join() === "c,a,b");
check("moving past the end puts it last", applyOps(start, ops({ op: "move", itemId: "a", toIndex: 99 }), ctx).items.map((i) => i.id).join() === "b,c,a");
const gone = applyOps(start, ops({ op: "remove", itemId: "b" }), ctx);
check("removing takes a piece off the timeline and keeps it", gone.items.map((i) => i.id).join() === "a,c" && gone.removed.map((i) => i.id).join() === "b");
check("the video no longer plays a removed scene", resolveVideoProps(base, gone).scenes.map((s) => s.id).join() === "a,c");
check("a removed scene is listed as taken off", removedSceneIds(gone).join() === "b");
check("a scene with one piece still playing is not taken off", removedSceneIds(applyOps(split, ops({ op: "remove", itemId: "n1" }), ctx)).length === 0);
check("a piece comes back as it was, where it is put", applyOps(gone, ops({ op: "restore", itemId: "b", toIndex: 0 }), ctx).items.map((i) => i.id).join() === "b,a,c");
check("the last piece cannot be removed", throwsEdit(() => applyOps(defaultEdit([sources[0]!]), ops({ op: "remove", itemId: "a" }), ctx), /at least one/));
check("restoring a piece that was not removed is refused", throwsEdit(() => applyOps(start, ops({ op: "restore", itemId: "a" }), ctx), /not removed/));

const decorated = applyOps(start, ops({ op: "setText", itemId: "a", text: "New words" }, { op: "setTextY", itemId: "a", y: 0.4 }, { op: "setVolume", itemId: "b", volume: 0 }, { op: "setMotion", itemId: "c", motion: "pan_left" }, { op: "setText", itemId: "c", text: null }), ctx);
const resolvedDecor = resolveVideoProps(base, decorated);
check("text can be replaced, moved and hidden", resolvedDecor.scenes[0]?.onScreenText === "New words" && resolvedDecor.scenes[0]?.textY === 0.4 && resolvedDecor.scenes[2]?.onScreenText === null);
check("a scene can be turned down and given another camera move", resolvedDecor.scenes[1]?.volume === 0 && resolvedDecor.scenes[2]?.motion === "pan_left" && resolvedDecor.scenes[0]?.motion === "zoom_in");
check("putting the text back restores the scene's own", resolveVideoProps(base, applyOps(decorated, ops({ op: "resetText", itemId: "a" }), ctx)).scenes[0]?.onScreenText === "text a");
check("volume cannot go past double", editOpSchema.safeParse({ op: "setVolume", itemId: "a", volume: 3 }).success === false);
check("an unknown operation is refused", editOpSchema.safeParse({ op: "explode", itemId: "a" }).success === false);

const before = JSON.stringify(start);
let atomic = false;
try {
  applyOps(start, ops({ op: "trim", itemId: "a", start: 1 }, { op: "split", itemId: "a", at: 100 }), ctx);
} catch (error) {
  atomic = error instanceof EditError;
}
check("a batch with one bad operation changes nothing", atomic && JSON.stringify(start) === before);
check("a document survives being saved and read back", same(editDocSchema.parse(JSON.parse(JSON.stringify(split))), split));

console.log("repair after the media changed");
const longer = reconcileEdit(trimmed, [{ sceneId: "a", seconds: 9 }, ...sources.slice(1)]);
check("a trimmed piece keeps its trim when its media gets longer, and is marked for a look", longer.items[0]?.trimStart === 1 && longer.items[0]?.trimEnd === 5 && longer.items[0]?.needsCheck === true);
const shorter = reconcileEdit(trimmed, [{ sceneId: "a", seconds: 3 }, ...sources.slice(1)]);
check("a trim that no longer fits is pulled back inside the media", (shorter.items[0]?.trimEnd ?? 0) <= 3 && (shorter.items[0]?.trimStart ?? 9) <= 2.5 && shorter.items[0]?.needsCheck === true, JSON.stringify(shorter.items[0]));
check("a whole piece simply follows its media", reconcileEdit(start, [{ sceneId: "a", seconds: 8 }, ...sources.slice(1)]).items[0]?.trimEnd === null);
check("looking at a piece clears the mark", applyOps(shorter, ops({ op: "confirm", itemId: "a" }), { sources }).items[0]?.needsCheck === false);
check("a scene that is gone is dropped from the edit", reconcileEdit(start, sources.slice(0, 2)).items.map((i) => i.id).join() === "a,b");
check("a scene that is new is added at the end", reconcileEdit(start, [...sources, { sceneId: "d", seconds: 3 }]).items.map((i) => i.id).join() === "a,b,c,d");
check("a removed scene is not added back", reconcileEdit(gone, sources).items.map((i) => i.id).join() === "a,c");
check("scenes in use leaves out the ones taken off", scenesInUse([{ id: "a" }, { id: "b" }], ["b"]).map((s) => s.id).join() === "a");

console.log("the routes and what an edit does, on the mock providers");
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
const tag = `selftest-editor-${Date.now()}`;
const userIds: string[] = [];
let projectId = "";
try {
  const baseClips = (await getClipSettings()).settings;
  await writeSetting("llm", { provider: "mock", model: "mock-deterministic-v1", inputUsdPer1M: 0, outputUsdPer1M: 0, maxOutputTokens: 4000, reasoningEffort: "" });
  await writeSetting("voice", { provider: "mock", modelId: "eleven_multilingual_v2", usdPer1kCredits: 0.2, creditFactor: 1 });
  await writeSetting("clips", { ...baseClips, provider: "mock" });
  await writeSetting("images", { ...(await getImageSettings()).settings, provider: "mock" });

  const makeUser = async (suffix: string) => {
    const [user] = await db
      .insert(users)
      .values({ email: `${tag}-${suffix}@example.test`, name: `editor ${suffix}`, passwordHash: await hashPassword("correct horse battery"), role: "member" })
      .returning();
    if (!user) throw new Error("no test user");
    userIds.push(user.id);
    return user.id;
  };
  const userId = await makeUser("owner");
  const strangerId = await makeUser("stranger");
  const dialogue = "Waktu nggak ada, duit nggak ada, restu juga nggak ada. Orang-orang bilang tunggu sampai siap. Gue udah capek nunggu. Ya udah. Fuck it, we ball.";
  const [project] = await db
    .insert(projects)
    .values({ ownerId: userId, topic: tag, durationFormat: "60s", platform: "tiktok", aspectRatio: "9:16", language: "id", pipeline: "clips", dialogue })
    .returning();
  if (!project) throw new Error("no test project");
  projectId = project.id;

  const hctx = async (data: unknown): Promise<HandlerContext> => {
    const job = await createJobRow({ type: "llm", userId, projectId });
    return { dbJobId: job.id, projectId, userId, sceneId: null, data, reportProgress: async () => undefined };
  };
  await llmHandler(await hctx({ task: "clip_plan" }));
  // The mock plan makes one clip; the edit needs a few scenes to work on.
  const planned = (await loadWorkspace(projectId))!;
  const [seed] = await db.select().from(scenes).where(eq(scenes.id, planned.scenes[0]!.id));
  for (const order of [1, 2]) {
    const { id: _id, createdAt: _created, updatedAt: _updated, ...rest } = seed!;
    await db.insert(scenes).values({ ...rest, order, narration: `${seed!.narration} (${order + 1})` });
  }
  await referenceHandler(await hctx({ reference: { role: "character", prompt: "a tall young man" } }));
  await voiceHandler(await hctx({}));
  await clipsHandler(await hctx({}));

  const app = createApp();
  const cookie = `cg_session=${issueSession(userId).token}`;
  const call = (path: string, init: RequestInit = {}, as = cookie) =>
    app.request(`/api/projects/${projectId}${path}`, { ...init, headers: { cookie: as, "content-type": "application/json", ...(init.headers ?? {}) } });
  type EditAnswer = { versionId: string; revision: number; edit: EditDoc; base: ReturnType<typeof videoPropsSchema.parse> };

  const first = (await (await call("/edit")).json()) as EditAnswer;
  const sceneIds = first.base.scenes.map((scene) => scene.id);
  check("a project nobody edited has the default edit at revision 0", first.revision === 0 && first.edit.items.map((i) => i.id).join() === sceneIds.join() && sceneIds.length >= 2, String(sceneIds.length));
  check("the video the preview plays is the video as built", same(await buildVideoProps(projectId), await buildVideoProps(projectId, { applyEdit: false })));

  const trimDoc = applyOps(first.edit, [{ op: "trim", itemId: sceneIds[0]!, start: 1 }], { sources: sceneIds.map((id) => ({ sceneId: id, seconds: first.base.scenes.find((s) => s.id === id)!.durationInSeconds })) });
  const put = (revision: number, edit: unknown, as = cookie) => call("/edit", { method: "PUT", body: JSON.stringify({ revision, edit }) }, as);
  const saved = await put(0, trimDoc);
  const savedBody = (await saved.json()) as { revision: number };
  check("saving an edit answers with the next revision", saved.status === 200 && savedBody.revision === 1);
  const edited = await buildVideoProps(projectId);
  check("the preview and the export now play the edit", Math.abs(edited.scenes[0]!.durationInSeconds - (first.base.scenes[0]!.durationInSeconds - 1)) < 0.11 && edited.scenes[0]!.mediaStartSeconds === 1, String(edited.scenes[0]?.durationInSeconds));
  check("the video as built is still available for the editor", same((await ((await call("/edit")).json() as Promise<EditAnswer>)).base, first.base));

  const stale = await put(0, trimDoc);
  const staleBody = (await stale.json()) as { error?: string; revision?: number };
  check("saving from an old revision is refused and says what the latest is", stale.status === 409 && staleBody.error === "stale" && staleBody.revision === 1);
  check("another person cannot read or save the edit", (await call("/edit", {}, `cg_session=${issueSession(strangerId).token}`)).status === 404 && (await put(1, trimDoc, `cg_session=${issueSession(strangerId).token}`)).status === 404);
  check("an edit naming a scene the version does not have is refused", (await put(1, { ...trimDoc, items: [...trimDoc.items, { ...trimDoc.items[0]!, id: "ghost", sceneId: "00000000-0000-0000-0000-000000000000" }] })).status === 400);
  check("an edit with nothing on the timeline is refused", (await put(1, { ...trimDoc, items: [] })).status === 400);
  check("a malformed edit is refused", (await put(1, { items: "no" })).status === 400);

  // Taking a scene off the timeline: nothing is made, priced or counted for it.
  await writeSetting("clips", { ...baseClips, provider: "fal" });
  const quoteAll = await quoteJob(projectId, "video", {});
  const removeDoc = applyOps(trimDoc, [{ op: "remove", itemId: sceneIds[1]! }], { sources: sceneIds.map((id) => ({ sceneId: id, seconds: first.base.scenes.find((s) => s.id === id)!.durationInSeconds })) });
  check("a second save from the right revision works", (await put(1, removeDoc)).status === 200);
  const quoteLess = await quoteJob(projectId, "video", {});
  await writeSetting("clips", { ...baseClips, provider: "mock" });
  check("a scene taken off the timeline is left out of the price", quoteAll > 0 && quoteLess < quoteAll, `${quoteAll} → ${quoteLess}`);
  const jobScenes = await loadJobScenes(projectId);
  check("... and out of the scenes a job makes media for", jobScenes.length === sceneIds.length - 1 && !jobScenes.some((scene) => scene.id === sceneIds[1]));
  check("... unless that one scene is asked for by name", (await loadJobScenes(projectId, [sceneIds[1]!])).length === 1);
  const afterRemove = (await loadWorkspace(projectId))!;
  check("the workspace says which scenes are off the timeline, and its revision", afterRemove.removedSceneIds.join() === sceneIds[1] && afterRemove.activeEditRevision === 2);
  check("the export plays the remaining scenes only", (await buildVideoProps(projectId)).scenes.length === sceneIds.length - 1);

  // Progress follows the edit.
  const exportStep = (w: typeof afterRemove) => computeProjectProgress(w).steps.at(-1);
  const rendered = { ...afterRemove, lastRenderAt: new Date(Date.now() + 60_000).toISOString(), lastRenderVersionId: afterRemove.activeVersionId };
  check("an export made from the current edit is up to date", exportStep({ ...rendered, lastRenderEditRevision: 2 })?.state === "done");
  check("an export made before the last edit is out of date", exportStep({ ...rendered, lastRenderEditRevision: 1 })?.state === "stale");
  check("an export from before edits existed is judged by date only", exportStep({ ...rendered, lastRenderEditRevision: null })?.state === "done");
  const withoutClip = { ...afterRemove, assets: afterRemove.assets.filter((asset) => !(asset.kind === "video" && asset.sceneId === sceneIds[1])) };
  check("a scene off the timeline does not hold the clips step back", computeProjectProgress(withoutClip).steps[4]?.state === computeProjectProgress(afterRemove).steps[4]?.state);

  // Remaking media keeps the edit; a different length is noticed.
  const clipOf = afterRemove.assets.find((asset) => asset.kind === "video" && asset.sceneId === sceneIds[0] && asset.isSelected)!;
  await storage.put(`projects/${projectId}/${tag}-longer.mp4`, Buffer.from("x"), { contentType: "video/mp4" });
  await addAsset({ projectId, sceneId: sceneIds[0]!, kind: "video", storageKey: `projects/${projectId}/${tag}-longer.mp4`, source: "ai", provider: "mock", model: "x", durationMs: (clipOf.durationMs ?? 4000) + 3000 });
  const remade = (await (await call("/edit")).json()) as EditAnswer;
  check("a clip remade at another length keeps its trim and is marked for a look", remade.edit.items[0]?.trimStart === 1 && remade.edit.items[0]?.needsCheck === true);

  // Each version has its own edit.
  const copy = await duplicateVersion(projectId, remade.versionId);
  const copied = (await (await call("/edit")).json()) as EditAnswer;
  check("a copy of a version starts with the same edit", copy !== null && copied.versionId === copy.id && copied.edit.items[0]?.trimStart === 1 && copied.edit.removed.length === 1);
  check("... and saving it leaves the original version's edit alone", (await put(copied.revision, applyOps(copied.edit, [{ op: "setVolume", itemId: copied.edit.items[0]!.id, volume: 0.5 }], { sources: [] }))).status === 200);
  const original = await db.execute<{ edit: EditDoc }>(sql`select edit from script_versions where id = ${remade.versionId}`);
  check("the original's edit is untouched", original.rows[0]?.edit.items[0]?.volume === 1);
} finally {
  await restore("llm", previous.llm);
  await restore("voice", previous.voice);
  await restore("clips", previous.clips);
  await restore("images", previous.images);

  if (projectId) {
    const rows = await db.select({ key: assets.storageKey }).from(assets).where(eq(assets.projectId, projectId));
    for (const key of new Set(rows.map((row) => row.key))) await storage.delete(key).catch(() => undefined);
    await db.execute(sql`delete from usage_logs where project_id = ${projectId}`);
    await db.delete(jobs).where(eq(jobs.projectId, projectId));
    await db.delete(projects).where(eq(projects.id, projectId));
  }
  if (userIds.length > 0) {
    await db.execute(sql`delete from projects where owner_id in (${sql.join(userIds.map((id) => sql`${id}`), sql`, `)})`);
    await db.delete(users).where(inArray(users.id, userIds));
  }
  await closeDb();
}

console.log(failures === 0 ? "editor: all checks passed" : `editor: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
