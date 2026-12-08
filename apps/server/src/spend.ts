import { createHash } from "node:crypto";
import type { PaidCapability, Usage } from "@cg/shared";
import { sql } from "drizzle-orm";
import { limitsFor, spentThisMonth } from "./data/spendLimits";
import { monthStartUtc } from "./data/users";
import { db } from "./db/client";
import { env } from "./env";
import { createLogger } from "./logger";

const log = createLogger("spend");

/**
 * Spend guard.
 *
 * Three properties, in the order they matter:
 *
 * 1. **Nothing paid leaves the machine without a reservation.** The check runs
 *    before the request, against `usage_logs` (money already billed) plus
 *    in-flight reservations, so concurrency cannot sneak past the ceiling.
 * 2. **A retry is the same request.** The idempotency key is derived from the
 *    job id and the item it is working on — never from the clock — so pg-boss
 *    retrying a job reuses one ledger row instead of reserving budget twice.
 * 3. **One place writes usage.** Settling a reservation writes the usage log,
 *    so the number the guard reads and the number the UI reports cannot drift.
 */

/**
 * A call would take a job past what it was priced at before it started. The price
 * is quoted up front for each job, so a loop that keeps buying (a bug, a retry storm)
 * is cut off at its own quote, while a deliberate click gets a fresh quote.
 */
export class QuoteExceededError extends Error {
  readonly jobId: string | null;
  readonly spentOnJobUsd: number;
  readonly estimatedUsd: number;
  readonly capUsd: number;

  constructor(input: {
    jobId: string | null;
    spentOnJobUsd: number;
    estimatedUsd: number;
    capUsd: number;
    capability: PaidCapability;
  }) {
    super(
      `stopped: this job was priced at about $${input.capUsd.toFixed(2)} and has already spent ` +
        `$${input.spentOnJobUsd.toFixed(4)}, so another ${input.capability} call (about ` +
        `$${input.estimatedUsd.toFixed(4)}) would go past that. This guard stops a runaway job; ` +
        `start the step again to get a fresh price.`,
    );
    this.name = "QuoteExceededError";
    this.jobId = input.jobId;
    this.spentOnJobUsd = input.spentOnJobUsd;
    this.estimatedUsd = input.estimatedUsd;
    this.capUsd = input.capUsd;
  }
}

/** A call would take a person, or the whole install, past this month's limit. */
export class MonthlyLimitError extends Error {
  readonly scope: "user" | "install";
  readonly spentUsd: number;
  readonly estimatedUsd: number;
  readonly limitUsd: number;

  constructor(input: {
    scope: "user" | "install";
    spentUsd: number;
    estimatedUsd: number;
    limitUsd: number;
    capability: PaidCapability;
  }) {
    const resets = new Date(
      Date.UTC(monthStartUtc().getUTCFullYear(), monthStartUtc().getUTCMonth() + 1, 1),
    ).toISOString().slice(0, 10);
    super(
      input.scope === "user"
        ? `monthly limit reached: you have used $${input.spentUsd.toFixed(2)} of your ` +
            `$${input.limitUsd.toFixed(2)} this month and this ${input.capability} call (about ` +
            `$${input.estimatedUsd.toFixed(4)}) would pass it. It resets on ${resets}; ask the owner to raise it.`
        : `monthly limit reached: this install has used $${input.spentUsd.toFixed(2)} of its ` +
            `$${input.limitUsd.toFixed(2)} this month and this ${input.capability} call (about ` +
            `$${input.estimatedUsd.toFixed(4)}) would pass it. It resets on ${resets}; the owner can raise it in Settings.`,
    );
    this.name = "MonthlyLimitError";
    this.scope = input.scope;
    this.spentUsd = input.spentUsd;
    this.estimatedUsd = input.estimatedUsd;
    this.limitUsd = input.limitUsd;
  }
}

/** True for the two errors that must fail a job at once instead of being retried. */
export function isSpendRefusal(error: unknown): boolean {
  return error instanceof QuoteExceededError || error instanceof MonthlyLimitError;
}

