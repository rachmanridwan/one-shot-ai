import {
  acceptInviteInputSchema,
  inviteInfoSchema,
  loginInputSchema,
  sessionSchema,
  type Session,
} from "@cg/shared";
import { Hono } from "hono";
import {
  clearSessionCookie,
  issueSession,
  resolveUser,
  setSessionCookie,
} from "../../auth";
import {
  acceptInvite,
  getUserByEmail,
  inviteInfo,
  recordLogin,
  toAuthUser,
} from "../../data/users";
import { burnPasswordCheck, verifyPasswordHash } from "../../lib/password";

export const authRoutes = new Hono();

authRoutes.post("/login", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = loginInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  const user = await getUserByEmail(parsed.data.email);
  // The same message and the same work for an unknown email, a wrong password and
  // a disabled account, so the response never says which emails exist.
  const ok = user
    ? await verifyPasswordHash(parsed.data.password, user.passwordHash)
    : (await burnPasswordCheck(parsed.data.password), false);
  if (!user || !ok || user.disabledAt) {
    return c.json({ error: "wrong email or password" }, 401);
  }

  const { token, expiresAt } = issueSession(user.id);
  setSessionCookie(c, token, expiresAt);
  await recordLogin(user.id);

  const session: Session = {
    authenticated: true,
    expiresAt: expiresAt.toISOString(),
    user: toAuthUser(user),
  };
  return c.json(sessionSchema.parse(session));
});

authRoutes.post("/logout", (c) => {
  clearSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.get("/session", async (c) => {
  const resolved = await resolveUser(c);
  const payload: Session = {
    authenticated: Boolean(resolved),
    expiresAt: resolved ? resolved.expiresAt.toISOString() : null,
    user: resolved ? resolved.user : null,
  };
  return c.json(sessionSchema.parse(payload));
});

// --- Invites (public: the link is the credential) -----------------------------

authRoutes.get("/invite/:token", async (c) => {
  return c.json(inviteInfoSchema.parse(await inviteInfo(c.req.param("token"))));
});

authRoutes.post("/invite/:token/accept", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = acceptInviteInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  const result = await acceptInvite(c.req.param("token"), parsed.data);
  if (!result.ok) {
    return result.reason === "email_taken"
      ? c.json({ error: "email_taken", message: "That email already has an account." }, 409)
      : c.json({ error: "invalid_invite", message: "This invite link is invalid or has expired." }, 410);
  }

  const { token, expiresAt } = issueSession(result.user.id);
  setSessionCookie(c, token, expiresAt);
  await recordLogin(result.user.id);

  const session: Session = {
    authenticated: true,
    expiresAt: expiresAt.toISOString(),
    user: toAuthUser(result.user),
  };
  return c.json(sessionSchema.parse(session), 201);
});
