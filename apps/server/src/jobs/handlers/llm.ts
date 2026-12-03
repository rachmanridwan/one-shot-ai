import {
  angleSetDraftSchema,
  hookSetDraftSchema,
  llmJobInputSchema,
  packagingDraftSchema,
  reviewDraftSchema,
  scriptDraftSchema,
  type LlmJobOutput,
  type Usage,
} from "@cg/shared";
import { eq } from "drizzle-orm";
import { db } from "../../db/client";
import {
  angles,
  hooks,
  packaging,
  reviews,
  scenes,
} from "../../db/schema";
import {
  advanceStep,
  loadPipelineContext,
  setStaleFlags,
} from "../../data/workspace";
import { estimateProductionUsd } from "../../data/costEstimate";
import { createLogger } from "../../logger";
import { buildCall } from "../../prompts";
import { llmProvider } from "../../providers";
import { paidCall } from "../../spend";
import { throwIfCancelled, type JobHandler } from "../handler";

const log = createLogger("job:llm");

/**
 * Steps 2–6, one handler.
 *
 * The shape is identical for every task: load the project and its upstream
 * selections, build the prompt, call the provider, validate the draft against
 * the shared schema, then replace the persisted output for that step. A failure
 * at any point leaves the previous output intact because nothing is written
 * until the draft has parsed.
 */
export const llmHandler: JobHandler = async ({
  dbJobId,
  projectId,
  data,
  reportProgress,
}) => {
  const { task } = llmJobInputSchema.parse(data);
  if (!projectId) throw new Error("llm jobs require a projectId");

  const startedAt = Date.now();
  const context = await loadPipelineContext(projectId, task);

  // Guard the approval gates: a script cannot be written without a hook, and a
  // review cannot be written without a script.
  if (task === "hooks" && !context.angle) {
    throw new Error("select an angle before generating hooks");
  }
  if (task === "script" && !context.hook) {
    throw new Error("select a hook before generating the script");
  }
  if ((task === "review" || task === "packaging") && (context.scenes ?? []).length === 0) {
    throw new Error("generate the script before reviewing or packaging it");
  }

  await reportProgress(15);

  const call = buildCall(task, context);
  const provider = llmProvider();
  const estimatedUsd = provider.estimateUsd?.(call) ?? 0;

  await reportProgress(35);
  await throwIfCancelled(dbJobId);

  /**
   * Every paid call is wrapped: budget reserved before it leaves, key derived
   * from the job so a retry is the same request, usage logged when it settles.
   */
  const generate = <T>(parse: (raw: unknown) => T) =>
    paidCall({
      capability: "llm",
      projectId,
      jobId: dbJobId,
      discriminator: task,
      estimatedUsd,
      run: (idempotencyKey) => provider.generate(call, parse, { idempotencyKey }),
    });

  let items = 0;
  let usage: Usage;

  switch (task) {
    case "angles": {
      const result = await generate((raw) => angleSetDraftSchema.parse(raw));
      usage = result.usage;
      await db.delete(angles).where(eq(angles.projectId, projectId));
      const rows = await db
        .insert(angles)
        .values(
          result.data.angles.map((angle) => ({
            projectId,
            text: angle.text,
            rationale: angle.rationale || null,
          })),
        )
        .returning();
      items = rows.length;
      break;
    }

    case "hooks": {
      const result = await generate((raw) => hookSetDraftSchema.parse(raw));
      usage = result.usage;
      await db.delete(hooks).where(eq(hooks.projectId, projectId));
      const rows = await db
        .insert(hooks)
        .values(
          result.data.hooks.map((hook) => ({
            projectId,
            angleId: context.angle?.id ?? null,
            spokenLine: hook.spokenLine,
            visualIdea: hook.visualIdea,
            onScreenText: hook.onScreenText,
          })),
        )
        .returning();
      items = rows.length;
      break;
    }

    case "script": {
      const result = await generate((raw) => scriptDraftSchema.parse(raw));
      usage = result.usage;

      await db.delete(scenes).where(eq(scenes.projectId, projectId));
      const rows = await db
        .insert(scenes)
        .values(
          result.data.scenes.map((scene, index) => ({
            projectId,
            order: index,
            narration: scene.narration,
            visualDesc: scene.visualDesc,
            onScreenText: scene.onScreenText,
            visualType: scene.visualType,
            estSeconds: scene.estSeconds,
          })),
        )
        .returning();
      items = rows.length;

      // A new script invalidates the review and the packaging derived from it.
      await setStaleFlags(projectId, ["review", "packaging"], "add");
      await advanceStep(projectId, 4);
      break;
    }

    case "review": {
      const result = await generate((raw) => reviewDraftSchema.parse(raw));
      usage = result.usage;
      // Computed from our own price settings, never taken from the model's guess.
      const costEstimateUsd = await estimateProductionUsd(projectId, context);
      const [row] = await db
        .insert(reviews)
        .values({
          projectId,
          scores: result.data.scores,
          overall: result.data.overall,
          suggestions: result.data.suggestions,
          costEstimateUsd,
        })
        .returning();
      items = row ? 1 : 0;
      await setStaleFlags(projectId, ["review"], "remove");
      await advanceStep(projectId, 5);
      break;
    }

    case "packaging": {
      const result = await generate((raw) => packagingDraftSchema.parse(raw));
      usage = result.usage;
      const [row] = await db
        .insert(packaging)
        .values({
          projectId,
          titleOptions: result.data.titleOptions,
          thumbnailConcept: result.data.thumbnailConcept,
          caption: result.data.caption,
          hashtags: result.data.hashtags,
        })
        .onConflictDoUpdate({
          target: packaging.projectId,
          set: {
            titleOptions: result.data.titleOptions,
            thumbnailConcept: result.data.thumbnailConcept,
            caption: result.data.caption,
            hashtags: result.data.hashtags,
            updatedAt: new Date(),
          },
        })
        .returning();
      items = row ? 1 : 0;
      await setStaleFlags(projectId, ["packaging"], "remove");
      await advanceStep(projectId, 6);
      break;
    }
  }

  // The usage row was written by paidCall when the request settled.

  await reportProgress(100);

  const output: LlmJobOutput = {
    task,
    provider: usage.provider,
    model: usage.model,
    items,
    tokens: usage.units,
    costUsd: usage.costUsd,
    durationMs: Date.now() - startedAt,
  };

  log.info(`${task}: ${items} items via ${usage.provider} in ${output.durationMs}ms`);
  return output;
};