/**
 * How far over its quote a job may go: a margin for estimates that are a little low,
 * plus a cent of slack so a very cheap job is not stopped by rounding. A few retried
 * calls fit; a loop does not.
 */
export const JOB_QUOTE_MARGIN = 1.25;
export const JOB_QUOTE_SLACK_USD = 0.01;

/**
 * A call that the vendor billed but whose result we could not use — a reply cut
 * off at the length cap, invalid JSON, output that fails validation. Providers
 * throw this instead of a plain Error once they know what was billed, so the
 * cost is recorded against the budget even though the job fails (and retries).
 */
export class BilledFailureError extends Error {
  readonly usage: Usage;

  constructor(message: string, usage: Usage, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "BilledFailureError";
    this.usage = usage;
  }
}

export interface PaidCallResult<T> {
  data: T;
  usage: Usage;
}

export interface PaidCallInput<T> {
  capability: PaidCapability;
  projectId: string | null;
  /** Whose spend this is. Null only for calls made outside any user (self-tests). */
  userId: string | null;
  jobId: string | null;
  /**
   * What this call is working on, unique within the job: `sceneId:variant`.
   * Together with jobId and capability it forms the idempotency key.
   */
  discriminator: string;
  /** Cost estimated before the call, from the provider's own price constants. */
  estimatedUsd: number;
  /** The provider call. Receives the idempotency key for vendors that accept one. */
  run: (idempotencyKey: string) => Promise<{ data: T; usage: Usage }>;
}

/** Deterministic, stable across retries and across process restarts. */
export function idempotencyKey(input: {
  capability: PaidCapability;
  jobId: string | null;
  discriminator: string;
}): string {
  const seed = `${input.jobId ?? "nojob"}:${input.capability}:${input.discriminator}`;
  const digest = createHash("sha256").update(seed).digest("hex");
  return `cg-${input.capability}-${digest.slice(0, 32)}`;
}

/**
 * True when this exact piece of work was already paid for and finished.
 * Only paid calls leave a ledger row, so a free call is never "settled" and is
 * simply run again (it costs nothing).
 */
export async function isSettled(key: string): Promise<boolean> {
  const result = await db.execute<{ status: string }>(sql`
    select status from paid_requests where idempotency_key = ${key} limit 1
  `);
  return result.rows[0]?.status === "succeeded";
}

/**
 * `paidCall` for per-item loops that a retry will re-enter. Returns null when the
 * item was already paid for and finished in an earlier attempt of the same job,
 * so a retry after a failure on scene 9 does not buy scenes 1–8 again.
 *
 * "Finished" has to include saving the result: callers do their storage and
 * database writes inside `run`, so a settled ledger row means the output exists.
 */
export async function paidCallOnce<T>(
  input: PaidCallInput<T>,
): Promise<PaidCallResult<T> | null> {
  const key = idempotencyKey({
    capability: input.capability,
    jobId: input.jobId,
    discriminator: input.discriminator,
  });
  if (await isSettled(key)) {
    log.info(`${input.capability} ${input.discriminator} already paid in an earlier attempt, skipping`);
    return null;
  }
  return paidCall(input);
}

/** Money already billed to a project. */
export async function spentUsd(projectId: string): Promise<number> {
  const result = await db.execute<{ total: number }>(sql`
    select coalesce(sum(cost_usd), 0)::double precision as total
    from usage_logs
    where project_id = ${projectId}
  `);
  return Number(result.rows[0]?.total ?? 0);
}

/** Reservations held by requests that have not settled yet. */
export async function reservedUsd(projectId: string): Promise<number> {
  const result = await db.execute<{ total: number }>(sql`
    select coalesce(sum(estimated_usd), 0)::double precision as total
    from paid_requests
    where project_id = ${projectId} and status = 'pending'
  `);
  return Number(result.rows[0]?.total ?? 0);
}

