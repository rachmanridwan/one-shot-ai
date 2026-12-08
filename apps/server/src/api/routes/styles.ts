import { STYLE_KINDS, createStyleInputSchema, updateStyleInputSchema, type ListStylesResponse, type StyleKind } from "@cg/shared";
import { Hono, type Context } from "hono";
import { currentUser } from "../../auth";
import {
  archiveStyleOption,
  createStyleOption,
  duplicateStyleOption,
  listStyleOptions,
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

function respond(c: Context, result: StyleWriteResult, status: 200 | 201 = 200) {
  if (result.ok) return c.json({ option: toWireStyleOption(result.row, currentUser(c)) }, status);
  if (result.reason === "not_found") return c.json({ error: "not found" }, 404);
  if (result.reason === "forbidden") return c.json({ error: "forbidden", message: result.message }, 403);
  return c.json({ error: "invalid", message: result.message }, 400);
}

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
