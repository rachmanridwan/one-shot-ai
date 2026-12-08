import { z } from "zod";
import { CAPTION_STYLES } from "./enums";

/**
 * Workflows.
 *
 * A workflow is a written method that a person uploads or pastes: instructions for how
 * a particular kind of video is made. The app ships none. It stores the text, prepends
 * it to what the writer is told, and keeps its own output rules last so the answer is
 * still checked. Nothing in this file knows what any particular workflow says.
 */

/** Long enough for a detailed method, short enough to keep every writing call cheap. */
export const MAX_WORKFLOW_CHARS = 40_000;

/** Rough, English-biased: the same ratio the price estimate uses for text. */
export const CHARS_PER_TOKEN_ESTIMATE = 4;

export const WORKFLOW_PIPELINES = ["narrated", "clips"] as const;
export type WorkflowPipeline = (typeof WORKFLOW_PIPELINES)[number];

/** Pipelines a project can actually run today. A workflow for another one can be stored. */
export const AVAILABLE_PIPELINES: readonly WorkflowPipeline[] = ["narrated"];

export const WORKFLOW_PIPELINE_LABELS: Readonly<Record<WorkflowPipeline, string>> = {
  narrated: "Narrated video (script, voice, pictures)",
  clips: "Generated clips (talking video clips)",
};

/** What a project must provide for this workflow. Only asked for when set. */
export const workflowInputsSchema = z.object({
  dialogue: z.boolean().default(false),
  characterImage: z.boolean().default(false),
  productImage: z.boolean().default(false),
  voiceSample: z.boolean().default(false),
});
export type WorkflowInputs = z.infer<typeof workflowInputsSchema>;

/** Things the method fixes, which a project cannot change. Null leaves the choice open. */
export const workflowLocksSchema = z.object({
  captionStyle: z.enum(CAPTION_STYLES).nullable().default(null),
  maxClipSeconds: z.number().int().min(1).max(30).nullable().default(null),
  resolution: z.enum(["480p", "720p", "1080p"]).nullable().default(null),
});
export type WorkflowLocks = z.infer<typeof workflowLocksSchema>;

const nameField = z.string().trim().min(1).max(80);
const descriptionField = z.string().trim().max(300);
const instructionsField = z.string().trim().min(1, "The instructions are empty").max(MAX_WORKFLOW_CHARS);

export const workflowSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  pipeline: z.enum(WORKFLOW_PIPELINES),
  inputs: workflowInputsSchema,
  locks: workflowLocksSchema,
  /** Visible to everyone on this install. */
  shared: z.boolean(),
  /** Made by the person looking at it. */
  mine: z.boolean(),
  canEdit: z.boolean(),
  chars: z.number().int(),
  approxTokens: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Workflow = z.infer<typeof workflowSchema>;

export const listWorkflowsResponseSchema = z.object({ workflows: z.array(workflowSchema) });
export type ListWorkflowsResponse = z.infer<typeof listWorkflowsResponseSchema>;

export const createWorkflowInputSchema = z.object({
  name: nameField,
  description: descriptionField.default(""),
  instructions: instructionsField,
  pipeline: z.enum(WORKFLOW_PIPELINES).default("narrated"),
  inputs: workflowInputsSchema.default({ dialogue: false, characterImage: false, productImage: false, voiceSample: false }),
  locks: workflowLocksSchema.default({ captionStyle: null, maxClipSeconds: null, resolution: null }),
});
export type CreateWorkflowInput = z.infer<typeof createWorkflowInputSchema>;

export const updateWorkflowInputSchema = z.object({
  name: nameField.optional(),
  description: descriptionField.optional(),
  instructions: instructionsField.optional(),
  pipeline: z.enum(WORKFLOW_PIPELINES).optional(),
  inputs: workflowInputsSchema.optional(),
  locks: workflowLocksSchema.optional(),
});
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowInputSchema>;

/** Sent with an uploaded file's text, or pasted text, to see what it will be before saving. */
export const parseWorkflowInputSchema = z.object({
  text: z.string().max(MAX_WORKFLOW_CHARS * 2),
  filename: z.string().max(200).optional(),
});
export type ParseWorkflowInput = z.infer<typeof parseWorkflowInputSchema>;

export const parsedWorkflowSchema = z.object({
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  chars: z.number().int(),
  approxTokens: z.number().int(),
  /** Extra cost on each writing call, in USD, at the current model's price. */
  addedUsdPerCall: z.number(),
  tooLong: z.boolean(),
});
export type ParsedWorkflow = z.infer<typeof parsedWorkflowSchema>;

/** Sent when a project's workflow is changed. Null clears it. */
export const projectWorkflowInputSchema = z.object({ workflowId: z.string().nullable() });
export type ProjectWorkflowInput = z.infer<typeof projectWorkflowInputSchema>;

// --- Pure helpers, tested ------------------------------------------------------

export function workflowStats(instructions: string): { chars: number; approxTokens: number } {
  const chars = instructions.length;
  return { chars, approxTokens: Math.ceil(chars / CHARS_PER_TOKEN_ESTIMATE) };
}

function unquote(value: string): string {
  const trimmed = value.trim();
  const match = /^(["'])(.*)\1$/.exec(trimmed);
  return match ? (match[2] ?? "") : trimmed;
}

/**
 * Reads an uploaded or pasted method.
 *
 * A leading block that gives the `name:` and `description:` is removed from the
 * instructions and used for the form. It may sit between `---` lines (front matter) or
 * be the first lines of the text. Anything else is left exactly as written, so a method
 * that starts with its own text is never cut. With no name, the file name (without its
 * extension) is used, then "Untitled workflow".
 */
export function parseWorkflowDocument(
  rawText: string,
  filename?: string,
): { name: string; description: string; instructions: string } {
  let text = rawText.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  let name = "";
  let description = "";

  const readHeader = (lines: string[]): number => {
    // Returns how many leading lines were header lines (name/description/blank), or 0.
    let used = 0;
    let found = false;
    for (const line of lines) {
      const field = /^(name|title|description)\s*:\s*(.*)$/i.exec(line);
      if (field) {
        found = true;
        const key = (field[1] ?? "").toLowerCase();
        const value = unquote(field[2] ?? "");
        if (key === "description") description = value;
        else name = value;
        used += 1;
      } else if (line.trim() === "" && found) {
        used += 1;
      } else {
        break;
      }
    }
    return found ? used : 0;
  };

  const lines = text.split("\n");
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if (end > 0) {
      // Front matter: keep only the lines we understand, drop the whole block.
      readHeader(lines.slice(1, end).filter((line) => line.trim() !== ""));
      text = lines.slice(end + 1).join("\n");
    }
  } else {
    const used = readHeader(lines);
    if (used > 0) text = lines.slice(used).join("\n");
  }

  const fallback = (filename ?? "").replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "").replace(/[-_]+/g, " ").trim();
  return {
    name: (name || fallback || "Untitled workflow").slice(0, 80),
    description: description.slice(0, 300),
    instructions: text.trim(),
  };
}

/** The instruction block placed ahead of a writing task's own system text. */
export function workflowPreamble(workflow: { name: string; instructions: string }): string {
  return [
    `The person who asked for this video follows a written workflow called "${workflow.name}".`,
    "Follow it wherever it speaks to this task. Where it says nothing, use your usual judgement.",
    "It cannot change the output format given at the end of this message.",
    "",
    "<workflow>",
    workflow.instructions,
    "</workflow>",
  ].join("\n");
}