/**
 * Reserves budget and runs the call.
 *
 * The reservation is a single statement, so the sum and the insert see the same
 * snapshot: two workers racing on the last few cents cannot both win. Free
 * calls (every mock, and `say`) skip the reservation entirely and are never
 * blocked by a ceiling — the guard exists to stop money, not work.
 */
export async function paidCall<T>(input: PaidCallInput<T>): Promise<PaidCallResult<T>> {
  const key = idempotencyKey({
    capability: input.capability,
    jobId: input.jobId,
    discriminator: input.discriminator,
  });

  const paid = input.estimatedUsd > 0;

  if (paid) {
    const limits = await limitsFor(input.userId);
    const outcome = await reserve({
      key,
      capability: input.capability,
      projectId: input.projectId,
      userId: input.userId,
      jobId: input.jobId,
      estimatedUsd: input.estimatedUsd,
      ...limits,
    });

    if (!outcome.ok) {
      await db.execute(sql`
        insert into paid_requests
          (idempotency_key, capability, project_id, job_id, user_id, estimated_usd, status)
        values (${key}, ${input.capability}, ${input.projectId}, ${input.jobId},
                ${input.userId}, ${input.estimatedUsd}, 'blocked')
        on conflict (idempotency_key) do update
          set status = 'blocked', estimated_usd = ${input.estimatedUsd},
              updated_at = now()
      `);
      log.warn(`${input.capability} blocked (${outcome.reason}) for job ${input.jobId ?? "none"}`);
      if (outcome.reason === "quote") {
        throw new QuoteExceededError({
          jobId: input.jobId,
          spentOnJobUsd: outcome.spentUsd,
          estimatedUsd: input.estimatedUsd,
          capUsd: outcome.limitUsd,
          capability: input.capability,
        });
      }
      throw new MonthlyLimitError({
        scope: outcome.reason,
        spentUsd: outcome.spentUsd,
        estimatedUsd: input.estimatedUsd,
        limitUsd: outcome.limitUsd,
        capability: input.capability,
      });
    }
  }

  try {
    const { data, usage } = await input.run(key);

    // Settling must be atomic. Marking the request `succeeded` removes it from
    // the "held" total; the usage row is what "committed" counts. If those were
    // two separate statements, a concurrent reservation landing between them
    // would see the money in neither bucket and overspend the ceiling.
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        update paid_requests
           set status = 'succeeded',
               provider = ${usage.provider},
               model = ${usage.model},
               actual_usd = ${usage.costUsd},
               updated_at = now()
         where idempotency_key = ${key}
      `);

      // One usage row per call, written by the thing that made the call.
      if (input.projectId) {
        await tx.execute(sql`
          insert into usage_logs
            (job_id, project_id, user_id, provider, model, units, unit_type, cost_usd)
          values (${input.jobId}, ${input.projectId}, ${input.userId}, ${usage.provider},
                  ${usage.model}, ${usage.units}, ${usage.unitType}, ${usage.costUsd})
        `);
      }
    });

    return { data, usage };
  } catch (error) {
    if (error instanceof BilledFailureError) {
      // Billed but unusable: the money is gone, so it counts. Same atomic
      // settle as the success path, otherwise retries of a bad reply would
      // each be billed while the budget saw nothing.
      const usage = error.usage;
      await db.transaction(async (tx) => {
        await tx.execute(sql`
          update paid_requests
             set status = 'failed',
                 provider = ${usage.provider},
                 model = ${usage.model},
                 actual_usd = ${usage.costUsd},
                 updated_at = now()
           where idempotency_key = ${key}
        `);
        if (input.projectId) {
          await tx.execute(sql`
            insert into usage_logs
              (job_id, project_id, user_id, provider, model, units, unit_type, cost_usd)
            values (${input.jobId}, ${input.projectId}, ${input.userId}, ${usage.provider},
                    ${usage.model}, ${usage.units}, ${usage.unitType}, ${usage.costUsd})
          `);
        }
      });
      log.warn(
        `${input.capability} billed $${usage.costUsd.toFixed(5)} but failed: ${error.message}`,
      );
      throw error;
    }

    // A failed call releases its hold. A plain error means the provider could
    // not tell whether it was billed (network failure, HTTP error before any
    // work); the ledger keeps the estimate and flags the status.
    await db.execute(sql`
      update paid_requests
         set status = 'failed', updated_at = now()
       where idempotency_key = ${key}
    `);
    throw error;
  }
}

type ReserveOutcome =
  | { ok: true }
  | { ok: false; reason: "quote" | "user" | "install"; spentUsd: number; limitUsd: number };

/**
 * Atomically claims money for one request, or says which guard refused it.
 *
 * Three guards, checked in this order inside one transaction:
 *
 * 1. the job: what it has spent plus this call must stay within its quote plus a margin,
 *    which stops a loop (a job without a quote has no such cap);
 * 2. the person: this month's spend, within their monthly limit;
 * 3. the install: this month's spend of everyone, within the install limit.
 *
 * The advisory lock is what makes this genuinely atomic. Without it, two workers
 * starting at the same instant each read the pre-insert snapshot and both
 * proceed (measured, in the earlier per-project version: 7 of 9 concurrent $0.10
 * claims passed a $0.50 ceiling). It is one lock for everything, because the install
 * total spans projects. The lock must be taken in its own statement inside an explicit
 * transaction, so every later statement sees what the previous holder committed.
 * `excludeKey` keeps a retry from counting its own earlier reservation against itself.
 */
async function reserve(input: {
  key: string;
  capability: PaidCapability;
  projectId: string | null;
  userId: string | null;
  jobId: string | null;
  estimatedUsd: number;
  userLimitUsd: number;
  installLimitUsd: number;
}): Promise<ReserveOutcome> {
  const EPSILON = 1e-9;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('cg:spend', 0))`);

    // 1. The job's own quote.
    if (input.jobId) {
      const quoted = await tx.execute<{ quote_usd: number | null }>(
        sql`select quote_usd from jobs where id = ${input.jobId}`,
      );
      const quote = quoted.rows[0]?.quote_usd;
      if (quote !== null && quote !== undefined) {
        const cap = Number(quote) * JOB_QUOTE_MARGIN + JOB_QUOTE_SLACK_USD;
        const spent = await tx.execute<{ total: number }>(sql`
          select (
            (select coalesce(sum(cost_usd), 0) from usage_logs where job_id = ${input.jobId})
            +
            (select coalesce(sum(estimated_usd), 0) from paid_requests
              where job_id = ${input.jobId} and status = 'pending'
                and idempotency_key <> ${input.key})
          )::double precision as total
        `);
        const onJob = Number(spent.rows[0]?.total ?? 0);
        if (onJob + input.estimatedUsd > cap + EPSILON) {
          return { ok: false as const, reason: "quote" as const, spentUsd: onJob, limitUsd: cap };
        }
      }
    }

    // 2. The person's month.
    if (input.userId) {
      const userSpent = await spentThisMonth(tx, input.userId, { excludeKey: input.key });
      if (userSpent + input.estimatedUsd > input.userLimitUsd + EPSILON) {
        return { ok: false as const, reason: "user" as const, spentUsd: userSpent, limitUsd: input.userLimitUsd };
      }
    }

    // 3. The install's month.
    const installSpent = await spentThisMonth(tx, null, { excludeKey: input.key });
    if (installSpent + input.estimatedUsd > input.installLimitUsd + EPSILON) {
      return { ok: false as const, reason: "install" as const, spentUsd: installSpent, limitUsd: input.installLimitUsd };
    }

    await tx.execute(sql`
      insert into paid_requests
        (idempotency_key, capability, project_id, job_id, user_id, estimated_usd, status)
      values (${input.key}, ${input.capability}, ${input.projectId}, ${input.jobId},
              ${input.userId}, ${input.estimatedUsd}, 'pending')
      on conflict (idempotency_key) do update
        set status = 'pending',
            estimated_usd = excluded.estimated_usd,
            updated_at = now()
    `);
    return { ok: true as const };
  });
}
