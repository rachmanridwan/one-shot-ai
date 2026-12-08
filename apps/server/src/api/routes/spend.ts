import { spendWarnings, type SpendResponse } from "@cg/shared";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { currentUser } from "../../auth";
import { getVoiceSettings } from "../../config";
import { monthStatus } from "../../data/spendLimits";
import { monthStartUtc } from "../../data/users";
import { db } from "../../db/client";
import { fetchElevenLabsQuota, fetchFalBalance } from "../../providers/usage-live";

export const spendRoutes = new Hono();

/**
 * The Spend page: this person's month against their limit, where it went, and, for
 * the owner only, what the providers themselves report.
 */
spendRoutes.get("/", async (c) => {
  const user = currentUser(c);
  const isOwner = user.role === "owner";
  const since = monthStartUtc();
  const month = await monthStatus(user.id);

  const byProvider = await db.execute<{ provider: string; spent: number }>(sql`
    select provider, sum(cost_usd)::double precision as spent
    from usage_logs
    where user_id = ${user.id} and created_at >= ${since}
    group by provider
    having sum(cost_usd) > 0
    order by spent desc
  `);

  const topProjects = await db.execute<{ id: string; topic: string; spent: number }>(sql`
    select p.id, p.topic, sum(u.cost_usd)::double precision as spent
    from usage_logs u join projects p on p.id = u.project_id
    where u.user_id = ${user.id} and u.created_at >= ${since}
    group by p.id, p.topic
    having sum(u.cost_usd) > 0
    order by spent desc
    limit 5
  `);

  // What a finished video of theirs has cost, on average, over everything recorded.
  const average = await db.execute<{ avg: number | null }>(sql`
    select avg(spent)::double precision as avg from (
      select p.id, coalesce(sum(u.cost_usd), 0) as spent
      from projects p
      join jobs j on j.project_id = p.id and j.type = 'render' and j.status = 'completed'
      left join usage_logs u on u.project_id = p.id
      where p.owner_id = ${user.id}
      group by p.id
    ) t where spent > 0
  `);
  const averageVideoCostUsd = average.rows[0]?.avg == null ? null : Number(average.rows[0].avg);
  const videosLeft =
    averageVideoCostUsd && averageVideoCostUsd > 0
      ? Math.floor(month.remainingUsd / averageVideoCostUsd)
      : null;

  const live = isOwner
    ? { elevenlabs: await fetchElevenLabsQuota(), fal: await fetchFalBalance() }
    : null;

  // How much narration a typical video of theirs speaks, for the "will voice run out" warning.
  const chars = await db.execute<{ avg: number | null }>(sql`
    select avg(total)::double precision as avg from (
      select sum(length(s.narration)) as total
      from scenes s join projects p on p.id = s.project_id
      where p.owner_id = ${user.id}
      group by p.id
    ) t where total > 0
  `);
  const creditFactor = (await getVoiceSettings()).settings.creditFactor;
  const averageChars = chars.rows[0]?.avg == null ? null : Number(chars.rows[0].avg);

  const body: SpendResponse = {
    month: {
      startsAt: month.startsAt.toISOString(),
      resetsAt: month.resetsAt.toISOString(),
      userSpentUsd: month.userSpentUsd,
      userLimitUsd: month.userLimitUsd,
      installSpentUsd: isOwner ? month.installSpentUsd : null,
      installLimitUsd: isOwner ? month.installLimitUsd : null,
      remainingUsd: month.remainingUsd,
    },
    byProvider: byProvider.rows.map((row) => ({ provider: row.provider, spentUsd: Number(row.spent) })),
    topProjects: topProjects.rows.map((row) => ({ id: row.id, topic: row.topic, spentUsd: Number(row.spent) })),
    averageVideoCostUsd,
    videosLeft,
    warnings: live
      ? spendWarnings({
          elevenlabs: live.elevenlabs,
          fal: live.fal,
          averageVideoCredits: averageChars === null ? null : averageChars * creditFactor,
          averageVideoCostUsd,
        })
      : [],
    live,
  };
  return c.json(body);
});
