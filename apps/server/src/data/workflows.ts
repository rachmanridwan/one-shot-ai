import {
  AVAILABLE_PIPELINES,
  parseWorkflowDocument,
  workflowStats,
  type AuthUser,
  type CreateWorkflowInput,
  type ParsedWorkflow,
  type UpdateWorkflowInput,
  type Workflow,
} from "@cg/shared";
import { MAX_WORKFLOW_CHARS } from "@cg/shared";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { getLlmSettings } from "../config";
import { db } from "../db/client";
import { workflows, type WorkflowRow } from "../db/schema";
import { llmProviderFor } from "../providers";
import type { LlmCall } from "../providers/types";

/**
 * Workflows: written methods that people upload or paste. The app ships none.
 *
 * Same sharing rule as style choices: the owner's are shared with everyone, a
 * member's are their own, and nothing is ever deleted (an archived one stays attached
 * to the projects that follow it).
 */

export function canEditWorkflow(user: AuthUser, row: Pick<WorkflowRow, "ownerId">): boolean {
  return row.ownerId === null ? user.role === "owner" : row.ownerId === user.id;
}

export function toWireWorkflow(row: WorkflowRow, user: AuthUser): Workflow {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    instructions: row.instructions,
    pipeline: row.pipeline,
    inputs: row.inputs,
    locks: row.locks,
    shared: row.ownerId === null,
    mine: row.ownerId === user.id,
    canEdit: canEditWorkflow(user, row),
    ...workflowStats(row.instructions),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const visibleTo = (user: AuthUser) =>
  and(isNull(workflows.archivedAt), or(isNull(workflows.ownerId), eq(workflows.ownerId, user.id)));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listWorkflows(user: AuthUser): Promise<Workflow[]> {
  const rows = await db
    .select()
    .from(workflows)
    .where(visibleTo(user))
    .orderBy(asc(workflows.createdAt), asc(workflows.name));
  return rows.map((row) => toWireWorkflow(row, user));
}

/** A workflow this person can see and use (not archived), or undefined. */
export async function getVisibleWorkflow(user: AuthUser, id: string): Promise<WorkflowRow | undefined> {
  if (!UUID.test(id)) return undefined;
  const [row] = await db
    .select()
    .from(workflows)
    .where(and(eq(workflows.id, id), visibleTo(user)))
    .limit(1);
  return row;
}

export type WorkflowWriteResult =
  | { ok: true; row: WorkflowRow }
  | { ok: false; reason: "not_found" | "forbidden"; message: string };

export async function createWorkflow(user: AuthUser, input: CreateWorkflowInput): Promise<WorkflowRow> {
  const [row] = await db
    .insert(workflows)
    .values({
      name: input.name,
      description: input.description,
      instructions: input.instructions,
      pipeline: input.pipeline,
      inputs: input.inputs,
      locks: input.locks,
      ownerId: user.role === "owner" ? null : user.id,
    })
    .returning();
  if (!row) throw new Error("failed to create the workflow");
  return row;
}

export async function updateWorkflow(
  user: AuthUser,
  id: string,
  patch: UpdateWorkflowInput,
): Promise<WorkflowWriteResult> {
  const existing = await getVisibleWorkflow(user, id);
  if (!existing) return { ok: false, reason: "not_found", message: "not found" };
  if (!canEditWorkflow(user, existing)) {
    return { ok: false, reason: "forbidden", message: "You can only change workflows you made. Make a copy to change this one." };
  }
  const [row] = await db
    .update(workflows)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.instructions !== undefined ? { instructions: patch.instructions } : {}),
      ...(patch.pipeline !== undefined ? { pipeline: patch.pipeline } : {}),
      ...(patch.inputs !== undefined ? { inputs: patch.inputs } : {}),
      ...(patch.locks !== undefined ? { locks: patch.locks } : {}),
      updatedAt: new Date(),
    })
    .where(eq(workflows.id, id))
    .returning();
  return row ? { ok: true, row } : { ok: false, reason: "not_found", message: "not found" };
}

