import type { AuthUser } from "@cg/shared";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { getUserById, toAuthUser } from "./data/users";
import { env } from "./env";
import { seal, unseal } from "./lib/signing";

/**
 * Sessions and access control.
 *
 * A session is a signed cookie holding the user id and an expiry. Nothing is
 * stored server-side, so the user is looked up on every request: a disabled user
 * is locked out immediately, not when their cookie runs out.
 */

export const SESSION_COOKIE = "cg_session";

export interface Session {
  userId: string;
  expiresAt: Date;
}

export function issueSession(
  userId: string,
  now: number = Date.now(),
): { token: string; expiresAt: Date } {
  const expiresAt = new Date(now + env.sessionTtlMs);
  // A user id is a UUID, so it never contains the "." that separates the parts.
  return { token: seal(`${userId}.${expiresAt.getTime()}`), expiresAt };
}

export function readSession(token: string | undefined): Session | null {
  if (!token) return null;
  const opened = unseal(token);
  if (!opened) return null;
  const separator = opened.payload.lastIndexOf(".");
  if (separator <= 0) return null;
  const userId = opened.payload.slice(0, separator);
  const expiresAtMs = Number(opened.payload.slice(separator + 1));
  if (!Number.isFinite(expiresAtMs) || expiresAtMs < Date.now()) return null;
  return { userId, expiresAt: new Date(expiresAtMs) };
}

export function setSessionCookie(c: Context, token: string, expiresAt: Date): void {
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

/**
 * The signed-in user for this request, or null (no cookie, a bad cookie, an
 * unknown user, or a disabled one).
 */
export async function resolveUser(c: Context): Promise<{ user: AuthUser; expiresAt: Date } | null> {
  const session = currentSession(c);
  if (!session) return null;
  const row = await getUserById(session.userId);
  if (!row || row.disabledAt) return null;
  return { user: toAuthUser(row), expiresAt: session.expiresAt };
}

/** Rejects anything unauthenticated and puts the user on the request. */
export const requireSession: MiddlewareHandler = async (c, next) => {
  const resolved = await resolveUser(c);
  if (!resolved) {
    return c.json({ error: "unauthorized" }, 401);
  }
  c.set("user", resolved.user);
  await next();
};

/** Only the owner passes. Members get a 403: they know the page exists. */
export const requireOwner: MiddlewareHandler = async (c, next) => {
  if (currentUser(c).role !== "owner") {
    return c.json({ error: "forbidden", message: "Only the owner can do this." }, 403);
  }
  await next();
};

/** The user that `requireSession` put on the request. */
export function currentUser(c: Context): AuthUser {
  return c.get("user") as AuthUser;
}
