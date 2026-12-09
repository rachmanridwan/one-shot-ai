import { STYLE_KINDS, createStyleInputSchema, generateStylePreviewsInputSchema, updateStyleInputSchema, type ListStylesResponse, type StyleKind } from "@cg/shared";
import { Hono, type Context } from "hono";
import { currentUser } from "../../auth";
import { quoteJob } from "../../data/quote";
import { enqueuePaidJob } from "../paid";
import {
  archiveStyleOption,
  createStyleOption,
  duplicateStyleOption,
  listStyleOptions,
  stylePreviewTargets,
  toWireStyleOption,
  updateStyleOption,
  type StyleWriteResult,
} from "../../data/styles";

/**
 * Style choices: content types, visual styles, tones, caption styles, music moods.
 *
 * Anyone signed in can read what they may use and make their own. Changing a shared
 * choice is the owner's; a member changes only what they made (and can copy the rest).
 */
export const styleRoutes = new Hono();

styleRoutes.get("/", async (c) => {
  const kind = c.req.query("kind");
  if (kind !== undefined && !(STYLE_KINDS as readonly string[]).includes(kind)) {
    return c.json({ error: "unknown kind" }, 400);
  }
  const options = await listStyleOptions(currentUser(c), kind as StyleKind | undefined);
  const body: ListStylesResponse = { options };
  return c.json(body);
});

async function respondWith(c: Context, result: Extract<StyleWriteResult, { ok: true }>, status: 200 | 201) {
  return c.json({ option: await toWireStyleOption(result.row, currentUser(c)) }, status);
}

async function respond(c: Context, result: StyleWriteResult, status: 200 | 201 = 200) {
  if (result.ok) return respondWith(c, result, status);
  if (result.reason === "not_found") return c.json({ error: "not found" }, 404);
  if (result.reason === "forbidden") return c.json({ error: "forbidden", message: result.message }, 403);
  return c.json({ error: "invalid", message: result.message }, 400);
}

/**
 * Sample pictures for visual styles. They cost a little (one picture each), so the price is
 * quoted first and the click asks before spending, like any paid button.
 */
styleRoutes.get("/previews/quote", async (c) => {
  const ids = (c.req.query("ids") ?? "").split(",").filter(Boolean);
  const targets = await stylePreviewTargets(currentUser(c), ids.length > 0 ? ids : undefined);
  const quoteUsd = await quoteJob(null, "image", { stylePreview: { styleIds: targets.map((row) => row.id) } });
  return c.json({ count: targets.length, quoteUsd });
});

styleRoutes.post("/previews/generate", async (c) => {
  const parsed = generateStylePreviewsInputSchema.safeParse((await c.req.json().catch(() => ({}))) ?? {});
  if (!parsed.success) return c.json({ error: "invalid body" }, 400);
  const targets = await stylePreviewTargets(currentUser(c), parsed.data.styleIds);
  if (targets.length === 0) {
    return c.json({ error: "invalid", message: "Every visual style you can change already has a picture." }, 400);
  }
  return enqueuePaidJob(c, {
    type: "image",
    projectId: null,
    data: { stylePreview: { styleIds: targets.map((row) => row.id) } },
    maxAttempts: 2,
  });
});

styleRoutes.post("/", async (c) => {
  const parsed = createStyleInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  return respond(c, await createStyleOption(currentUser(c), parsed.data), 201);
});

styleRoutes.patch("/:id", async (c) => {
  const parsed = updateStyleInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  return respond(c, await updateStyleOption(currentUser(c), c.req.param("id"), parsed.data));
});

styleRoutes.post("/:id/duplicate", async (c) => {
  return respond(c, await duplicateStyleOption(currentUser(c), c.req.param("id")), 201);
});

styleRoutes.delete("/:id", async (c) => {
  const result = await archiveStyleOption(currentUser(c), c.req.param("id"));
  return result.ok ? c.json({ ok: true }) : respond(c, result);
});
