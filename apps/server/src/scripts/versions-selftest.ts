import { computeProjectProgress, dialogueKept } from "@cg/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createApp } from "../api/app";
import { issueSession } from "../auth";
import { getClipSettings, getImageSettings, readSetting, writeSetting } from "../config";
import { addAsset, versionsToPrune } from "../data/assets";
import { getActiveVersionId, loadJobScenes } from "../data/versions";
import { loadWorkspace } from "../data/workspace";
import { closeDb, db } from "../db/client";
import { assets, jobs, projects, scenes, scriptVersions, users } from "../db/schema";
import { clipsHandler, referenceHandler } from "../jobs/handlers/clips";
import { llmHandler } from "../jobs/handlers/llm";
import { voiceHandler } from "../jobs/handlers/media";
import type { HandlerContext } from "../jobs/handler";
import { createJobRow } from "../jobs/store";
import { hashPassword } from "../lib/password";
import { storage } from "../storage";

/**
 * Self-test for script versions: writing the script or the clip plan again must add a version
 * and keep the old one with everything paid for under it; switching, renaming and duplicating
 * must stay inside the project; jobs must work on the version they were queued for. Runs the real
 * handlers and routes on the free mock providers; the settings that choose a provider are put back.
 *
 *   pnpm versions:selftest
 */

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) console.log(`  ok    ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const tag = `selftest-versions-${Date.now()}`;

console.log("cleanup rules");
const rows = (providers: Array<string | null>, selectedIndex: number | null) =>
  providers.map((provider, i) => ({ id: `r${i}`, provider, isSelected: i === selectedIndex }));
check(
  "placeholder versions beyond the newest five are cleaned up",
  versionsToPrune(rows(Array(8).fill("mock"), 0), 5).map((row) => row.id).join() === "r5,r6,r7",
);
check("paid versions are never cleaned up, however old", versionsToPrune(rows(Array(8).fill("fal"), 0), 5).length === 0);
check("uploaded versions are never cleaned up", versionsToPrune(rows(Array(8).fill("upload"), 0), 5).length === 0);
check(
  "a mix keeps the paid ones and the one in use",
  versionsToPrune(rows(["mock", "mock", "mock", "mock", "mock", "fal", "mock", "mock"], 6), 5).map((row) => row.id).join() === "r7",
);

console.log("versions, on the mock providers");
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
      .values({ email: `${tag}-${suffix}@example.test`, name: `versions ${suffix}`, passwordHash: await hashPassword("correct horse battery"), role: "member" })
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

  const ctx = async (data: unknown): Promise<HandlerContext> => {
    const job = await createJobRow({ type: "llm", userId, projectId });
    return { dbJobId: job.id, projectId, userId, sceneId: null, data, reportProgress: async () => undefined };
  };
  const app = createApp();
  const cookie = `cg_session=${issueSession(userId).token}`;
  const call = (path: string, init: RequestInit = {}, as = cookie) =>
    app.request(`/api/projects/${projectId}${path}`, { ...init, headers: { cookie: as, "content-type": "application/json", ...(init.headers ?? {}) } });

  // The first plan makes the first version.
  check("a project with no plan has no version", (await loadWorkspace(projectId))!.versions.length === 0);
  await llmHandler(await ctx({ task: "clip_plan" }));
  let workspace = (await loadWorkspace(projectId))!;
  const first = workspace.versions[0];
  const firstSceneIds = workspace.scenes.map((scene) => scene.id);
  check("the first plan makes version 1 and it is active", workspace.versions.length === 1 && first?.number === 1 && first.isActive && workspace.activeVersionId === first.id);
  check("... and says it came from a clip plan and holds all the scenes", first?.source === "clip_plan" && first.sceneCount === firstSceneIds.length && firstSceneIds.length >= 1);

  // Make media for version 1: two paid-looking pictures on a scene, plus free clips.
  await referenceHandler(await ctx({ reference: { role: "character", prompt: "a tall young man" } }));
  await voiceHandler(await ctx({}));
  await clipsHandler(await ctx({}));
  const paidScene = firstSceneIds[0]!;
  for (let i = 0; i < 7; i += 1) {
    await storage.put(`projects/${projectId}/scenes/${paidScene}/image/${tag}-paid-${i}.png`, Buffer.from(`paid ${i}`), { contentType: "image/png" });
    await addAsset({ projectId, sceneId: paidScene, kind: "image", storageKey: `projects/${projectId}/scenes/${paidScene}/image/${tag}-paid-${i}.png`, source: "ai", provider: "fal", model: "x" });
  }
  const paidKept = (await db.select().from(assets).where(and(eq(assets.sceneId, paidScene), eq(assets.kind, "image")))).length;
  check("seven paid pictures of one scene all survive cleanup", paidKept === 7, String(paidKept));
  for (let i = 0; i < 7; i += 1) {
    await storage.put(`projects/${projectId}/scenes/${paidScene}/voice/${tag}-free-${i}.wav`, Buffer.from(`free ${i}`), { contentType: "audio/wav" });
    await addAsset({ projectId, sceneId: paidScene, kind: "voice", storageKey: `projects/${projectId}/scenes/${paidScene}/voice/${tag}-free-${i}.wav`, source: "ai", provider: "mock", model: "x" });
  }
  const freeKept = (await db.select().from(assets).where(and(eq(assets.sceneId, paidScene), eq(assets.kind, "voice")))).length;
  check("placeholder takes are still limited to the newest five", freeKept === 5, String(freeKept));

  workspace = (await loadWorkspace(projectId))!;
  const assetsBefore = (await db.select().from(assets).where(eq(assets.projectId, projectId))).length;
  const sceneRowsBefore = (await db.select().from(scenes).where(eq(scenes.projectId, projectId))).length;

  // Planning again adds a version and deletes nothing.
  await llmHandler(await ctx({ task: "clip_plan" }));
  workspace = (await loadWorkspace(projectId))!;
  const second = workspace.versions.find((version) => version.number === 2);
  check("planning again adds version 2 and makes it active", workspace.versions.length === 2 && second?.isActive === true && workspace.activeVersionId === second?.id);
  check("version 1 is no longer active", workspace.versions.find((version) => version.number === 1)?.isActive === false);
  check("the project now shows the new scenes only", workspace.scenes.length === second?.sceneCount && workspace.scenes.every((scene) => !firstSceneIds.includes(scene.id)));
  check("nothing was deleted: every old scene and every paid media row is still stored", (await db.select().from(scenes).where(eq(scenes.projectId, projectId))).length === sceneRowsBefore + workspace.scenes.length && (await db.select().from(assets).where(eq(assets.projectId, projectId))).length === assetsBefore);
  check("the old version's media is not part of the new version", workspace.assets.every((asset) => asset.sceneId === null || !firstSceneIds.includes(asset.sceneId)));
  check("project-level media, like the references, is shared by every version", workspace.assets.some((asset) => asset.kind === "reference" && asset.sceneId === null));
  check("the new version starts with no clips of its own", workspace.assets.filter((asset) => asset.kind === "video").length === 0);

  // A job queued on one version keeps working on it.
  const stamped = await loadJobScenes(projectId, undefined, first!.id);
  check("a job queued on version 1 loads version 1's scenes while version 2 is active", stamped.length === firstSceneIds.length && stamped.every((scene) => firstSceneIds.includes(scene.id)));
  check("a job with no version loads the active version", (await loadJobScenes(projectId)).every((scene) => !firstSceneIds.includes(scene.id)));
  const queued = await call("/voice/generate", { method: "POST", body: "{}" });
  const [queuedJob] = await db.select().from(jobs).where(and(eq(jobs.projectId, projectId), eq(jobs.type, "tts"))).orderBy(sql`created_at desc`).limit(1);
  const queuedVersion = (queuedJob?.input as { versionId?: string } | null)?.versionId;
  check("a click records the version it was made on", queuedVersion === second?.id, `${queued.status} ${queuedVersion}`);

  const sceneCountV1 = (await db.select().from(assets).where(inArray(assets.sceneId, firstSceneIds))).length;
  await clipsHandler(await ctx({ versionId: first!.id }));
  const clipsOnV1 = (await db.select().from(assets).where(and(inArray(assets.sceneId, firstSceneIds), eq(assets.kind, "video")))).length;
  const clipsOnV2 = (await db.select().from(assets).where(and(inArray(assets.sceneId, workspace.scenes.map((s) => s.id)), eq(assets.kind, "video")))).length;
  check("clips queued on version 1 are made for version 1, not the active version", clipsOnV1 > 0 && clipsOnV2 === 0 && sceneCountV1 > 0, `${clipsOnV1} ${clipsOnV2}`);

  // Switching.
  const switched = await call(`/versions/${first!.id}/activate`, { method: "POST", body: "{}" });
  const switchedWorkspace = (await switched.json()) as Awaited<ReturnType<typeof loadWorkspace>>;
  check("switching back shows version 1's scenes and media again", switched.status === 200 && switchedWorkspace!.scenes.map((s) => s.id).join() === firstSceneIds.join() && switchedWorkspace!.assets.some((asset) => asset.kind === "video"));
  check("... and marks the review and packaging out of date", (switchedWorkspace!.project.staleFlags ?? []).includes("review") && switchedWorkspace!.project.staleFlags.includes("packaging"));
  check("switching never charges anything", (await db.execute(sql`select count(*)::int as n from usage_logs where project_id = ${projectId} and cost_usd > 0`)).rows[0]?.n === 0);

  // Ownership: another person, another project's version, a made-up id.
  const strangerCookie = `cg_session=${issueSession(strangerId).token}`;
  check("another person cannot switch this project's version", (await call(`/versions/${second!.id}/activate`, { method: "POST", body: "{}" }, strangerCookie)).status === 404);
  const [other] = await db.insert(projects).values({ ownerId: userId, topic: `${tag}-other`, durationFormat: "60s", platform: "tiktok", aspectRatio: "9:16", language: "id", pipeline: "clips" }).returning();
  const [foreign] = await db.insert(scriptVersions).values({ projectId: other!.id, number: 1, source: "clip_plan" }).returning();
  check("a version of another project cannot be switched to", (await call(`/versions/${foreign!.id}/activate`, { method: "POST", body: "{}" })).status === 404 && (await getActiveVersionId(projectId)) === first!.id);
  check("a made-up version id is refused", (await call(`/versions/00000000-0000-0000-0000-000000000000/activate`, { method: "POST", body: "{}" })).status === 404);
  check("a version of another project cannot be renamed", (await call(`/versions/${foreign!.id}`, { method: "PATCH", body: JSON.stringify({ label: "mine now" }) })).status === 404);
  await db.delete(projects).where(eq(projects.id, other!.id));

  // Rename.
  const renamed = (await (await call(`/versions/${first!.id}`, { method: "PATCH", body: JSON.stringify({ label: "  The calm take  " }) })).json()) as NonNullable<Awaited<ReturnType<typeof loadWorkspace>>>;
  check("a version can be renamed, and the name is trimmed", renamed.versions.find((version) => version.id === first!.id)?.label === "The calm take");
  check("a name over 80 characters is refused", (await call(`/versions/${first!.id}`, { method: "PATCH", body: JSON.stringify({ label: "x".repeat(81) }) })).status === 400);

  // Duplicate.
  const mediaOf = async (versionScenes: string[]) => (await db.select().from(assets).where(inArray(assets.sceneId, versionScenes)));
  const copyResponse = await call(`/versions/${first!.id}/duplicate`, { method: "POST", body: "{}" });
  const copied = (await copyResponse.json()) as NonNullable<Awaited<ReturnType<typeof loadWorkspace>>>;
  const copy = copied.versions.find((version) => version.isActive);
  check("duplicating makes a new active version marked as a copy", copyResponse.status === 201 && copy?.source === "duplicate" && copy.number === 3 && copy.label === "The calm take (copy)");
  check("... with the same scenes, in the same order, under new ids", copied.scenes.length === firstSceneIds.length && copied.scenes.every((scene) => !firstSceneIds.includes(scene.id)) && copied.scenes.map((scene) => scene.narration).join("|") === renamed.scenes.map((scene) => scene.narration).join("|"));
  const originalMedia = await mediaOf(firstSceneIds);
  const copiedMedia = await mediaOf(copied.scenes.map((scene) => scene.id));
  check("... and a row for each piece of media, pointing at the same files", copiedMedia.length === originalMedia.length && copiedMedia.every((row) => originalMedia.some((o) => o.storageKey === row.storageKey)));
  check("the original version is untouched", (await mediaOf(firstSceneIds)).length === originalMedia.length && (await loadJobScenes(projectId, undefined, first!.id)).length === firstSceneIds.length);

  // Cleaning up one copy of a shared file must not delete the file the other still uses.
  const shared = copiedMedia.find((row) => row.provider === "mock");
  if (shared) {
    for (let i = 0; i < 6; i += 1) {
      await storage.put(`projects/${projectId}/${tag}-newer-${i}.wav`, Buffer.from("x"), { contentType: "audio/wav" });
      await addAsset({ projectId, sceneId: shared.sceneId, kind: shared.kind, storageKey: `projects/${projectId}/${tag}-newer-${i}.wav`, source: "ai", provider: "mock", model: "x" });
    }
    let stillThere = true;
    try { await storage.get(shared.storageKey); } catch { stillThere = false; }
    check("a shared file is kept while another version still uses it", stillThere);
  } else {
    check("a shared file is kept while another version still uses it", false, "no placeholder media to test with");
  }

  // Export progress follows the version.
  const stamp = { ...copied, lastRenderAt: new Date(Date.now() + 60_000).toISOString() };
  const exportStep = (w: typeof stamp) => computeProjectProgress(w).steps.at(-1);
  check("an export of the active version is up to date", exportStep({ ...stamp, lastRenderVersionId: copied.activeVersionId })?.state === "done");
  check("an export of another version is out of date", exportStep({ ...stamp, lastRenderVersionId: first!.id })?.state === "stale");
  check("an export from before versions existed is judged by date only", exportStep({ ...stamp, lastRenderVersionId: null })?.state === "done");

  // The plan itself is still the person's own words.
  check("every version keeps the exact dialogue", dialogueKept(dialogue, (await loadJobScenes(projectId, undefined, second!.id)).map((scene) => ({ dialogue: scene.narration }))));
} finally {
  await restore("llm", previous.llm);
  await restore("voice", previous.voice);
  await restore("clips", previous.clips);
  await restore("images", previous.images);

  if (projectId) {
    const rows = await db.select({ key: assets.storageKey }).from(assets).where(eq(assets.projectId, projectId));
    for (const row of new Set(rows.map((r) => r.key))) await storage.delete(row).catch(() => undefined);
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

console.log(failures === 0 ? "versions: all checks passed" : `versions: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
