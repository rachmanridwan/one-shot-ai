import { voiceJobInputSchema, type Usage } from "@cg/shared";
import { sql } from "drizzle-orm";
import { createApp } from "../api/app";
import { issueSession } from "../auth";
import { readSetting, voiceUsdPerCharacter, writeSetting, getVoiceSettings } from "../config";
import { estimateProduction } from "../data/costEstimate";
import { quoteJob } from "../data/quote";
import { monthStatus, spentThisMonth } from "../data/spendLimits";
import { db } from "../db/client";
import {
  cancelJob,
  completeJob,
  failJob,
  getJob,
  isCancelled,
  markJobActive,
} from "../jobs/store";
import {
  BilledFailureError,
  JOB_QUOTE_MARGIN,
  JOB_QUOTE_SLACK_USD,
  MonthlyLimitError,
  QuoteExceededError,
  idempotencyKey,
  isSpendRefusal,
  paidCall,
  paidCallOnce,
  spentUsd,
} from "../spend";

/**
 * Self-test for the spend guard.
 *
 * Money is the one thing in this app that fails silently and expensively, so the
 * guard's guarantees are checked against the real database rather than reviewed
 * by eye. Runs entirely on fake providers whose usage it supplies itself: no
 * network, no keys, no charge. Creates throwaway projects, jobs and users, and
 * removes them and their fake usage rows afterwards.
 *
 * The limits live in the real settings, so the test sets them for its own sections
 * and puts them back at the end.
 *
 *   pnpm --filter @cg/server spend:selftest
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

function usage(costUsd: number): Usage {
  return {
    provider: "selftest",
    model: "fake-v1",
    units: 1000,
    unitType: "characters",
    costUsd,
  };
}

const HUGE = 100_000; // the largest value the settings schema accepts

async function setLimits(limits: {
  alert?: number;
  user?: number;
  install?: number;
}): Promise<void> {
  await writeSetting("budget", {
    perVideoAlertUsd: limits.alert ?? 0.5,
    userMonthlyLimitUsd: limits.user ?? HUGE,
    installMonthlyLimitUsd: limits.install ?? HUGE,
  });
}

const tag = `selftest-${Date.now()}`;
const createdUserIds: string[] = [];

async function makeUser(label: string, monthlyLimitUsd: number | null = null): Promise<string> {
  const result = await db.execute<{ id: string }>(sql`
    insert into users (email, name, password_hash, role, monthly_limit_usd)
    values (${`${tag}-${label}@example.test`}, ${label}, 'x', 'member', ${monthlyLimitUsd})
    returning id
  `);
  const id = result.rows[0]?.id;
  if (!id) throw new Error("could not create a test user");
  createdUserIds.push(id);
  return id;
}

/** Scenes belong to a script version, so a test project that gets scenes needs one first. */
async function giveVersion(projectId: string): Promise<string> {
  const version = (
    await db.execute<{ id: string }>(sql`
      insert into script_versions (project_id, number, source) values (${projectId}, 1, 'script') returning id
    `)
  ).rows[0]!.id;
  await db.execute(sql`update projects set active_version_id = ${version} where id = ${projectId}`);
  return version;
}

async function makeProject(topic: string): Promise<string> {
  const result = await db.execute<{ id: string }>(sql`
    insert into projects (topic, duration_format, platform, aspect_ratio, language)
    values (${topic}, '60s', 'tiktok', '9:16', 'id')
    returning id
  `);
  const id = result.rows[0]?.id;
  if (!id) throw new Error("could not create a test project");
  return id;
}

async function makeJob(
  projectId: string,
  quoteUsd: number | null = null,
  userId: string | null = null,
): Promise<string> {
  const result = await db.execute<{ id: string }>(sql`
    insert into jobs (type, project_id, quote_usd, user_id)
    values ('tts', ${projectId}, ${quoteUsd}, ${userId}) returning id
  `);
  const id = result.rows[0]?.id;
  if (!id) throw new Error("could not create a test job");
  return id;
}

async function dropProject(projectId: string): Promise<void> {
  // Deleting a project only detaches its usage rows (project_id set null), it does not
  // remove them. These are fake costs, and they would otherwise stay in the real
  // ledger and count toward monthly spend limits, so remove them here.
  await db.execute(sql`delete from usage_logs where project_id = ${projectId}`);
  await db.execute(sql`delete from jobs where project_id = ${projectId}`);
  await db.execute(sql`delete from projects where id = ${projectId}`);
}

