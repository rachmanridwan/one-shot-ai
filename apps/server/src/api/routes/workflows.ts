import {
  createWorkflowInputSchema,
  parseWorkflowInputSchema,
  updateWorkflowInputSchema,
  type ListWorkflowsResponse,
} from "@cg/shared";
import { Hono, type Context } from "hono";
import { currentUser } from "../../auth";
import {
  archiveWorkflow,
  createWorkflow,
  duplicateWorkflow,
  listWorkflows,
  parseUploadedWorkflow,
  toWireWorkflow,
  updateWorkflow,
  type WorkflowWriteResult,
} from "../../data/workflows";

/**
 * Workflows: written methods people upload or paste. The app ships none.
 *
 * Anyone signed in can read what they may use and add their own. Changing a shared
 * workflow is the owner's; a member changes only what they made (and can copy the rest).
 */
export const workflowRoutes = new Hono();

workflowRoutes.get("/", async (c) => {
  const body: ListWorkflowsResponse = { workflows: await listWorkflows(currentUser(c)) };
  return c.json(body);
});

/**
 * Reads the text of an uploaded file (or pasted text) without saving anything: the
 * name and description it declares, its size and what it adds to each writing call.
 */
workflowRoutes.post("/parse", async (c) => {
  const parsed = parseWorkflowInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  if (parsed.data.text.trim().length === 0) {
    return c.json({ error: "invalid", message: "The file is empty." }, 400);
  }
  return c.json(await parseUploadedWorkflow(parsed.data.text, parsed.data.filename));
});

function respond(c: Context, result: WorkflowWriteResult, status: 200 | 201 = 200) {
  if (result.ok) return c.json({ workflow: toWireWorkflow(result.row, currentUser(c)) }, status);
  if (result.reason === "not_found") return c.json({ error: "not found" }, 404);
  return c.json({ error: "forbidden", message: result.message }, 403);
}

workflowRoutes.post("/", async (c) => {
  const parsed = createWorkflowInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return c.json({ error: "invalid", message: first?.message ?? "invalid body", detail: parsed.error.issues }, 400);
  }
  const row = await createWorkflow(currentUser(c), parsed.data);
  return c.json({ workflow: toWireWorkflow(row, currentUser(c)) }, 201);
});

workflowRoutes.patch("/:id", async (c) => {
  const parsed = updateWorkflowInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return c.json({ error: "invalid", message: first?.message ?? "invalid body", detail: parsed.error.issues }, 400);
  }
  return respond(c, await updateWorkflow(currentUser(c), c.req.param("id"), parsed.data));
});

workflowRoutes.post("/:id/duplicate", async (c) => {
  return respond(c, await duplicateWorkflow(currentUser(c), c.req.param("id")), 201);
});

workflowRoutes.delete("/:id", async (c) => {
  const result = await archiveWorkflow(currentUser(c), c.req.param("id"));
  return result.ok ? c.json({ ok: true }) : respond(c, result);
});
