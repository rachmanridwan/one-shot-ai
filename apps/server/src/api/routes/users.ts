import { createInviteInputSchema, updateUserInputSchema } from "@cg/shared";
import { Hono } from "hono";
import { currentUser } from "../../auth";
import {
  createInvite,
  listUsersWithSpend,
  revokeInvite,
  updateUser,
} from "../../data/users";

/**
 * Account administration. Mounted behind `requireOwner`, so every route here is
 * owner only.
 */
export const userRoutes = new Hono();

userRoutes.get("/", async (c) => c.json(await listUsersWithSpend()));

userRoutes.post("/invites", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = createInviteInputSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }
  const invite = await createInvite(currentUser(c).id, parsed.data.role);
  return c.json(invite, 201);
});

userRoutes.delete("/invites/:id", async (c) => {
  const removed = await revokeInvite(c.req.param("id"));
  return removed ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
});

userRoutes.patch("/:id", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = updateUserInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }
  const result = await updateUser(c.req.param("id"), parsed.data);
  if (!result.ok) {
    return result.reason === "last_owner"
      ? c.json(
          { error: "last_owner", message: "There must be at least one active owner." },
          409,
        )
      : c.json({ error: "not found" }, 404);
  }
  return c.json({ ok: true });
});
