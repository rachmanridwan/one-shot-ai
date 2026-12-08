import { eq, inArray } from "drizzle-orm";
import { createApp } from "../api/app";
import { issueSession, readSession } from "../auth";
import { getOwnedProjectRow } from "../data/workspace";
import { loadProjectWorkflow } from "../data/workflows";
import {
  acceptInvite,
  createInvite,
  getUserByEmail,
  inviteInfo,
  updateUser,
} from "../data/users";
import { closeDb, db } from "../db/client";
import { invites, jobs, projects, users, workflows } from "../db/schema";
import { createJobRow } from "../jobs/store";
import { burnPasswordCheck, hashPassword, verifyPasswordHash } from "../lib/password";

/**
 * Self-test for accounts: password hashing, sessions, invites, and above all that
 * one user can never see or change another user's data.
 *
 * Uses the real database and calls the app in-process (no server, no network, no
 * paid calls). Everything it creates is removed at the end. It never touches the
 * real owner account.
 *
 *   pnpm accounts:selftest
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

const tag = `selftest-${Date.now()}`;
const emailOf = (name: string) => `${tag}-${name}@example.test`;
const PASSWORD = "correct horse battery";

const app = createApp();
const JSON_HEADERS = { "content-type": "application/json" };

async function call(path: string, init: RequestInit & { cookie?: string } = {}) {
  const { cookie, ...rest } = init;
  return app.request(path, {
    ...rest,
    headers: { ...(rest.body ? JSON_HEADERS : {}), ...(cookie ? { cookie } : {}) },
  });
}

async function login(email: string, password = PASSWORD): Promise<string | null> {
  const res = await call("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (res.status !== 200) return null;
  const header = res.headers.getSetCookie().find((c) => c.startsWith("cg_session="));
  return header ? header.split(";")[0]! : null;
}

async function makeUser(name: string, role: "owner" | "member" = "member") {
  const [row] = await db
    .insert(users)
    .values({ email: emailOf(name), name, passwordHash: await hashPassword(PASSWORD), role })
    .returning();
  if (!row) throw new Error("could not create a test user");
  return row;
}

async function makeProject(ownerId: string, topic: string) {
  const [row] = await db
    .insert(projects)
    .values({
      ownerId,
      topic,
      durationFormat: "60s",
      platform: "tiktok",
      aspectRatio: "9:16",
    })
    .returning();
  if (!row) throw new Error("could not create a test project");
  return row;
}

const createdUserIds: string[] = [];
const createdProjectIds: string[] = [];
const createdWorkflowIds: string[] = [];

try {
  // --- Passwords ------------------------------------------------------------
  console.log("passwords");
  const hash = await hashPassword(PASSWORD);
  check("a hash does not contain the password", !hash.includes(PASSWORD));
  check("the right password verifies", await verifyPasswordHash(PASSWORD, hash));
  check("a wrong password does not", !(await verifyPasswordHash("wrong password", hash)));
  check("two hashes of one password differ (random salt)", hash !== (await hashPassword(PASSWORD)));
  check("a malformed stored hash is rejected, not fatal", !(await verifyPasswordHash(PASSWORD, "nonsense")));
  check("a hash with a bad cost field is rejected", !(await verifyPasswordHash(PASSWORD, "scrypt$x$8$1$aa$bb")));
  await burnPasswordCheck("anything");
  check("the dummy check used for unknown emails runs", true);

  // --- Sessions -------------------------------------------------------------
  console.log("sessions");
  const issued = issueSession("11111111-1111-4111-8111-111111111111");
  check("a session round-trips to the same user", readSession(issued.token)?.userId === "11111111-1111-4111-8111-111111111111");
  check("a tampered session is rejected", readSession(issued.token.replace(/.$/, (c) => (c === "a" ? "b" : "a"))) === null);
  check("a session with another user id inside is rejected", readSession(issued.token.replace("1111", "2222")) === null);
  check("an expired session is rejected", readSession(issueSession("u", Date.now() - 400 * 24 * 3600 * 1000).token) === null);
  check("no cookie means no session", readSession(undefined) === null);

  // --- Two users and their data --------------------------------------------
  console.log("ownership");
  const alice = await makeUser("alice");
  const bob = await makeUser("bob");
  createdUserIds.push(alice.id, bob.id);
  const aliceProject = await makeProject(alice.id, "Alice private topic");
  const bobProject = await makeProject(bob.id, "Bob private topic");
  createdProjectIds.push(aliceProject.id, bobProject.id);
  const aliceJob = await createJobRow({ type: "llm", userId: alice.id, projectId: aliceProject.id });

  check("an owner reads their own project", (await getOwnedProjectRow(alice.id, aliceProject.id))?.id === aliceProject.id);
  check("someone else gets nothing for that project", (await getOwnedProjectRow(bob.id, aliceProject.id)) === undefined);
  check("a malformed id is treated as not found, not a database error", (await getOwnedProjectRow(alice.id, "not-a-uuid")) === undefined);

  const aliceCookie = await login(alice.email);
  const bobCookie = await login(bob.email);
  check("both test users can sign in", aliceCookie !== null && bobCookie !== null);
  check("a wrong password cannot sign in", (await login(alice.email, "nope nope nope")) === null);
  check("an unknown email cannot sign in", (await login(emailOf("nobody"))) === null);
  check("email matching ignores case", (await login(alice.email.toUpperCase())) !== null);
  if (!aliceCookie || !bobCookie) throw new Error("cannot continue without sessions");

  const listAs = async (cookie: string) =>
    ((await (await call("/api/projects", { cookie })).json()) as { projects: Array<{ id: string }> }).projects;
  check("Alice sees her project", (await listAs(aliceCookie)).some((p) => p.id === aliceProject.id));
  check("Alice does not see Bob's project", !(await listAs(aliceCookie)).some((p) => p.id === bobProject.id));
  check("Bob does not see Alice's project", !(await listAs(bobCookie)).some((p) => p.id === aliceProject.id));

  const aliceUrls = [
    `/api/projects/${aliceProject.id}`,
    `/api/projects/${aliceProject.id}/workspace`,
    `/api/projects/${aliceProject.id}/cost-estimate`,
    `/api/projects/${aliceProject.id}/video-props`,
  ];
  for (const url of aliceUrls) {
    check(`Bob gets 404 for GET ${url.replace(aliceProject.id, ":id")}`, (await call(url, { cookie: bobCookie })).status === 404);
  }
  check("Bob cannot edit Alice's project", (await call(`/api/projects/${aliceProject.id}`, { method: "PATCH", cookie: bobCookie, body: JSON.stringify({ notes: "hacked" }) })).status === 404);
  check("Bob cannot start a job on Alice's project", (await call(`/api/projects/${aliceProject.id}/voice/generate`, { method: "POST", cookie: bobCookie, body: "{}" })).status === 404);
  check("Bob cannot delete Alice's project", (await call(`/api/projects/${aliceProject.id}`, { method: "DELETE", cookie: bobCookie })).status === 404);
  check("... and her project is still there", (await getOwnedProjectRow(alice.id, aliceProject.id)) !== undefined);
  check("Alice can read her own workspace", (await call(`/api/projects/${aliceProject.id}/workspace`, { cookie: aliceCookie })).status === 200);

  check("Bob gets 404 for Alice's job", (await call(`/api/jobs/${aliceJob.id}`, { cookie: bobCookie })).status === 404);
  check("Bob gets 404 on Alice's job stream", (await call(`/api/jobs/${aliceJob.id}/events`, { cookie: bobCookie })).status === 404);
  check("Bob cannot cancel Alice's job", (await call(`/api/jobs/${aliceJob.id}/cancel`, { method: "POST", cookie: bobCookie })).status === 404);
  check("Alice can read her job", (await call(`/api/jobs/${aliceJob.id}`, { cookie: aliceCookie })).status === 200);
  const bobJobs = (await (await call("/api/jobs", { cookie: bobCookie })).json()) as { jobs: Array<{ id: string }> };
  check("Bob's job list does not include Alice's", !bobJobs.jobs.some((j) => j.id === aliceJob.id));

  // --- Members cannot reach owner areas -------------------------------------
  console.log("roles");
  check("a member can read settings", (await call("/api/settings/budget", { cookie: bobCookie })).status === 200);
  check("a member cannot save settings", (await call("/api/settings/budget", { method: "PUT", cookie: bobCookie, body: JSON.stringify({ perVideoUsd: 99 }) })).status === 403);
  check("a member cannot read the cost ledger", (await call("/api/settings/cost-accuracy", { cookie: bobCookie })).status === 403);
  check("a member cannot list users", (await call("/api/users", { cookie: bobCookie })).status === 403);
  check("a member cannot create invites", (await call("/api/users/invites", { method: "POST", cookie: bobCookie, body: "{}" })).status === 403);
  check("a member cannot reach system routes", (await call("/api/system/info", { cookie: bobCookie })).status === 403);
  check("a member cannot create arbitrary jobs", (await call("/api/jobs", { method: "POST", cookie: bobCookie, body: JSON.stringify({ type: "llm", projectId: aliceProject.id }) })).status === 403);
  check("no cookie means 401", (await call("/api/projects")).status === 401);
  check("a garbage cookie means 401", (await call("/api/projects", { cookie: "cg_session=garbage.garbage" })).status === 401);

  // --- Owner administration and invites -------------------------------------
  console.log("owner and invites");
  const owner = await makeUser("owner", "owner");
  createdUserIds.push(owner.id);
  const ownerCookie = await login(owner.email);
  if (!ownerCookie) throw new Error("test owner cannot sign in");

  const list = (await (await call("/api/users", { cookie: ownerCookie })).json()) as {
    users: Array<{ id: string; email: string }>;
  };
  check("the owner can list users", list.users.some((u) => u.id === alice.id));
  check("the user list never includes password hashes", !JSON.stringify(list).includes("scrypt$"));

  const invite = (await (await call("/api/users/invites", { method: "POST", cookie: ownerCookie, body: JSON.stringify({ role: "member" }) })).json()) as {
    token: string;
    path: string;
  };
  check("an invite link is created", invite.path === `/invite/${invite.token}`);
  const [stored] = await db.select().from(invites).where(eq(invites.createdBy, owner.id)).limit(1);
  check("only a hash of the token is stored", stored !== undefined && stored.tokenHash !== invite.token && !JSON.stringify(stored).includes(invite.token));
  check("a new invite is valid", (await inviteInfo(invite.token)).valid);
  check("an unknown token is not valid", !(await inviteInfo("not-a-real-token")).valid);

  const taken = await acceptInvite(invite.token, { name: "Dup", email: alice.email, password: PASSWORD });
  check("an email that already has an account is refused", !taken.ok && taken.reason === "email_taken");
  check("... and that does not use up the invite", (await inviteInfo(invite.token)).valid);

  const accept = await call(`/api/auth/invite/${invite.token}/accept`, {
    method: "POST",
    body: JSON.stringify({ name: "Carol", email: emailOf("carol"), password: PASSWORD }),
  });
  check("accepting an invite creates the account and signs in", accept.status === 201 && accept.headers.getSetCookie().some((c) => c.startsWith("cg_session=")));
  const carol = await getUserByEmail(emailOf("carol"));
  if (carol) createdUserIds.push(carol.id);
  check("the new user is a member", carol?.role === "member");
  check("the same link cannot be used twice", (await call(`/api/auth/invite/${invite.token}/accept`, { method: "POST", body: JSON.stringify({ name: "Eve", email: emailOf("eve"), password: PASSWORD }) })).status === 410);
  check("a too-short password is rejected", (await call(`/api/auth/invite/${invite.token}/accept`, { method: "POST", body: JSON.stringify({ name: "Eve", email: emailOf("eve"), password: "short" }) })).status === 400);

  const [expired] = await db
    .insert(invites)
    .values({ tokenHash: "expired-" + tag, role: "member", expiresAt: new Date(Date.now() - 1000) })
    .returning();
  check("an expired invite is not valid", expired !== undefined && !(await inviteInfo("expired-" + tag)).valid);

  const revokeInvite = (await (await call("/api/users/invites", { method: "POST", cookie: ownerCookie, body: "{}" })).json()) as { id: string; token: string };
  check("an invite can be revoked", (await call(`/api/users/invites/${revokeInvite.id}`, { method: "DELETE", cookie: ownerCookie })).status === 200);
  check("a revoked invite is not valid", !(await inviteInfo(revokeInvite.token)).valid);

  // --- Admin changes --------------------------------------------------------
  console.log("admin changes");
  const limited = await updateUser(alice.id, { monthlyLimitUsd: 5 });
  check("a monthly limit can be set", limited.ok && limited.user.monthlyLimitUsd === 5);
  const reset = await updateUser(alice.id, { monthlyLimitUsd: null });
  check("... and cleared back to the default", reset.ok && reset.user.monthlyLimitUsd === null);
  check("an unknown user is reported as not found", (await updateUser("22222222-2222-4222-8222-222222222222", { disabled: true })).ok === false);

  const disabled = await updateUser(bob.id, { disabled: true });
  check("a user can be disabled", disabled.ok && disabled.user.disabledAt !== null);
  check("a disabled user's existing session stops working at once", (await call("/api/projects", { cookie: bobCookie })).status === 401);
  check("a disabled user cannot sign in again", (await login(bob.email)) === null);
  await updateUser(bob.id, { disabled: false });
  check("an enabled user can sign in again", (await login(bob.email)) !== null);

  // --- Workflows ------------------------------------------------------------
  console.log("workflows");
  const SECRET = `unique-method-text-${tag}`;
  const post = (path: string, cookie: string, body: unknown) =>
    call(path, { method: "POST", cookie, body: JSON.stringify(body) });
  const listWorkflowsAs = async (cookie: string) =>
    ((await (await call("/api/workflows", { cookie })).json()) as { workflows: Array<{ id: string; name: string; canEdit: boolean; mine: boolean; shared: boolean }> }).workflows;

  const sharedRes = await post("/api/workflows", ownerCookie, { name: `${tag} shared`, instructions: SECRET });
  const shared = ((await sharedRes.json()) as { workflow: { id: string; shared: boolean } }).workflow;
  createdWorkflowIds.push(shared.id);
  check("the owner can add a workflow, and it is shared", sharedRes.status === 201 && shared.shared === true);
  check("a member sees the owner's workflow but cannot edit it", (await listWorkflowsAs(bobCookie)).some((w) => w.id === shared.id && !w.canEdit));
  check("a member cannot change the owner's workflow", (await call(`/api/workflows/${shared.id}`, { method: "PATCH", cookie: bobCookie, body: JSON.stringify({ name: "hacked" }) })).status === 403);
  check("a member cannot archive the owner's workflow", (await call(`/api/workflows/${shared.id}`, { method: "DELETE", cookie: bobCookie })).status === 403);

  const copyRes = await call(`/api/workflows/${shared.id}/duplicate`, { method: "POST", cookie: bobCookie });
  const copy = ((await copyRes.json()) as { workflow: { id: string; mine: boolean; canEdit: boolean; name: string } }).workflow;
  createdWorkflowIds.push(copy.id);
  check("a member can copy it, and the copy is theirs to edit", copyRes.status === 201 && copy.mine && copy.canEdit && copy.name.endsWith("(copy)"));
  check("a member's copy is private: another member does not see it", !(await listWorkflowsAs(aliceCookie)).some((w) => w.id === copy.id));
  check("... and neither does the owner", !(await listWorkflowsAs(ownerCookie)).some((w) => w.id === copy.id));
  check("another member cannot copy or change it either (404)", (await call(`/api/workflows/${copy.id}/duplicate`, { method: "POST", cookie: aliceCookie })).status === 404 && (await call(`/api/workflows/${copy.id}`, { method: "PATCH", cookie: aliceCookie, body: JSON.stringify({ name: "x" }) })).status === 404);
  check("the maker can edit their copy", (await call(`/api/workflows/${copy.id}`, { method: "PATCH", cookie: bobCookie, body: JSON.stringify({ name: "Bob's method" }) })).status === 200);

  check("an empty method is refused with a message", await (async () => {
    const res = await post("/api/workflows", bobCookie, { name: "Empty", instructions: "   " });
    const body = (await res.json()) as { message?: string };
    return res.status === 400 && typeof body.message === "string" && body.message.length > 0;
  })());
  const parsedRes = await post("/api/workflows/parse", bobCookie, { text: "---\nname: From file\n---\nDo the thing.", filename: "x.md" });
  const parsedBody = (await parsedRes.json()) as { name: string; instructions: string; chars: number; approxTokens: number; addedUsdPerCall: number; tooLong: boolean };
  check("an uploaded file is read into a draft with its size and cost", parsedRes.status === 200 && parsedBody.name === "From file" && parsedBody.instructions === "Do the thing." && parsedBody.chars === 13 && parsedBody.addedUsdPerCall >= 0 && !parsedBody.tooLong);
  check("an empty upload is refused", (await post("/api/workflows/parse", bobCookie, { text: "  " })).status === 400);

  // A project follows a workflow.
  const withWorkflow = await post("/api/projects", bobCookie, { topic: `${tag} follows`, durationFormat: "60s", workflowId: shared.id });
  const followed = ((await withWorkflow.json()) as { project: { id: string; workflowId: string | null; pipeline: string } }).project;
  if (followed?.id) createdProjectIds.push(followed.id);
  check("a project can follow a shared workflow", withWorkflow.status === 201 && followed.workflowId === shared.id && followed.pipeline === "narrated");
  const workspaceText = await (await call(`/api/projects/${followed.id}/workspace`, { cookie: bobCookie })).text();
  check("the workspace names the workflow but never carries its text", workspaceText.includes(`${tag} shared`) && !workspaceText.includes(SECRET));
  check("another member's private workflow cannot be used", (await post("/api/projects", aliceCookie, { topic: `${tag} nope`, durationFormat: "60s", workflowId: copy.id })).status === 400);
  check("an unknown workflow id is refused", (await post("/api/projects", bobCookie, { topic: `${tag} nope`, durationFormat: "60s", workflowId: "33333333-3333-4333-8333-333333333333" })).status === 400);

  const clipsRes = await post("/api/workflows", ownerCookie, { name: `${tag} clips`, instructions: "Make clips.", pipeline: "clips" });
  const clips = ((await clipsRes.json()) as { workflow: { id: string } }).workflow;
  createdWorkflowIds.push(clips.id);
  const clipsProject = await post("/api/projects", ownerCookie, { topic: `${tag} clips`, durationFormat: "60s", workflowId: clips.id });
  const clipsRefusal = (await clipsProject.clone().json()) as { message?: string };
  check("a clips project needs its words: without them it is refused with a reason", clipsRes.status === 201 && clipsProject.status === 400 && /words/i.test(clipsRefusal.message ?? ""));
  const withWords = await post("/api/projects", ownerCookie, { topic: `${tag} clips words`, durationFormat: "60s", workflowId: clips.id, dialogue: "Satu dua tiga. Ya udah." });
  const wordsBody = (await withWords.json()) as { project?: { id: string; pipeline: string; dialogue: string } };
  if (wordsBody.project?.id) createdProjectIds.push(wordsBody.project.id);
  check("... with them it is made as a clips project that keeps the words", withWords.status === 201 && wordsBody.project?.pipeline === "clips" && wordsBody.project.dialogue === "Satu dua tiga. Ya udah.");
  const narratedWords = await post("/api/projects", ownerCookie, { topic: `${tag} narrated`, durationFormat: "60s", dialogue: "ignored" });
  const narratedBody = (await narratedWords.json()) as { project?: { id: string; pipeline: string } };
  if (narratedBody.project?.id) createdProjectIds.push(narratedBody.project.id);
  check("a project with no workflow stays narrated", narratedWords.status === 201 && narratedBody.project?.pipeline === "narrated");

  const cleared = await call(`/api/projects/${followed.id}/workflow`, { method: "PATCH", cookie: bobCookie, body: JSON.stringify({ workflowId: null }) });
  check("a project's workflow can be cleared", cleared.status === 200 && ((await cleared.json()) as { workflow: unknown }).workflow === null);
  const reattached = await call(`/api/projects/${followed.id}/workflow`, { method: "PATCH", cookie: bobCookie, body: JSON.stringify({ workflowId: shared.id }) });
  check("... and set again", reattached.status === 200 && ((await reattached.json()) as { workflow: { id: string } | null }).workflow?.id === shared.id);
  check("another user cannot change a project's workflow (404)", (await call(`/api/projects/${followed.id}/workflow`, { method: "PATCH", cookie: aliceCookie, body: JSON.stringify({ workflowId: null }) })).status === 404);

  check("the owner can archive a workflow", (await call(`/api/workflows/${shared.id}`, { method: "DELETE", cookie: ownerCookie })).status === 200);
  check("an archived workflow leaves the lists", !(await listWorkflowsAs(bobCookie)).some((w) => w.id === shared.id));
  check("... but a project that follows it keeps it", (await loadProjectWorkflow(shared.id))?.instructions === SECRET);
} finally {
  // Remove everything created here, children first.
  if (createdProjectIds.length > 0) {
    await db.delete(jobs).where(inArray(jobs.projectId, createdProjectIds));
    await db.delete(projects).where(inArray(projects.id, createdProjectIds));
  }
  if (createdWorkflowIds.length > 0) await db.delete(workflows).where(inArray(workflows.id, createdWorkflowIds));
  await db.delete(invites).where(eq(invites.tokenHash, "expired-" + tag));
  if (createdUserIds.length > 0) {
    await db.delete(invites).where(inArray(invites.createdBy, createdUserIds));
    await db.delete(users).where(inArray(users.id, createdUserIds));
  }
  await closeDb();
}

console.log(failures === 0 ? "accounts: all checks passed" : `accounts: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
