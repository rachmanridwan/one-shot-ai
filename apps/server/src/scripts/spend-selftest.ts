import type { Usage } from "@cg/shared";
import { sql } from "drizzle-orm";
import { getBudgetSettings, readSetting, writeSetting } from "../config";
import { db } from "../db/client";
import { env } from "../env";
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
  BudgetExceededError,
  idempotencyKey,
  paidCall,
  paidCallOnce,
  spentUsd,
} from "../spend";

/**
 * Self-test for the spend guard.
 *
 * Money is the one thing in this app that fails silently and expensively, so the
 * guard's guarantees are checked against the real database rather than reviewed
 * by eye. Runs entirely on fake providers whose usage it supplies itself — no
 * network, no keys, no charge. Creates throwaway projects and deletes them.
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

async function dropProject(projectId: string): Promise<void> {
  // Deleting a project only detaches its usage rows (project_id set null), it does not
  // remove them. These are fake costs, and they would otherwise stay in the real
  // ledger and count toward monthly spend limits, so remove them here.
  await db.execute(sql`delete from usage_logs where project_id = ${projectId}`);
  await db.execute(sql`delete from projects where id = ${projectId}`);
}

/** A paid call whose estimated and actual cost are both `costUsd`. */
async function call(
  projectId: string,
  costUsd: number,
  discriminator: string,
  jobId: string | null = null,
): Promise<{ ok: boolean; error?: unknown; ran: boolean }> {
  let ran = false;
  try {
    await paidCall({
      capability: "tts",
      projectId,
      userId: null,
      jobId,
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
  const budget = (await getBudgetSettings()).settings.perVideoUsd;
  console.log(`budget under test: $${budget}`);

  const projectId = await makeProject(`spend selftest ${new Date().toISOString()}`);
  const otherProjectId = await makeProject(`spend selftest concurrent ${new Date().toISOString()}`);

  try {
    // 1. A free call is never blocked, even with a zero ceiling.
    const free = await call(projectId, 0, "free");
    check("free call runs", free.ok && free.ran);

    // 2. A paid call that fits is reserved, run, and settled.
    const first = await call(projectId, 0.1, "scene-a");
    check("paid call runs inside budget", first.ok);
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

    // 3. A call that would cross the ceiling is refused before it runs.
    const over = await call(projectId, budget, "scene-b");
    const blocked = over.error instanceof BudgetExceededError;
    check("over-budget call refuses to run", !over.ok && !over.ran && blocked);

    const blockedRow = await db.execute<{ status: string }>(sql`
      select status from paid_requests where project_id = ${projectId} and status = 'blocked'
    `);
    check("refusal is recorded as blocked", blockedRow.rows.length === 1);

    check(
      "spend unchanged after refusal",
      Math.abs((await spentUsd(projectId)) - 0.1) < 1e-9,
    );

    // 4. Keys are stable for the same work item and distinct across items.
    const k = (discriminator: string, jobId: string | null = "job-1") =>
      idempotencyKey({ capability: "tts", jobId, discriminator });
    check("same job + item → same key", k("scene-a") === k("scene-a"));
    check("different item → different key", k("scene-a") !== k("scene-b"));
    check("different job → different key", k("scene-a", "job-1") !== k("scene-a", "job-2"));

    // 5. Concurrent reservations cannot collectively exceed the ceiling.
    const slots = Math.floor(budget / 0.1);
    const attempts = slots + 4;
    const results = await Promise.all(
      Array.from({ length: attempts }, (_, i) => call(otherProjectId, 0.1, `scene-${i}`)),
    );
    const succeeded = results.filter((result) => result.ok).length;
    const concurrentSpend = await spentUsd(otherProjectId);

    check(
      "concurrent spend stays under the ceiling",
      concurrentSpend <= budget + 1e-9,
      `spent=$${concurrentSpend} budget=$${budget} successes=${succeeded}/${attempts}`,
    );
    check(
      "every refusal was a budget error",
      results.every((result) => result.ok || result.error instanceof BudgetExceededError),
    );

    // 6. A retry reuses its reservation instead of reserving twice.
    const retryProjectId = await makeProject(`spend selftest retry ${new Date().toISOString()}`);
    const jobRow = await db.execute<{ id: string }>(sql`
      insert into jobs (type, project_id) values ('tts', ${retryProjectId}) returning id
    `);
    const jobId = jobRow.rows[0]?.id;
    if (!jobId) throw new Error("could not create a test job");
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

      const before = await spentUsd(retryProjectId);
      const retried = await call(retryProjectId, 0.1, "scene-retry", jobId);
      check(
        "retry of the same item is allowed (budget holds once, not twice)",
        retried.ok,
        `before=$${before}`,
      );

      // 7. A failed call releases its hold, so one provider outage cannot eat
      // the budget for the rest of the video.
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
      check("failed call is recorded as failed", failedRow.rows.length === 1);

      const afterFailure = await call(retryProjectId, 0.3, "scene-after-failure", jobId);
      check(
        "budget held by a failed call is released",
        afterFailure.ok,
        "the next $0.30 call should fit in the remaining headroom",
      );
    } finally {
      await dropProject(retryProjectId);
    }

    // 7. A call the vendor billed but whose reply was unusable still counts.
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
      check("billed failure surfaces its error", billedThrew);
      const billedSpend = await spentUsd(billedProjectId);
      check(
        "billed failures are counted against the budget",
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

    // 8. A retried job skips work it already paid for, and still runs the rest.
    const onceProjectId = await makeProject(`spend selftest once ${new Date().toISOString()}`);
    try {
      const onceJob = await db.execute<{ id: string }>(sql`
        insert into jobs (type, project_id) values ('tts', ${onceProjectId}) returning id
      `);
      const onceJobId = onceJob.rows[0]?.id;
      if (!onceJobId) throw new Error("could not create a test job");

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

      // First attempt: scenes a and b succeed, c fails.
      await attempt(["scene-a", "scene-b", "scene-c"], "scene-c").catch(() => undefined);
      // Retry of the same job: only c should run.
      await attempt(["scene-a", "scene-b", "scene-c"], null);

      check(
        "retry does not repeat finished work",
        ran.join(",") === "scene-a,scene-b,scene-c",
        `ran: ${ran.join(",")}`,
      );
      const onceSpend = await spentUsd(onceProjectId);
      check(
        "retry pays once per item",
        Math.abs(onceSpend - 0.15) < 1e-9,
        `spent=$${onceSpend}, expected $0.15 for three items`,
      );
    } finally {
      await dropProject(onceProjectId);
    }

    // 10. A per-video budget saved in the app is what the guard enforces.
    const budgetProjectId = await makeProject(`spend selftest budget ${new Date().toISOString()}`);
    const previousBudget = await readSetting("budget");
    try {
      await writeSetting("budget", { perVideoUsd: 0.05 });
      const tooBig = await call(budgetProjectId, 0.1, "over-saved-budget");
      check(
        "a call over the saved budget is refused",
        !tooBig.ok && tooBig.error instanceof BudgetExceededError && !tooBig.ran,
      );
      const small = await call(budgetProjectId, 0.04, "inside-saved-budget");
      check("a call inside the saved budget runs", small.ok);
      await writeSetting("budget", { perVideoUsd: 5 });
      const afterRaise = await call(budgetProjectId, 0.1, "after-raising-budget");
      check("raising the budget in the app lets the next call through", afterRaise.ok);
    } finally {
      if (previousBudget === null) {
        await db.execute(sql`delete from settings where key = 'budget'`);
      } else {
        await writeSetting("budget", previousBudget);
      }
      await dropProject(budgetProjectId);
    }

    // 9. Cancelling really sticks: it cannot be overwritten or restarted.
    const cancelProjectId = await makeProject(`spend selftest cancel ${new Date().toISOString()}`);
    try {
      const cancelJobRow = await db.execute<{ id: string }>(sql`
        insert into jobs (type, project_id) values ('tts', ${cancelProjectId}) returning id
      `);
      const cancelJobId = cancelJobRow.rows[0]?.id;
      if (!cancelJobId) throw new Error("could not create a test job");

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
    } finally {
      await dropProject(cancelProjectId);
    }
  } finally {
    await dropProject(projectId);
    await dropProject(otherProjectId);
  }

  console.log(failures === 0 ? "spend guard: all checks passed" : `spend guard: ${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
