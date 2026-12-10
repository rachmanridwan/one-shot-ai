import {
  computeProjectProgress,
  createProjectSchema,
  projectListDetails,
  projectStylesInputSchema,
  projectWorkflowInputSchema,
  updateProjectSchema,
  type Project,
  type ProjectCostHistory,
  type ProjectListItem,
} from "@cg/shared";
import { FORMAT_SPECS, defaultModeFor } from "@cg/shared";
import { desc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { currentUser } from "../../auth";
import { estimateProduction } from "../../data/costEstimate";
import { quoteJob } from "../../data/quote";
import { monthStatus } from "../../data/spendLimits";
import { NO_CHOICES, planProjectChoices } from "../../data/styles";
import { getProjectRow, loadWorkspace } from "../../data/workspace";
import { planProjectWorkflow } from "../../data/workflows";
import { db } from "../../db/client";
import { projects } from "../../db/schema";
import { toWireProject } from "../mappers";

export const projectRoutes = new Hono();

projectRoutes.get("/", async (c) => {
  const rows = await db
    .select()
    .from(projects)
    .where(eq(projects.ownerId, currentUser(c).id))
    .orderBy(desc(projects.updatedAt))
    .limit(100);

  // What each project has cost so far, in one query for the whole list.
  const spentRows =
    rows.length === 0
      ? []
      : (
          await db.execute<{ project_id: string; spent: number }>(sql`
            select project_id, sum(cost_usd)::double precision as spent
            from usage_logs
            where project_id in (${sql.join(rows.map((row) => sql`${row.id}`), sql`, `)})
            group by project_id
          `)
        ).rows;
  const spentBy = new Map(spentRows.map((row) => [row.project_id, Number(row.spent)]));

  // Progress is computed from what exists, exactly as the workspace stepper does,
  // so the list can never disagree with the project page. Batched so a long list
  // does not open hundreds of queries at once.
  const items: ProjectListItem[] = [];
  for (let start = 0; start < rows.length; start += 8) {
    const batch = await Promise.all(
      rows.slice(start, start + 8).map(async (row): Promise<ProjectListItem> => {
        const workspace = await loadWorkspace(row.id);
        const progress = workspace ? computeProjectProgress(workspace) : null;
        const details = workspace && progress ? projectListDetails(workspace, progress) : null;
        return {
          ...toWireProject(row),
          progress: {
            completed: progress?.completed ?? 0,
            total: progress?.steps.length ?? 12,
            nextStep: progress?.next ?? 1,
          },
          thumbnailUrl: details?.thumbnailUrl ?? null,
          excerpt: details?.excerpt ?? "",
          sceneCount: details?.sceneCount ?? 0,
          spentUsd: spentBy.get(row.id) ?? 0,
          stepStates: details?.stepStates ?? [],
        };
      }),
    );
    items.push(...batch);
  }

  return c.json({ projects: items });
});

projectRoutes.post("/", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createProjectSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  const input = parsed.data;
  const spec = FORMAT_SPECS[input.durationFormat];

  // The style choices must be ones this person can use, and the content type's
  // required extra details must be filled in.
  const plan = await planProjectChoices(
    currentUser(c),
    { ...NO_CHOICES, contentInputs: {} },
    {
      contentTypeId: input.contentTypeId,
      visualStyleId: input.visualStyleId,
      toneId: input.toneId,
      captionStyleId: input.captionStyleId,
      musicMoodId: input.musicMoodId,
      contentInputs: input.contentInputs ?? {},
    },
  );
  if (!plan.ok) return c.json({ error: "invalid", message: plan.message }, 400);

  const workflow = await planProjectWorkflow(currentUser(c), input.workflowId);
  if (!workflow.ok) return c.json({ error: "invalid", message: workflow.message }, 400);
  // A generated-clips project is made of the words someone wrote; without them there is
  // nothing to plan.
  const dialogue = (input.dialogue ?? "").trim();
  if (workflow.needsDialogue && dialogue.length === 0) {
    return c.json({ error: "invalid", message: "Write the words that will be spoken. This workflow needs them." }, 400);
  }

  const [row] = await db
    .insert(projects)
    .values({
      ownerId: currentUser(c).id,
      topic: input.topic,
      notes: input.notes ?? "",
      goal: input.goal ?? "educate",
      durationFormat: input.durationFormat,
      platform: input.platform ?? spec.defaultPlatforms[0] ?? "tiktok",
      aspectRatio: input.aspectRatio ?? spec.defaultAspectRatio,
      language: input.language ?? "id",
      mode: input.mode ?? defaultModeFor(input.durationFormat),
      ...plan.choices,
      contentInputs: plan.contentInputs,
      workflowId: workflow.workflowId,
      pipeline: workflow.pipeline,
      dialogue,
      status: "draft",
    })
    .returning();

  if (!row) return c.json({ error: "insert failed" }, 500);

  const project: Project = toWireProject(row);
  return c.json({ project }, 201);
});

/**
 * Changes a project's style choices and the values for its content type's extra
 * details. Returns the whole workspace, which now carries the resolved choices.
 */
projectRoutes.patch("/:id/styles", async (c) => {
  const parsed = projectStylesInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);

  const id = c.req.param("id");
  const project = await getProjectRow(id);
  if (!project) return c.json({ error: "not found" }, 404);

  const plan = await planProjectChoices(currentUser(c), project, parsed.data);
  if (!plan.ok) return c.json({ error: "invalid", message: plan.message }, 400);

  await db
    .update(projects)
    .set({ ...plan.choices, contentInputs: plan.contentInputs, updatedAt: new Date() })
    .where(eq(projects.id, id));
  return c.json(await loadWorkspace(id));
});

