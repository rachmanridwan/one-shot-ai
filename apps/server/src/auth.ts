import { createHash } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { env } from "./env";
import { safeEqual, seal, unseal } from "./lib/signing";

/**
 * Single-user auth.
 *
 * No user table, no roles: one password from the environment, a signed cookie
 * carrying only an expiry. Enough to keep the app off the open internet, which
 * is the whole requirement for v1.
 */

export const SESSION_COOKIE = "cg_session";

export function verifyPassword(input: string): boolean {
  // Hash both sides so comparison is constant-time regardless of length.
  const provided = createHash("sha256").update(input, "utf8").digest("hex");
  const expected = createHash("sha256")
    .update(env.AUTH_PASSWORD, "utf8")
    .digest("hex");
  return safeEqual(provided, expected);
}

export interface Session {
  expiresAt: Date;
}

export function issueSession(now: number = Date.now()): {
  token: string;
  expiresAt: Date;
} {
  const expiresAt = new Date(now + env.sessionTtlMs);
  const payload = String(expiresAt.getTime());
  return { token: seal(payload), expiresAt };
}

export function readSession(token: string | undefined): Session | null {
  if (!token) return null;
  const opened = unseal(token);
  if (!opened) return null;
  const expiresAtMs = Number(opened.payload);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs < Date.now()) return null;
  return { expiresAt: new Date(expiresAtMs) };
}

export function setSessionCookie(
  c: Context,
  token: string,
  expiresAt: Date,
): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: env.isProduction,
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export function currentSession(c: Context): Session | null {
  return readSession(getCookie(c, SESSION_COOKIE));
}

/** Rejects anything unauthenticated except the paths listed in the caller. */
export const requireSession: MiddlewareHandler = async (c, next) => {
  const session = currentSession(c);
  if (!session) {
    return c.json({ error: "unauthorized" }, 401);
  }
  await next();
};
