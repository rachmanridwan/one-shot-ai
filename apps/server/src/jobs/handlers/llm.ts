import {
  FORMAT_SPECS,
  angleSetDraftSchema,
  assignBeats,
  clipPlanDraftSchema,
  clipSecondsForDialogue,
  dialogueKept,
  countWords,
  criteriaFor,
  estSecondsForNarration,
  hookSetDraftSchema,
  llmJobInputSchema,
  matchBeat,
  packagingDraftSchema,
  reviewDraftSchema,
  scriptDraftSchema,
  scriptLengthWithinSlack,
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
  markInProgress,
  loadPipelineContext,
  setStaleFlags,
} from "../../data/workspace";
import { getLlmSettings } from "../../config";
import { createVersion } from "../../data/versions";
import { estimateProductionUsd } from "../../data/costEstimate";
import { createLogger } from "../../logger";
import { resolveProjectStyles } from "../../data/styles";
import { buildCall } from "../../prompts";
import { llmProviderFor } from "../../providers";
import type { LlmCall } from "../../providers/types";
import { paidCall } from "../../spend";
import { CancelledError, throwIfCancelled, type JobHandler } from "../handler";

const log = createLogger("job:llm");

/** Extra attempts to bring a script that is clearly off its word budget back in range. */
export const MAX_SCRIPT_REWRITES = 2;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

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
  userId,
  data,
  reportProgress,
}) => {
  const { task } = llmJobInputSchema.parse(data);
  if (!projectId) throw new Error("llm jobs require a projectId");

  const startedAt = Date.now();
  const context = await loadPipelineContext(projectId, task);

  // Guard the approval gates: a script cannot be written without a hook, and a
  // review cannot be written without a script.
  const contentType = context.styles.contentType?.payload ?? null;
  if (task === "hooks" && contentType?.skipHook) {
    throw new Error("this content type has no hook step");
  }
  if (task === "hooks" && !context.angle) {
    throw new Error("select an angle before generating hooks");
  }
  if (task === "script" && !context.hook && !contentType?.skipHook) {
    throw new Error("select a hook before generating the script");
  }
  if (task === "clip_plan") {
    if (context.project.pipeline !== "clips") throw new Error("only a clips project has a clip plan");
    if (context.project.dialogue.trim().length === 0) throw new Error("write the dialogue before planning the clips");
  }
  if ((task === "review" || task === "packaging") && (context.scenes ?? []).length === 0) {
    throw new Error("generate the script before reviewing or packaging it");
  }

  await reportProgress(15);

  // Model, prices and generation settings: saved on the Settings page, else .env.
  const { settings: llmConfig } = await getLlmSettings();
  const call: LlmCall = { ...buildCall(task, context), config: llmConfig };
  const provider = llmProviderFor(llmConfig.provider);
  const estimatedUsd = provider.estimateUsd?.(call) ?? 0;

  await reportProgress(35);
  await throwIfCancelled(dbJobId);

  /**
   * Every paid call is wrapped: budget reserved before it leaves, key derived
   * from the job so a retry is the same request, usage logged when it settles.
   */
  const generate = <T>(
    parse: (raw: unknown) => T,
    options?: { call?: LlmCall; discriminator?: string },
  ) => {
    const activeCall = options?.call ?? call;
    return paidCall({
      capability: "llm",
      projectId,
      userId,
      jobId: dbJobId,
      discriminator: options?.discriminator ?? task,
      estimatedUsd: options?.call ? (provider.estimateUsd?.(activeCall) ?? 0) : estimatedUsd,
      run: (idempotencyKey) => provider.generate(activeCall, parse, { idempotencyKey }),
    });
  };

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
      const parseScript = (raw: unknown) => scriptDraftSchema.parse(raw);
      const totalWords = (draft: { scenes: { narration: string }[] }) =>
        draft.scenes.reduce((sum, scene) => sum + countWords(scene.narration), 0);

      const format = context.project.durationFormat;
      const [minWords, maxWords] = FORMAT_SPECS[format].narrationWords;
      const middle = (minWords + maxWords) / 2;

      let result = await generate(parseScript);
      usage = result.usage;
      const firstWords = totalWords(result.data);

      // Language models cannot count their own words (a 42-word script was
      // reported as ~34, a 121-143 budget came back as 207), so the length is
      // measured here. While it is clearly off, ask for a rewrite (at most twice)
      // that names every scene's real word count and how much to cut or add. Keep
      // whichever attempt lands closest to the middle of the budget.
      let bestWords = firstWords;
      let latest = result;
      let latestWords = firstWords;
      for (
        let attempt = 1;
        attempt <= MAX_SCRIPT_REWRITES && !scriptLengthWithinSlack(latestWords, format);
        attempt += 1
      ) {
        log.warn(
          `script has ${latestWords} words, budget is ${minWords}–${maxWords}; rewrite ${attempt}/${MAX_SCRIPT_REWRITES}`,
        );
        await throwIfCancelled(dbJobId);
        const perScene = latest.data.scenes
          .map((scene, i) => `Scene ${i + 1}: ${countWords(scene.narration)} words`)
          .join("\n");
        const gap = latestWords > maxWords ? latestWords - maxWords : minWords - latestWords;
        const direction = latestWords > maxWords ? "cut at least" : "add at least";
        const repairCall: LlmCall = {
          ...call,
          prompt:
            `${call.prompt}\n\nYour previous attempt was the wrong length. Real word counts, measured by a program:\n` +
            `${perScene}\nTotal: ${latestWords} words. The required total is ${minWords}–${maxWords} words ` +
            `(aim for about ${Math.round(middle)}), so ${direction} ${gap} words. ` +
            `Rewrite the whole script to fit, keeping the same hook, structure and ideas. ` +
            `Shorter sentences, fewer details per scene. Do not exceed ${maxWords} words in total.`,
        };
        try {
          const next = await generate(parseScript, {
            call: repairCall,
            discriminator: `script-repair-${attempt}`,
          });
          usage = {
            ...usage,
            units: usage.units + next.usage.units,
            costUsd: usage.costUsd + next.usage.costUsd,
          };
          latest = next;
          latestWords = totalWords(next.data);
          log.info(`rewrite ${attempt} has ${latestWords} words`);
          if (Math.abs(latestWords - middle) < Math.abs(bestWords - middle)) {
            result = next;
            bestWords = latestWords;
          }
        } catch (error) {
          if (error instanceof CancelledError) throw error;
          // The best script so far is still usable; its length shows as off-target in the UI.
          log.warn(`rewrite ${attempt} failed, keeping the best script so far: ${errorMessage(error)}`);
          break;
        }
      }
      if (!scriptLengthWithinSlack(bestWords, format)) {
        log.warn(`script still has ${bestWords} words (budget ${minWords}–${maxWords}); it will show as off-target`);
      }

      // Each scene's part of the video: the writer's label if it names a real part,
      // otherwise placed by position, so the editor can always show where a scene sits.
      const placed = contentType ? assignBeats(result.data.scenes.length, contentType.beats) : [];
      const beatNames = contentType
        ? result.data.scenes.map((scene, index) => matchBeat(scene.beat, contentType.beats) ?? placed[index] ?? null)
        : [];

      // A new script is a new version: the old one keeps its scenes and every paid picture, voice
      // and clip, and the person can go back to it.
      const rows = await db.transaction(async (tx) => {
        const version = await createVersion(tx, { projectId, source: "script" });
        return tx
        .insert(scenes)
        .values(
          result.data.scenes.map((scene, index) => ({
            projectId,
            versionId: version.id,
            order: index,
            narration: scene.narration,
            visualDesc: scene.visualDesc,
            onScreenText: scene.onScreenText,
            visualType: scene.visualType,
            beat: beatNames[index] ?? null,
            // Measured from the real words, never the model's own estimate.
            estSeconds: estSecondsForNarration(scene.narration),
          })),
        )
        .returning();
      });
      items = rows.length;

      // A new script invalidates the review and the packaging derived from it.
      await setStaleFlags(projectId, ["review", "packaging"], "add");
      await markInProgress(projectId);
      break;
    }

    case "review": {
      // The reply is checked inside the parse step, so one missing score is a billed,
      // reported failure like any other malformed reply.
      const wanted = criteriaFor(contentType, { usesChapters: FORMAT_SPECS[context.project.durationFormat].usesChapters });
      const result = await generate((raw) => {
        const draft = reviewDraftSchema.parse(raw);
        const missing = wanted.filter((key) => key !== "loopability" && typeof draft.scores[key] !== "number");
        if (missing.length > 0) throw new Error(`review is missing scores for: ${missing.join(", ")}`);
        return draft;
      });
      usage = result.usage;
      // Keep exactly the criteria asked for (loopability may legitimately be absent).
      const scores = Object.fromEntries(wanted.map((key) => [key, result.data.scores[key] ?? null]));
      // Computed from our own price settings, never taken from the model's guess.
      const costEstimateUsd = await estimateProductionUsd(projectId);
      const [row] = await db
        .insert(reviews)
        .values({
          projectId,
          scores,
          overall: result.data.overall,
          suggestions: result.data.suggestions,
          costEstimateUsd,
        })
        .returning();
      items = row ? 1 : 0;
      await setStaleFlags(projectId, ["review"], "remove");
      await markInProgress(projectId);
      break;
    }

    case "clip_plan": {
      // The words are the person's. The model may split them across clips and write prompts,
      // never change them, so a plan that does is a billed, reported failure.
      const result = await generate((raw) => {
        const draft = clipPlanDraftSchema.parse(raw);
        if (!dialogueKept(context.project.dialogue, draft.clips)) {
          throw new Error("the plan changed the dialogue: the clips must say exactly the words that were written");
        }
        return draft;
      });
      usage = result.usage;
      const maxSeconds = context.clips?.maxSeconds ?? 15;
      const rows = await db.transaction(async (tx) => {
        const version = await createVersion(tx, { projectId, source: "clip_plan" });
        return tx
        .insert(scenes)
        .values(
          result.data.clips.map((clip, index) => {
            // Sized from the words now; the real voice length replaces this once it exists.
            const seconds = clipSecondsForDialogue(clip.dialogue, context.project.language, maxSeconds);
            return {
              projectId,
              versionId: version.id,
              order: index,
              narration: clip.dialogue,
              visualDesc: "",
              clipPrompt: clip.clipPrompt,
              clipSeconds: seconds,
              estSeconds: seconds,
              visualType: "ai_video" as const,
            };
          }),
        )
        .returning();
      });
      items = rows.length;
      await markInProgress(projectId);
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
      await markInProgress(projectId);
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