/**
 * Changes the written method a project follows (or clears it). It only affects text
 * written from now on. Returns the whole workspace.
 */
projectRoutes.patch("/:id/workflow", async (c) => {
  const parsed = projectWorkflowInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);

  const id = c.req.param("id");
  const project = await getProjectRow(id);
  if (!project) return c.json({ error: "not found" }, 404);

  const choice = await planProjectWorkflow(currentUser(c), parsed.data.workflowId);
  if (!choice.ok) return c.json({ error: "invalid", message: choice.message }, 400);

  await db
    .update(projects)
    .set({ workflowId: choice.workflowId, pipeline: choice.pipeline, updatedAt: new Date() })
    .where(eq(projects.id, id));
  return c.json(await loadWorkspace(id));
});

/**
 * Expected and worst-case cost of producing this video, from the current price
 * settings and the media that already exists.
 */
/**
 * What this video has actually cost so far, one line per job, from the usage ledger.
 */
projectRoutes.get("/:id/cost-history", async (c) => {
  const id = c.req.param("id");
  const result = await db.execute<{
    job_id: string | null;
    type: string | null;
    at: Date;
    providers: string[];
    models: string[];
    calls: number;
    cost: number;
  }>(sql`
    select u.job_id, j.type, min(u.created_at) as at,
           array_agg(distinct u.provider) as providers,
           array_agg(distinct u.model) as models,
           count(*)::int as calls,
           coalesce(sum(u.cost_usd), 0)::double precision as cost
    from usage_logs u left join jobs j on j.id = u.job_id
    where u.project_id = ${id}
    group by u.job_id, j.type
  `);
  const entries = result.rows
    .map((row) => ({
      jobId: row.job_id,
      type: row.type,
      at: new Date(row.at).toISOString(),
      providers: row.providers,
      models: row.models,
      calls: Number(row.calls),
      costUsd: Number(row.cost),
    }))
    // Newest job first; spend with no job (its job was deleted) goes last.
    .sort((a, b) => (a.jobId === null ? 1 : 0) - (b.jobId === null ? 1 : 0) || b.at.localeCompare(a.at));
  const body: ProjectCostHistory = {
    totalUsd: entries.reduce((sum, entry) => sum + entry.costUsd, 0),
    entries,
  };
  return c.json(body);
});

projectRoutes.get("/:id/cost-estimate", async (c) => {
  const id = c.req.param("id");
  const [row] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, id)).limit(1);
  if (!row) return c.json({ error: "not found" }, 404);
  return c.json(await estimateProduction(id));
});

const QUOTE_ACTIONS = {
  voice: { type: "tts" },
  visuals: { type: "image" },
  music: { type: "music" },
  motion: { type: "video" },
  clips: { type: "video" },
  reference: { type: "image" },
  angles: { type: "llm", task: "angles" },
  hooks: { type: "llm", task: "hooks" },
  script: { type: "llm", task: "script" },
  review: { type: "llm", task: "review" },
  packaging: { type: "llm", task: "packaging" },
  clip_plan: { type: "llm", task: "clip_plan" },
} as const;

/**
 * What one click would cost, for the price on a button. Same calculation as the quote
 * the job is held to, so the number on the button is the cap the job runs under.
 */
projectRoutes.get("/:id/quote", async (c) => {
  const action = c.req.query("action") as keyof typeof QUOTE_ACTIONS | undefined;
  const spec = action ? QUOTE_ACTIONS[action] : undefined;
  if (!spec) return c.json({ error: "unknown action" }, 400);

  const variants = Number(c.req.query("variants") ?? 0);
  const data =
    "task" in spec
      ? { task: spec.task }
      : spec.type === "image" && Number.isInteger(variants) && variants > 0
        ? { variants }
        : {};

  const sceneId = c.req.query("sceneId");
  const quoteData =
    action === "reference"
      ? { reference: { role: "character", prompt: "price" } }
      : action === "clips" && sceneId
        ? { sceneIds: [sceneId] }
        : data;
  const quoteUsd = await quoteJob(c.req.param("id"), spec.type, quoteData);
  const month = await monthStatus(currentUser(c).id);
  return c.json({ quoteUsd, monthRemainingUsd: month.remainingUsd });
});

projectRoutes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const [row] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, id))
    .limit(1);
  if (!row) return c.json({ error: "not found" }, 404);
  return c.json({ project: toWireProject(row) });
});

projectRoutes.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const parsed = updateProjectSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  const patch = parsed.data;
  // Changing the duration re-shapes everything downstream; the stale flags are
  // set here rather than in the UI so the rule lives in one place.
  const changesFormat =
    patch.durationFormat !== undefined || patch.aspectRatio !== undefined;

  const [row] = await db
    .update(projects)
    .set({
      ...patch,
      ...(changesFormat
        ? { staleFlags: ["review", "packaging"] as const }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(projects.id, id))
    .returning();

  if (!row) return c.json({ error: "not found" }, 404);
  return c.json({ project: toWireProject(row) });
});

projectRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await db.delete(projects).where(eq(projects.id, id));
  return c.json({ ok: true });
});