/** A paid call whose estimated and actual cost are both `costUsd`. */
async function call(
  projectId: string,
  costUsd: number,
  discriminator: string,
  options: { jobId?: string | null; userId?: string | null } = {},
): Promise<{ ok: boolean; error?: unknown; ran: boolean }> {
  let ran = false;
  try {
    await paidCall({
      capability: "tts",
      projectId,
      userId: options.userId ?? null,
      jobId: options.jobId ?? null,
      discriminator,
      estimatedUsd: costUsd,
      run: async () => {
        ran = true;
        return { data: null, usage: usage(costUsd) };
      },
    });
    return { ok: true, ran };
  } catch (error) {
    return { ok: false, error, ran };
  }
}

async function main(): Promise<void> {
  const previousBudget = await readSetting("budget");
  await setLimits({});
  console.log("limits set to effectively none for the sections that do not test them");

  const projectId = await makeProject(`spend selftest ${new Date().toISOString()}`);
  const otherProjectId = await makeProject(`spend selftest concurrent ${new Date().toISOString()}`);

  try {
    // 1. A free call is never blocked, even with a zero limit.
    console.log("basics");
    await setLimits({ install: 0, user: 0 });
    const free = await call(projectId, 0, "free");
    check("a free call runs even with every limit at zero", free.ok && free.ran);
    await setLimits({});

    // 2. A paid call that fits is reserved, run, and settled.
    const first = await call(projectId, 0.1, "scene-a");
    check("a paid call runs inside the limits", first.ok);
    const spent = await spentUsd(projectId);
    check("usage log written", Math.abs(spent - 0.1) < 1e-9, `spent=$${spent}`);

    const ledger = await db.execute<{ status: string; actual: number }>(sql`
      select status, coalesce(actual_usd, -1) as actual from paid_requests
      where idempotency_key = ${idempotencyKey({
        capability: "tts",
        jobId: null,
        discriminator: "scene-a",
      })}
    `);
    check(
      "ledger settled with the actual cost",
      ledger.rows[0]?.status === "succeeded" &&
        Math.abs((ledger.rows[0]?.actual ?? -1) - 0.1) < 1e-9,
      JSON.stringify(ledger.rows[0] ?? null),
    );

    // 3. A job is held to the price it was quoted.
    console.log("job quote");
    const quotedJob = await makeJob(projectId, 0.1);
    const cap = 0.1 * JOB_QUOTE_MARGIN + JOB_QUOTE_SLACK_USD;
    const q1 = await call(projectId, 0.1, "quoted-1", { jobId: quotedJob });
    check("the first call inside the quote runs", q1.ok);
    const q2 = await call(projectId, 0.1, "quoted-2", { jobId: quotedJob });
    check(
      "a call that would take the job past its quote is refused",
      !q2.ok && !q2.ran && q2.error instanceof QuoteExceededError,
      `cap=$${cap.toFixed(3)}`,
    );
    check("... and it is a spend refusal, so the worker does not retry it", isSpendRefusal(q2.error));
    check(
      "... and it says what it was priced at",
      q2.error instanceof QuoteExceededError && /priced at about \$0\.14/.test(q2.error.message),
      q2.error instanceof Error ? q2.error.message.slice(0, 80) : "",
    );
    const blockedRow = await db.execute<{ status: string }>(sql`
      select status from paid_requests where job_id = ${quotedJob} and status = 'blocked'
    `);
    check("the refusal is recorded as blocked", blockedRow.rows.length === 1);
    const q3 = await call(projectId, 0.03, "quoted-3", { jobId: quotedJob });
    check("a small call still inside the margin runs", q3.ok);
    const freshJob = await makeJob(projectId, 0.1);
    const fresh = await call(projectId, 0.1, "fresh-click", { jobId: freshJob });
    check("a deliberate new click gets a fresh quote and runs", fresh.ok);
    const unquoted = await makeJob(projectId, null);
    const many = await Promise.all([0, 1, 2, 3].map((n) => call(projectId, 0.1, `unquoted-${n}`, { jobId: unquoted })));
    check("a job with no quote has no cap", many.every((result) => result.ok));

    // 4. Keys are stable for the same work item and distinct across items.
    console.log("idempotency");
    const k = (discriminator: string, jobId: string | null = "job-1") =>
      idempotencyKey({ capability: "tts", jobId, discriminator });
    check("same job + item → same key", k("scene-a") === k("scene-a"));
    check("different item → different key", k("scene-a") !== k("scene-b"));
    check("different job → different key", k("scene-a", "job-1") !== k("scene-a", "job-2"));

    // 5. Concurrent reservations cannot collectively pass the install's monthly limit,
    // even across projects, because one lock covers them all.
    console.log("install monthly limit");
    const installNow = (await monthStatus(null)).installSpentUsd;
    await setLimits({ install: installNow + 0.5 });
    const attempts = 9;
    const results = await Promise.all(
      Array.from({ length: attempts }, (_, i) =>
        call(i % 2 === 0 ? projectId : otherProjectId, 0.1, `concurrent-${i}`),
      ),
    );
    const succeeded = results.filter((result) => result.ok).length;
    check(
      "concurrent calls across two projects stay inside the install limit",
      succeeded === 5,
      `${succeeded} of ${attempts} ran, expected exactly 5`,
    );
    check(
      "every refusal is an install monthly limit",
      results.every((r) => r.ok || (r.error instanceof MonthlyLimitError && r.error.scope === "install")),
    );
    const overshoot = (await monthStatus(null)).installSpentUsd - (installNow + 0.5);
    check("the install total did not pass its limit", overshoot <= 1e-9, `overshoot=$${overshoot}`);
    await setLimits({});

    // 6. A person's monthly limit, counted across projects and surviving deletion.
    console.log("person monthly limit");
    const maya = await makeUser("maya", 0.25);
    const noor = await makeUser("noor");
    const mayaProject = await makeProject(`spend selftest maya ${new Date().toISOString()}`);
    const mayaCalls = [
      await call(mayaProject, 0.1, "maya-1", { userId: maya }),
      await call(mayaProject, 0.1, "maya-2", { userId: maya }),
      await call(mayaProject, 0.1, "maya-3", { userId: maya }),
    ];
    check("two calls inside Maya's $0.25 run", mayaCalls[0]!.ok && mayaCalls[1]!.ok);
    check(
      "the third would pass her limit and is refused",
      !mayaCalls[2]!.ok &&
        mayaCalls[2]!.error instanceof MonthlyLimitError &&
        mayaCalls[2]!.error.scope === "user",
    );
    check(
      "... with a message that names her limit",
      mayaCalls[2]!.error instanceof Error && /\$0\.25/.test(mayaCalls[2]!.error.message),
    );
    const noorOk = await call(mayaProject, 0.1, "noor-1", { userId: noor });
    check("another person is not affected by Maya's limit", noorOk.ok);
    const secondProject = await makeProject(`spend selftest maya two ${new Date().toISOString()}`);
    const acrossProjects = await call(secondProject, 0.1, "maya-other-project", { userId: maya });
    check("her limit is counted across projects, not per project", !acrossProjects.ok);
    const exact = await call(secondProject, 0.05, "maya-exact", { userId: maya });
    check("a call that lands exactly on the limit is allowed", exact.ok);
    // Delete the project the plain way: usage rows stay (project_id becomes null).
    await db.execute(sql`delete from projects where id = ${mayaProject}`);
    const afterDelete = await call(secondProject, 0.01, "maya-after-delete", { userId: maya });
    check("deleting a project does not give the money back", !afterDelete.ok);
    check(
      "the month's spend for her is the sum of what she used",
      Math.abs((await spentThisMonth(db, maya)) - 0.25) < 1e-9,
      String(await spentThisMonth(db, maya)),
    );
    await dropProject(secondProject);

    // 7. A limit saved in settings is what is enforced, and raising it takes effect.
    console.log("saved limits");
    const wren = await makeUser("wren");
    const wrenProject = await makeProject(`spend selftest wren ${new Date().toISOString()}`);
    await setLimits({ user: 0.05 });
    const tooBig = await call(wrenProject, 0.1, "over-saved-limit", { userId: wren });
    check(
      "a call over the saved default limit is refused",
      !tooBig.ok && tooBig.error instanceof MonthlyLimitError && !tooBig.ran,
    );
    const small = await call(wrenProject, 0.04, "inside-saved-limit", { userId: wren });
    check("a call inside it runs", small.ok);
    await setLimits({ user: 5 });
    const afterRaise = await call(wrenProject, 0.1, "after-raising-limit", { userId: wren });
    check("raising the limit lets the next call through", afterRaise.ok);
    await db.execute(sql`update users set monthly_limit_usd = 0.01 where id = ${wren}`);
    const ownLimit = await call(wrenProject, 0.1, "own-limit-wins", { userId: wren });
    check("a person's own limit overrides the default", !ownLimit.ok && ownLimit.error instanceof MonthlyLimitError);
    await dropProject(wrenProject);
    await setLimits({});

    // 8. The per-video alert is a question for the route, never a refusal here.
    console.log("per-video alert");
    await setLimits({ alert: 0.01 });
    const aboveAlert = await call(projectId, 0.2, "above-alert");
    check("the guard does not refuse a call just because the video passed the alert", aboveAlert.ok);
    await setLimits({});

    // 9. A retry reuses its reservation, a failure releases its hold, and a
    // billed failure still counts.
    console.log("retries and failures");
    const retryProjectId = await makeProject(`spend selftest retry ${new Date().toISOString()}`);
    const jobId = await makeJob(retryProjectId, 0.4);
    try {
      await paidCall({
        capability: "tts",
        projectId: retryProjectId,
        userId: null,
        jobId,
        discriminator: "scene-retry",
        estimatedUsd: 0.1,
        run: async () => ({ data: null, usage: usage(0.1) }),
      });
      const pending = await db.execute<{ count: string }>(sql`
        select count(*)::text as count from paid_requests
        where project_id = ${retryProjectId} and status = 'pending'
      `);
      check("no reservation left pending after success", pending.rows[0]?.count === "0");

      const retried = await call(retryProjectId, 0.1, "scene-retry", { jobId });
      check("a retry of the same item is allowed", retried.ok);

      let threw = false;
      try {
        await paidCall({
          capability: "image",
          projectId: retryProjectId,
          userId: null,
          jobId,
          discriminator: "scene-fail",
          estimatedUsd: 0.3,
          run: async () => {
            throw new Error("provider exploded");
          },
        });
      } catch {
        threw = true;
      }
      check("a failed call surfaces its error", threw);

      const failedRow = await db.execute<{ status: string }>(sql`
        select status from paid_requests
        where project_id = ${retryProjectId}
          and status = 'failed'
          and idempotency_key like 'cg-image-%'
      `);
      check("a failed call is recorded as failed", failedRow.rows.length === 1);

      // Job is at $0.20 of a $0.51 cap. If the failed call's $0.30 hold were still
      // counted, this next $0.30 would not fit.
      const afterFailure = await call(retryProjectId, 0.3, "scene-after-failure", { jobId });
      check("the hold of a failed call is released", afterFailure.ok);
    } finally {
      await dropProject(retryProjectId);
    }

    const billedProjectId = await makeProject(`spend selftest billed ${new Date().toISOString()}`);
    try {
      let billedThrew = false;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await paidCall({
            capability: "llm",
            projectId: billedProjectId,
            userId: null,
            jobId: null,
            discriminator: `bad-json-${attempt}`,
            estimatedUsd: 0.05,
            run: async () => {
              throw new BilledFailureError("reply did not match the expected format", usage(0.04));
            },
          });
        } catch (error) {
          billedThrew = error instanceof BilledFailureError;
        }
      }
      check("a billed failure surfaces its error", billedThrew);
      const billedSpend = await spentUsd(billedProjectId);
      check(
        "billed failures are counted as spend",
        Math.abs(billedSpend - 0.12) < 1e-9,
        `spent=$${billedSpend}, expected $0.12 for three billed $0.04 failures`,
      );
      const billedRows = await db.execute<{ status: string; actual: number }>(sql`
        select status, coalesce(actual_usd, -1) as actual from paid_requests
        where project_id = ${billedProjectId}
      `);
      check(
        "billed failure ledger rows keep the actual cost",
        billedRows.rows.length === 3 &&
          billedRows.rows.every((row) => row.status === "failed" && Math.abs(row.actual - 0.04) < 1e-9),
        JSON.stringify(billedRows.rows),
      );
    } finally {
      await dropProject(billedProjectId);
    }

    // 10. A retried job skips work it already paid for, and still runs the rest.
    const onceProjectId = await makeProject(`spend selftest once ${new Date().toISOString()}`);
    try {
      const onceJobId = await makeJob(onceProjectId, 0.2);
      const ran: string[] = [];
      const attempt = (items: string[], failOn: string | null) =>
        (async () => {
          for (const item of items) {
            await paidCallOnce({
              capability: "tts",
              projectId: onceProjectId,
              userId: null,
              jobId: onceJobId,
              discriminator: item,
              estimatedUsd: 0.05,
              run: async () => {
                if (item === failOn) throw new Error("provider exploded");
                ran.push(item);
                return { data: null, usage: usage(0.05) };
              },
            });
          }
        })();

      await attempt(["scene-a", "scene-b", "scene-c"], "scene-c").catch(() => undefined);
      await attempt(["scene-a", "scene-b", "scene-c"], null);

      check(
        "a retry does not repeat finished work",
        ran.join(",") === "scene-a,scene-b,scene-c",
        `ran: ${ran.join(",")}`,
      );
      const onceSpend = await spentUsd(onceProjectId);
      check(
        "a retry pays once per item",
        Math.abs(onceSpend - 0.15) < 1e-9,
        `spent=$${onceSpend}, expected $0.15 for three items`,
      );
    } finally {
      await dropProject(onceProjectId);
    }

    // 11. Cancelling really sticks: it cannot be overwritten or restarted.
    console.log("cancel");
    const cancelProjectId = await makeProject(`spend selftest cancel ${new Date().toISOString()}`);
    try {
      const cancelJobId = await makeJob(cancelProjectId);
      check("a fresh job is not cancelled", !(await isCancelled(cancelJobId)));
      await cancelJob(cancelJobId);
      check("a cancelled job reports cancelled", await isCancelled(cancelJobId));

      await completeJob(cancelJobId, { done: true });
      await failJob(cancelJobId, "late failure");
      const afterLate = await getJob(cancelJobId);
      check(
        "completing or failing a cancelled job does not overwrite it",
        afterLate?.status === "cancelled",
        `status=${afterLate?.status}`,
      );
      const reactivated = await markJobActive(cancelJobId);
      check("a cancelled job cannot be started again", reactivated === undefined);
      await dropProject(cancelProjectId);
    } catch (error) {
      await dropProject(cancelProjectId);
      throw error;
    }

    // 12. The quote uses the same prices as the production estimate.
    console.log("quote and estimate");
    const quoteProject = await makeProject(`spend selftest quote ${new Date().toISOString()}`);
    try {
      const lines = ["Kamu bukan malas, jam biologismu sedang melawan.", "Tubuh punya ritme alami yang menentukan kapan mengantuk dan terjaga."];
      const quoteVersion = await giveVersion(quoteProject);
      for (const [index, narration] of lines.entries()) {
        await db.execute(sql`
          insert into scenes (project_id, version_id, "order", narration, visual_desc, est_seconds)
          values (${quoteProject}, ${quoteVersion}, ${index}, ${narration}, ${"a quiet bedroom at dawn"}, 4)
        `);
      }
      const { settings: voice } = await getVoiceSettings();
      const chars = lines.reduce((sum, line) => sum + line.length, 0);
      const voiceQuote = await quoteJob(quoteProject, "tts", {});
      if (voice.provider === "elevenlabs") {
        check(
          "a voice quote is characters times the saved credit price",
          Math.abs(voiceQuote - chars * voiceUsdPerCharacter(voice)) < 1e-9,
          `quote=$${voiceQuote}`,
        );
      } else {
        check("a free voice provider quotes zero", voiceQuote === 0);
      }
      check("a render is quoted as free", (await quoteJob(quoteProject, "render", {})) === 0);

      const sceneRows = await db.execute<{ id: string }>(sql`select id from scenes where project_id = ${quoteProject} order by "order"`);
      const firstOnly = await quoteJob(quoteProject, "tts", { sceneIds: [sceneRows.rows[0]!.id] });
      check("a quote covers only the scenes asked for", voiceQuote === 0 || firstOnly < voiceQuote);
      voiceJobInputSchema.parse({ sceneIds: [sceneRows.rows[0]!.id] });

      const imagesDefault = await quoteJob(quoteProject, "image", {});
      const imagesFour = await quoteJob(quoteProject, "image", { variants: 4 });
      check(
        "more picture candidates cost proportionally more",
        imagesDefault === 0 || Math.abs(imagesFour - imagesDefault * 2) < 1e-9,
        `default=$${imagesDefault} four=$${imagesFour}`,
      );

      const estimate = await estimateProduction(quoteProject);
      const redo = estimate.worstCaseUsd - estimate.expectedUsd;
      check(
        "worst case minus expected is exactly one more full voice and picture quote",
        Math.abs(redo - (voiceQuote + imagesDefault)) < 1e-3,
        `redo=$${redo} voice+images=$${voiceQuote + imagesDefault}`,
      );
    } finally {
      await dropProject(quoteProject);
    }

    // 13. The route: the per-video alert asks, the monthly limit refuses, and the job
    // is stored with its price. Run in-process, where pg-boss is not started, so the
    // job row is written but can never reach the live queue (and spends nothing).
    console.log("routes");
    const { settings: routeVoice } = await getVoiceSettings();
    const routeUser = await makeUser("route");
    const routeProject = (
      await db.execute<{ id: string }>(sql`
        insert into projects (topic, duration_format, platform, aspect_ratio, language, owner_id)
        values ('route selftest', '60s', 'tiktok', '9:16', 'id', ${routeUser}) returning id
      `)
    ).rows[0]!.id;
    try {
      const routeVersion = await giveVersion(routeProject);
      for (const [index, narration] of [0, 1, 2].map((n) => [n, "Tubuh punya ritme alami yang menentukan kapan kita mengantuk dan terjaga, jadi jam tidur yang berantakan membuat pagi terasa berat dan sulit bangun. ".repeat(2)] as const)) {
        await db.execute(sql`
          insert into scenes (project_id, version_id, "order", narration, visual_desc, est_seconds)
          values (${routeProject}, ${routeVersion}, ${index}, ${narration}, 'a quiet bedroom', 4)
        `);
      }
      const app = createApp();
      const cookie = `cg_session=${issueSession(routeUser).token}`;
      const post = (query = "") =>
        app.request(`/api/projects/${routeProject}/voice/generate${query}`, {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: "{}",
        });
      const quote = await quoteJob(routeProject, "tts", {});

      if (routeVoice.provider !== "elevenlabs" || quote < 0.02) {
        console.log("  skip  the voice provider is free here, so there is no price to ask about");
      } else {
        await setLimits({ alert: 0.01 });
        const ask = await post();
        const askBody = (await ask.json()) as { error?: string; detail?: { quoteUsd: number; alertUsd: number; projectSpentUsd: number } };
        check("past the alert, the first click is answered 409 confirm", ask.status === 409 && askBody.error === "confirm");
        check(
          "... with the price and the alert amount",
          Math.abs((askBody.detail?.quoteUsd ?? -1) - quote) < 1e-9 && askBody.detail?.alertUsd === 0.01,
          JSON.stringify(askBody.detail),
        );
        const noJobYet = await db.execute<{ n: string }>(sql`select count(*)::text as n from jobs where project_id = ${routeProject}`);
        check("nothing is queued while it waits for an answer", noJobYet.rows[0]?.n === "0");

        const confirmed = await post("?confirm=1&dontAskAgain=1");
        check("confirming gets past the question", confirmed.status !== 409, `status ${confirmed.status}`);
        const stored = await db.execute<{ quote_usd: number | null; status: string }>(sql`
          select quote_usd, status from jobs where project_id = ${routeProject} order by created_at desc limit 1
        `);
        check(
          "the job is stored with its price, which the guard holds it to",
          Math.abs(Number(stored.rows[0]?.quote_usd) - quote) < 1e-9,
          JSON.stringify(stored.rows[0]),
        );
        const dismissed = await db.execute<{ alert_dismissed: boolean }>(sql`select alert_dismissed from projects where id = ${routeProject}`);
        check("do not ask again is remembered for this video", dismissed.rows[0]?.alert_dismissed === true);
        const again = await post();
        check("... so the next click is not asked", again.status !== 409, `status ${again.status}`);

        await db.execute(sql`update projects set alert_dismissed = false where id = ${routeProject}`);
        await setLimits({ alert: 100 });
        const roomy = await post();
        check("under the alert, a click goes straight through", roomy.status !== 409, `status ${roomy.status}`);

        await setLimits({ alert: 100, user: 0.005 });
        const monthly = await post("?confirm=1");
        const monthlyBody = (await monthly.json()) as { error?: string; message?: string; detail?: { scope: string; quoteUsd: number } };
        check(
          "past the monthly limit the click is refused, and confirming cannot override it",
          monthly.status === 409 && monthlyBody.error === "monthly_limit" && monthlyBody.detail?.scope === "user",
          `status ${monthly.status} ${monthlyBody.error}`,
        );
        check(
          "... and the message says what is left and when it resets",
          /left of your/.test(monthlyBody.message ?? "") && /resets on/.test(monthlyBody.message ?? ""),
          monthlyBody.message,
        );
      }

      await setLimits({});
      const quoteRes = await app.request(`/api/projects/${routeProject}/quote?action=voice`, { headers: { cookie } });
      const quoteBody = (await quoteRes.json()) as { quoteUsd: number };
      check("the quote endpoint returns the same price as the guard's quote", quoteRes.status === 200 && Math.abs(quoteBody.quoteUsd - quote) < 1e-9);
      const badAction = await app.request(`/api/projects/${routeProject}/quote?action=nonsense`, { headers: { cookie } });
      check("an unknown quote action is a 400, not an error", badAction.status === 400);

      const spendRes = await app.request("/api/spend", { headers: { cookie } });
      const spendBody = (await spendRes.json()) as { month: { userLimitUsd: number; installLimitUsd: number | null }; live: unknown };
      check("a member can read their own spend", spendRes.status === 200 && typeof spendBody.month.userLimitUsd === "number");
      check("a member does not see the install total or the provider balances", spendBody.month.installLimitUsd === null && spendBody.live === null);

      // Cost history of one project: one line per job, from the ledger.
      const historyJobs = await db.execute<{ id: string }>(sql`
        insert into jobs (type, project_id, user_id)
        values ('tts', ${routeProject}, ${routeUser}),
               ('image', ${routeProject}, ${routeUser})
        returning id
      `);
      const [jobA, jobB] = historyJobs.rows.map((row) => row.id);
      await db.execute(sql`
        insert into usage_logs (job_id, project_id, user_id, provider, model, units, unit_type, cost_usd, created_at)
        values (${jobA}, ${routeProject}, ${routeUser}, 'elevenlabs', 'm', 100, 'characters', 0.04, now() - interval '2 hours'),
               (${jobA}, ${routeProject}, ${routeUser}, 'elevenlabs', 'm', 50, 'characters', 0.02, now() - interval '2 hours'),
               (${jobB}, ${routeProject}, ${routeUser}, 'fal', 'f', 2, 'megapixels', 0.15, now() - interval '1 hour'),
               (null, ${routeProject}, ${routeUser}, 'fal', 'f', 1, 'megapixels', 0.01, now())
      `);
      const historyRes = await app.request(`/api/projects/${routeProject}/cost-history`, { headers: { cookie } });
      const history = (await historyRes.json()) as { totalUsd: number; entries: Array<{ jobId: string | null; type: string | null; calls: number; costUsd: number; providers: string[] }> };
      check("the cost history groups spend by job, newest first", historyRes.status === 200 && history.entries.length === 3 && history.entries[0]?.jobId === jobB && history.entries[1]?.jobId === jobA);
      check("... with calls, providers and cost per job", history.entries[1]?.calls === 2 && Math.abs((history.entries[1]?.costUsd ?? 0) - 0.06) < 1e-9 && history.entries[1]?.type === "tts" && history.entries[1]?.providers.join() === "elevenlabs");
      check("... spend whose job is gone is listed last", history.entries[2]?.jobId === null);
      check("... and the total equals the ledger", Math.abs(history.totalUsd - 0.22) < 1e-9, String(history.totalUsd));
      const otherCookie = `cg_session=${issueSession(await makeUser("history-other")).token}`;
      check("another person cannot read it (404)", (await app.request(`/api/projects/${routeProject}/cost-history`, { headers: { cookie: otherCookie } })).status === 404);
    } finally {
      await setLimits({});
      await dropProject(routeProject);
    }
  } finally {
    await dropProject(projectId);
    await dropProject(otherProjectId);
    if (createdUserIds.length > 0) {
      const ids = sql.join(createdUserIds.map((id) => sql`${id}`), sql`, `);
      await db.execute(sql`delete from usage_logs where user_id in (${ids})`);
      await db.execute(sql`delete from paid_requests where user_id in (${ids})`);
      await db.execute(sql`delete from users where id in (${ids})`);
    }
    if (previousBudget === null) {
      await db.execute(sql`delete from settings where key = 'budget'`);
    } else {
      await writeSetting("budget", previousBudget);
    }
  }

  console.log(failures === 0 ? "spend guard: all checks passed" : `spend guard: ${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
