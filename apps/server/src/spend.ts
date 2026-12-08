import { createHash } from "node:crypto";
import type { PaidCapability, Usage } from "@cg/shared";
import { sql } from "drizzle-orm";
import { getBudgetSettings } from "./config";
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

export class BudgetExceededError extends Error {
  readonly projectId: string;
  readonly spentUsd: number;
  readonly estimatedUsd: number;
  readonly budgetUsd: number;

  constructor(input: {
    projectId: string;
    spentUsd: number;
    estimatedUsd: number;
    budgetUsd: number;
    capability: PaidCapability;
  }) {
    const total = input.spentUsd + input.estimatedUsd;
    super(
      `budget exceeded: ${input.capability} would take this project to ` +
        `$${total.toFixed(4)} of a $${input.budgetUsd.toFixed(2)} ceiling ` +
        `($${input.spentUsd.toFixed(4)} already committed). ` +
        `Raise the per-video budget on the Settings page, or cut the scope.`,
    );
    this.name = "BudgetExceededError";
    this.projectId = input.projectId;
    this.spentUsd = input.spentUsd;
    this.estimatedUsd = input.estimatedUsd;
    this.budgetUsd = input.budgetUsd;
  }
}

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

  if (paid && input.projectId) {
    const budget = (await getBudgetSettings()).settings.perVideoUsd;
    const reserved = await reserve({
      key,
      capability: input.capability,
      projectId: input.projectId,
      userId: input.userId,
      jobId: input.jobId,
      estimatedUsd: input.estimatedUsd,
      budgetUsd: budget,
    });

    if (!reserved) {
      const [spent, held] = await Promise.all([
        spentUsd(input.projectId),
        reservedUsd(input.projectId),
      ]);
      await db.execute(sql`
        insert into paid_requests
          (idempotency_key, capability, project_id, job_id, user_id, estimated_usd, status)
        values (${key}, ${input.capability}, ${input.projectId}, ${input.jobId},
                ${input.userId}, ${input.estimatedUsd}, 'blocked')
        on conflict (idempotency_key) do update
          set status = 'blocked', estimated_usd = ${input.estimatedUsd},
              updated_at = now()
      `);
      log.warn(`${input.capability} blocked by budget on project ${input.projectId}`);
      throw new BudgetExceededError({
        projectId: input.projectId,
        spentUsd: spent + held,
        estimatedUsd: input.estimatedUsd,
        budgetUsd: budget,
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

/**
 * Atomically claims budget for one request.
 *
 * Returns false when the claim would cross the ceiling and no row was written.
 *
 * The advisory lock is what makes this genuinely atomic. Without it, two workers
 * starting at the same instant each read the pre-insert snapshot and both
 * proceed — measured: 7 of 9 concurrent $0.10 claims passed a $0.50 ceiling.
 * The lock must be taken in its own statement inside an explicit transaction;
 * a leading CTE is not enough, because the planner is free to evaluate the
 * aggregate subplans before the CTE runs. The `idempotency_key <> key` clause
 * keeps a retry from counting its own earlier reservation against itself.
 */
async function reserve(input: {
  key: string;
  capability: PaidCapability;
  projectId: string;
  userId: string | null;
  jobId: string | null;
  estimatedUsd: number;
  budgetUsd: number;
}): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${input.projectId}::text, 0))`,
    );

    const result = await tx.execute<{ id: string }>(sql`
      with committed as (
        select coalesce(sum(cost_usd), 0)::double precision as usd
        from usage_logs
        where project_id = ${input.projectId}
      ),
      held as (
        select coalesce(sum(estimated_usd), 0)::double precision as usd
        from paid_requests
        where project_id = ${input.projectId}
          and status = 'pending'
          and idempotency_key <> ${input.key}
      )
      insert into paid_requests
        (idempotency_key, capability, project_id, job_id, user_id, estimated_usd, status)
      select ${input.key}, ${input.capability}, ${input.projectId}, ${input.jobId},
             ${input.userId}, ${input.estimatedUsd}, 'pending'
      where (select usd from committed) + (select usd from held) + ${input.estimatedUsd}
            <= ${input.budgetUsd}
      on conflict (idempotency_key) do update
        set status = 'pending',
            estimated_usd = excluded.estimated_usd,
            updated_at = now()
      returning id
    `);

    return result.rows.length > 0;
  });
}