export async function duplicateWorkflow(user: AuthUser, id: string): Promise<WorkflowWriteResult> {
  const source = await getVisibleWorkflow(user, id);
  if (!source) return { ok: false, reason: "not_found", message: "not found" };
  const [row] = await db
    .insert(workflows)
    .values({
      name: `${source.name} (copy)`.slice(0, 80),
      description: source.description,
      instructions: source.instructions,
      pipeline: source.pipeline,
      inputs: source.inputs,
      locks: source.locks,
      ownerId: user.role === "owner" ? null : user.id,
    })
    .returning();
  if (!row) throw new Error("failed to copy the workflow");
  return { ok: true, row };
}

export async function archiveWorkflow(user: AuthUser, id: string): Promise<WorkflowWriteResult> {
  const existing = await getVisibleWorkflow(user, id);
  if (!existing) return { ok: false, reason: "not_found", message: "not found" };
  if (!canEditWorkflow(user, existing)) {
    return { ok: false, reason: "forbidden", message: "You can only archive workflows you made." };
  }
  const [row] = await db
    .update(workflows)
    .set({ archivedAt: new Date(), updatedAt: new Date() })
    .where(eq(workflows.id, id))
    .returning();
  return row ? { ok: true, row } : { ok: false, reason: "not_found", message: "not found" };
}

// --- Reading an uploaded method ------------------------------------------------

/**
 * Turns uploaded or pasted text into a draft and says what it would cost. The text is
 * added to every writing call, so a long method makes each call a little dearer; the
 * figure is the model's own price for those extra input tokens, the same number the job
 * quote includes.
 */
export async function parseUploadedWorkflow(text: string, filename?: string): Promise<ParsedWorkflow> {
  const parsed = parseWorkflowDocument(text, filename);
  const stats = workflowStats(parsed.instructions);
  const { settings: llmConfig } = await getLlmSettings();
  const provider = llmProviderFor(llmConfig.provider);
  const probe = (system: string): LlmCall =>
    ({ task: "script", system, prompt: "", schemaName: "probe", jsonSchema: {}, config: llmConfig }) as unknown as LlmCall;
  const added = (provider.estimateUsd?.(probe(parsed.instructions)) ?? 0) - (provider.estimateUsd?.(probe("")) ?? 0);
  return {
    ...parsed,
    ...stats,
    addedUsdPerCall: Number(Math.max(0, added).toFixed(6)),
    tooLong: parsed.instructions.length > MAX_WORKFLOW_CHARS,
  };
}

// --- A project's workflow ------------------------------------------------------

/** What the writer needs from a project's workflow, or null when it has none. */
export async function loadProjectWorkflow(
  workflowId: string | null,
): Promise<{
  id: string;
  name: string;
  instructions: string;
  pipeline: WorkflowRow["pipeline"];
  locks: WorkflowRow["locks"];
  inputs: WorkflowRow["inputs"];
} | null> {
  if (!workflowId) return null;
  const [row] = await db.select().from(workflows).where(eq(workflows.id, workflowId)).limit(1);
  return row
    ? { id: row.id, name: row.name, instructions: row.instructions, pipeline: row.pipeline, locks: row.locks, inputs: row.inputs }
    : null;
}

export type WorkflowChoice =
  | { ok: true; workflowId: string | null; pipeline: WorkflowRow["pipeline"]; needsDialogue: boolean }
  | { ok: false; message: string };

/** Checks a requested workflow: one this person can see, on a pipeline that can run. */
export async function planProjectWorkflow(user: AuthUser, workflowId: string | null | undefined): Promise<WorkflowChoice> {
  if (!workflowId) return { ok: true, workflowId: null, pipeline: "narrated", needsDialogue: false };
  const row = await getVisibleWorkflow(user, workflowId);
  if (!row) return { ok: false, message: "That workflow is not available." };
  if (!AVAILABLE_PIPELINES.includes(row.pipeline)) {
    return { ok: false, message: `"${row.name}" makes generated clips, which cannot be run yet.` };
  }
  return { ok: true, workflowId: row.id, pipeline: row.pipeline, needsDialogue: row.pipeline === "clips" };
}
