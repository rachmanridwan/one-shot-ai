import type { JobType } from "@cg/shared";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { currentUser } from "../auth";
import { getBudgetSettings } from "../config";
import { quoteJob } from "../data/quote";
import { preflightWarnings } from "../data/preflight";
import { monthStatus } from "../data/spendLimits";
import { getProjectRow } from "../data/workspace";
import { db } from "../db/client";
import { projects } from "../db/schema";
import { enqueueJob } from "../jobs/enqueue";
import { toWireJob } from "../jobs/store";
import { spentUsd } from "../spend";

/**
 * Below this, a click never asks for confirmation. A writing step costs a fraction
 * of a cent, and asking before each one would only teach people to click through.
 */
export const MIN_CONFIRM_USD = 0.02;

const dollars = (value: number) => `$${value.toFixed(value < 0.1 ? 3 : 2)}`;

/**
 * Queues a job that may cost money, after three checks the person can see:
 *
 * - **monthly limit** (cannot be confirmed away): if the job's price is more than what
 *   is left of the month, answer 409 `monthly_limit` with the numbers;
 * - **per-video alert** (can be confirmed): if this click would take the video past the
 *   alert amount, answer 409 `confirm` with the numbers, until the request is repeated
 *   with `?confirm=1`. `&dontAskAgain=1` also stops the question for this video;
 * - **provider balance** (can be confirmed): if ElevenLabs or fal says it has less left
 *   than this job needs, the same 409 `confirm` carries the warning. "Do not ask again"
 *   never silences this one, because a short balance is news, not a habit.
 *
 * The job is stored with its price, which the spend guard holds it to while it runs.
 */
export async function enqueuePaidJob(
  c: Context,
  input: { type: JobType; projectId: string | null; data: unknown; maxAttempts: number },
): Promise<Response> {
  // Most paid work belongs to a project. A few things (sample pictures for a style) do not:
  // they have no per-video budget, so they simply ask before spending.
  const project = input.projectId ? await getProjectRow(input.projectId) : null;
  if (input.projectId && !project) return c.json({ error: "not found" }, 404);

  const user = currentUser(c);
  const quoteUsd = await quoteJob(input.projectId, input.type, input.data);

  if (quoteUsd > 0) {
    const month = await monthStatus(user.id);
    if (quoteUsd > month.remainingUsd + 1e-9) {
      const own = month.userLimitUsd - month.userSpentUsd;
      const install = month.installLimitUsd - month.installSpentUsd;
      const scope = own <= install ? "user" : "install";
      const limit = scope === "user" ? month.userLimitUsd : month.installLimitUsd;
      return c.json(
        {
          error: "monthly_limit",
          message:
            `This would cost about ${dollars(quoteUsd)} but ${scope === "user" ? "you have" : "this install has"} ` +
            `only ${dollars(month.remainingUsd)} left of ${scope === "user" ? "your" : "its"} ` +
            `${dollars(limit)} monthly limit. It resets on ${month.resetsAt.toISOString().slice(0, 10)}.` +
            (scope === "user" ? " Ask the owner to raise it." : " The owner can raise it in Settings."),
          detail: {
            scope,
            quoteUsd,
            remainingUsd: month.remainingUsd,
            limitUsd: limit,
            resetsAt: month.resetsAt.toISOString(),
          },
        },
        409,
      );
    }

    const confirmed = c.req.query("confirm") === "1";
    if (project && confirmed && c.req.query("dontAskAgain") === "1" && !project.alertDismissed) {
      await db.update(projects).set({ alertDismissed: true }).where(eq(projects.id, project.id));
    }

    if (!confirmed) {
      const alertUsd = (await getBudgetSettings()).settings.perVideoAlertUsd;
      const spent = project ? await spentUsd(project.id) : 0;
      const pastAlert = project
        ? !project.alertDismissed && quoteUsd >= MIN_CONFIRM_USD && spent + quoteUsd > alertUsd
        : false;
      // Work with no project has no budget to pass, so a real price is simply confirmed once.
      const askAnyway = !project && quoteUsd >= MIN_CONFIRM_USD;
      const warnings = await preflightWarnings(input.projectId, input.type, input.data, quoteUsd).catch(() => []);

      if (pastAlert || askAnyway || warnings.length > 0) {
        const parts = [
          pastAlert
            ? `This costs about ${dollars(quoteUsd)} and takes this video to ${dollars(spent + quoteUsd)}, past your ${dollars(alertUsd)} alert.`
            : `This costs about ${dollars(quoteUsd)}.`,
          ...warnings.map((warning) => warning.message),
        ];
        return c.json(
          {
            error: "confirm",
            message: parts.join(" "),
            detail: {
              quoteUsd,
              projectSpentUsd: spent,
              projectTotalAfterUsd: spent + quoteUsd,
              alertUsd,
              pastAlert,
              warnings,
            },
          },
          409,
        );
      }
    }
  }

  const job = await enqueueJob({
    type: input.type,
    userId: user.id,
    projectId: input.projectId,
    data: input.data,
    quoteUsd,
    maxAttempts: input.maxAttempts,
  });
  return c.json({ job: toWireJob(job) }, 202);
}
