import type { ElevenLabsQuota, FalBalance, Live } from "@cg/shared";
import { env } from "../env";
import { elevenFetch } from "./elevenlabs";

/**
 * What the providers themselves say about the owner's accounts: ElevenLabs characters
 * left, and the fal credit balance when a billing key is configured.
 *
 * Read-only, free, and cached for a minute so opening the Spend page does not call the
 * providers every time. Both are described in the providers' own API docs:
 * https://elevenlabs.io/docs/api-reference/user/subscription/get
 * https://fal.ai/docs/platform-apis/v1/account/billing
 */

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; value: Live<unknown> }>();

async function cached<T>(key: string, load: () => Promise<Live<T>>): Promise<Live<T>> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as Live<T>;
  const value = await load();
  // A failure is not cached, so fixing a key shows up on the next look.
  if (value.status !== "error") cache.set(key, { at: Date.now(), value });
  return value;
}

/** The reset time is a Unix timestamp; the docs do not say seconds or milliseconds. */
function resetIso(unix: unknown): string | null {
  if (typeof unix !== "number" || !Number.isFinite(unix) || unix <= 0) return null;
  const ms = unix > 1e12 ? unix : unix * 1000;
  return new Date(ms).toISOString();
}

export function fetchElevenLabsQuota(): Promise<Live<ElevenLabsQuota>> {
  return cached<ElevenLabsQuota>("elevenlabs", async (): Promise<Live<ElevenLabsQuota>> => {
    if (!env.ELEVENLABS_API_KEY) return { status: "not_configured" };
    try {
      const body = (await elevenFetch("/v1/user/subscription")) as {
        character_count?: number;
        character_limit?: number;
        tier?: string;
        next_character_count_reset_unix?: number | null;
      };
      const used = Number(body.character_count);
      const limit = Number(body.character_limit);
      if (!Number.isFinite(used) || !Number.isFinite(limit)) {
        return { status: "error", message: "ElevenLabs returned no character count." };
      }
      return {
        status: "ok",
        data: {
          usedCharacters: used,
          limitCharacters: limit,
          remainingCharacters: Math.max(0, limit - used),
          tier: String(body.tier ?? "unknown"),
          resetsAt: resetIso(body.next_character_count_reset_unix),
        },
      };
    } catch (error) {
      return { status: "error", message: error instanceof Error ? error.message : String(error) };
    }
  });
}

export function fetchFalBalance(): Promise<Live<FalBalance>> {
  return cached<FalBalance>("fal", async (): Promise<Live<FalBalance>> => {
    if (!env.FAL_BILLING_KEY) return { status: "not_configured" };
    try {
      const response = await fetch("https://api.fal.ai/v1/account/billing?expand=credits", {
        headers: { authorization: `Key ${env.FAL_BILLING_KEY}` },
      });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        const hint =
          response.status === 403
            ? " The key needs the BILLING, READONLY or FULL preset."
            : "";
        return { status: "error", message: `fal returned ${response.status}.${hint} ${text.slice(0, 120)}`.trim() };
      }
      const body = (await response.json()) as {
        credits?: { current_balance?: number; currency?: string };
      };
      const balance = body.credits?.current_balance;
      if (typeof balance !== "number") {
        return { status: "error", message: "fal returned no credit balance." };
      }
      return { status: "ok", data: { balanceUsd: balance, currency: body.credits?.currency ?? "USD" } };
    } catch (error) {
      return { status: "error", message: error instanceof Error ? error.message : String(error) };
    }
  });
}
