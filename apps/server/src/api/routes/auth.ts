import {
  loginInputSchema,
  sessionSchema,
  type Session,
} from "@cg/shared";
import { Hono } from "hono";
import {
  clearSessionCookie,
  currentSession,
  issueSession,
  setSessionCookie,
  verifyPassword,
} from "../../auth";

export const authRoutes = new Hono();

authRoutes.post("/login", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = loginInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid body", detail: parsed.error.issues }, 400);
  }

  if (!verifyPassword(parsed.data.password)) {
    return c.json({ error: "wrong password" }, 401);
  }

  const { token, expiresAt } = issueSession();
  setSessionCookie(c, token, expiresAt);

  const session: Session = {
    authenticated: true,
    expiresAt: expiresAt.toISOString(),
  };
  return c.json(sessionSchema.parse(session));
});

authRoutes.post("/logout", (c) => {
  clearSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.get("/session", (c) => {
  const session = currentSession(c);
  const payload: Session = {
    authenticated: Boolean(session),
    expiresAt: session ? session.expiresAt.toISOString() : null,
  };
  return c.json(sessionSchema.parse(payload));
});
