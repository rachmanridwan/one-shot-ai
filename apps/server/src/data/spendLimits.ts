import { sql } from "drizzle-orm";
import { getBudgetSettings } from "../config";
import { db } from "../db/client";
import { monthStartUtc } from "./users";

/**
 * Monthly spend: what has been spent this calendar month (UTC), per person and for the
 * whole install, and what each is allowed.
 *
 * "Spent" is recorded usage plus requests still in flight, so a limit cannot be passed
 * by starting several things at once. Counted from `usage_logs` by date, not by
 * project, so deleting a project never gives the money back.
 */

/** Anything with `execute`: the database itself, or a transaction on it. */
type Executor = Pick<typeof db, "execute">;

export async function spentThisMonth(
  exec: Executor,
  userId: string | null,
  options: { excludeKey?: string; now?: Date } = {},
): Promise<number> {
  const since = monthStartUtc(options.now);
  const userFilterUsage = userId ? sql`and user_id = ${userId}` : sql``;
  const userFilterPending = userId ? sql`and user_id = ${userId}` : sql``;
  // A retry must not count its own earlier hold against itself.
  const exclude = options.excludeKey ? sql`and idempotency_key <> ${options.excludeKey}` : sql``;

  const result = await exec.execute<{ total: number }>(sql`
    select (
      (select coalesce(sum(cost_usd), 0) from usage_logs
        where created_at >= ${since} ${userFilterUsage})
      +
      (select coalesce(sum(estimated_usd), 0) from paid_requests
        where status = 'pending' and created_at >= ${since} ${userFilterPending} ${exclude})
    )::double precision as total
  `);
  return Number(result.rows[0]?.total ?? 0);
}

export interface Limits {
  userLimitUsd: number;
  installLimitUsd: number;
}

/** A person's own limit if the owner set one, else the install default. */
export async function limitsFor(userId: string | null): Promise<Limits> {
  const { settings } = await getBudgetSettings();
  let userLimitUsd = settings.userMonthlyLimitUsd;
  if (userId) {
    const row = await db.execute<{ monthly_limit_usd: number | null }>(
      sql`select monthly_limit_usd from users where id = ${userId}`,
    );
    const own = row.rows[0]?.monthly_limit_usd;
    if (own !== null && own !== undefined) userLimitUsd = Number(own);
  }
  return { userLimitUsd, installLimitUsd: settings.installMonthlyLimitUsd };
}

export interface MonthStatus extends Limits {
  startsAt: Date;
  resetsAt: Date;
  userSpentUsd: number;
  installSpentUsd: number;
  /** What this person can still spend this month: the tighter of their limit and the install's. */
  remainingUsd: number;
}

export async function monthStatus(userId: string | null, now: Date = new Date()): Promise<MonthStatus> {
  const startsAt = monthStartUtc(now);
  const resetsAt = new Date(Date.UTC(startsAt.getUTCFullYear(), startsAt.getUTCMonth() + 1, 1));
  const limits = await limitsFor(userId);
  const [userSpentUsd, installSpentUsd] = await Promise.all([
    userId ? spentThisMonth(db, userId, { now }) : Promise.resolve(0),
    spentThisMonth(db, null, { now }),
  ]);
  const remainingUsd = Math.max(
    0,
    Math.min(
      userId ? limits.userLimitUsd - userSpentUsd : Number.POSITIVE_INFINITY,
      limits.installLimitUsd - installSpentUsd,
    ),
  );
  return { ...limits, startsAt, resetsAt, userSpentUsd, installSpentUsd, remainingUsd };
}
