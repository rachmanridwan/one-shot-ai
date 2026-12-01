import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env";

/**
 * HMAC helpers.
 *
 * One primitive serves both signed session cookies and signed storage URLs, so
 * there is exactly one place to audit how trust is established.
 */

export function sign(payload: string, secret: string = env.AUTH_SECRET): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/** Constant-time comparison that tolerates differing lengths. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Still burn a comparison so length isn't leaked by timing.
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/** `${payload}.${signature}` — the shape used by both cookies and URLs. */
export function seal(payload: string, secret?: string): string {
  return `${payload}.${sign(payload, secret)}`;
}

export function unseal(
  sealed: string,
  secret?: string,
): { payload: string } | null {
  const separator = sealed.lastIndexOf(".");
  if (separator <= 0) return null;
  const payload = sealed.slice(0, separator);
  const signature = sealed.slice(separator + 1);
  if (!signature) return null;
  return safeEqual(sign(payload, secret), signature) ? { payload } : null;
}
