import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/**
 * Configuration.
 *
 * The repo root is discovered by walking up for pnpm-workspace.yaml so that
 * relative paths (storage dir, .env) resolve identically whether the process was
 * started from the repo root, from apps/server, or from inside a container.
 */

export const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

function findRepoRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(resolve(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return start;
}

export const REPO_ROOT = findRepoRoot(SERVER_DIR);

// Load .env before reading anything. Node's own loader avoids a dotenv dep and
// keeps `pnpm dev` free of extra flags.
for (const candidate of [resolve(REPO_ROOT, ".env"), resolve(process.cwd(), ".env")]) {
  if (existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  PORT: z.coerce.number().int().positive().default(8787),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  /** Seeds the first owner account only. After that, passwords live in the database. */
  AUTH_PASSWORD: z.string().min(1, "AUTH_PASSWORD is required"),
  /** Email of the first owner account, created when there are no users yet. */
  OWNER_EMAIL: z.string().trim().toLowerCase().email().default("owner@localhost.localdomain"),
  AUTH_SECRET: z.string().min(16, "AUTH_SECRET must be at least 16 chars"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(720),

  STORAGE_DRIVER: z.enum(["local"]).default("local"),
  STORAGE_DIR: z.string().default("./.storage"),
  STORAGE_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().default(3600),

  QUEUE_CONCURRENCY_LLM: z.coerce.number().int().min(1).default(4),
  QUEUE_CONCURRENCY_TTS: z.coerce.number().int().min(1).default(4),
  QUEUE_CONCURRENCY_IMAGE: z.coerce.number().int().min(1).default(4),
  QUEUE_CONCURRENCY_VIDEO: z.coerce.number().int().min(1).default(2),
  QUEUE_CONCURRENCY_MUSIC: z.coerce.number().int().min(1).default(2),
  QUEUE_CONCURRENCY_RENDER: z.coerce.number().int().min(1).default(1),
  QUEUE_CONCURRENCY_SYSTEM: z.coerce.number().int().min(1).default(2),

  REMOTION_CHROMIUM_MODE: z.enum(["local", "download"]).default("local"),

  /**
   * Text generation. `mock` is a first-class provider, not a placeholder: it is
   * deterministic, needs no key, and lets the whole six-step pipeline run and be
   * tested before the provider bake-off is decided.
   */
  LLM_PROVIDER: z.enum(["mock", "openai"]).default("mock"),
  LLM_BASE_URL: z.string().default("https://api.openai.com/v1"),
  LLM_MODEL: z.string().default("gpt-4.1-mini"),
  LLM_API_KEY: z.string().default(""),
  /**
   * Prices in USD per 1 million tokens, copied from the provider's pricing page.
   * Input (what we send) and output (what the model writes) are billed
   * differently. Leaving both at 0 with a real provider is refused at startup:
   * a zero price would switch the budget guard off and log every call as free.
   */
  LLM_INPUT_USD_PER_1M: z.coerce.number().min(0).default(0),
  LLM_OUTPUT_USD_PER_1M: z.coerce.number().min(0).default(0),
  /**
   * Hard cap on how long a reply may be, sent with every request. The budget
   * guard reserves for a reply of exactly this size, so it can never be
   * surprised by a longer one. 4000 fits a 5-minute script with room to spare.
   */
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).default(4000),
  /**
   * How much a "reasoning" model thinks before answering: none, minimal, low,
   * medium, high or xhigh. Empty = don't send it (models without reasoning reject
   * the field). Thinking tokens count against LLM_MAX_OUTPUT_TOKENS and are billed
   * as output, so for plain structured writing "none" or "low" is cheaper and
   * stops the cap being used up before any answer appears.
   */
  LLM_REASONING_EFFORT: z
    .enum(["", "none", "minimal", "low", "medium", "high", "xhigh"])
    .default(""),
  /**
   * Sampling temperature. Empty = don't send it (some newer "reasoning" models
   * reject any value other than their default).
   */
  LLM_TEMPERATURE: z
    .string()
    .default("0.7")
    .transform((value, ctx) => {
      if (value.trim() === "") return undefined;
      const number = Number(value);
      if (!Number.isFinite(number) || number < 0 || number > 2) {
        ctx.addIssue({ code: "custom", message: "must be empty or a number from 0 to 2" });
        return z.NEVER;
      }
      return number;
    }),

  /**
   * Media providers. `say` is macOS local speech (real, intelligible audio);
   * `mock` synthesises tones and works anywhere, including the container.
   */
  TTS_PROVIDER: z.enum(["mock", "say", "elevenlabs"]).default("mock"),
  TTS_VOICE_ID: z.string().default(""),
  /** Speaking rate (0.7–1.2). Used to land the real audio on the target duration. */
  TTS_SPEED: z.coerce.number().min(0.7).max(1.2).default(1),
  ELEVENLABS_API_KEY: z.string().default(""),
  ELEVENLABS_VOICE_ID: z.string().default(""),
  ELEVENLABS_MODEL_ID: z.string().default("eleven_multilingual_v2"),
  ELEVENLABS_OUTPUT_FORMAT: z.string().default("mp3_44100_128"),
  ELEVENLABS_COST_PER_1K_CHARS: z.coerce.number().min(0).default(0.08),

  IMAGE_PROVIDER: z.enum(["mock", "fal"]).default("mock"),
  FAL_KEY: z.string().default(""),
  /**
   * Optional second fal key on the BILLING, READONLY or FULL preset, used only to read
   * the account balance for the Spend page. The normal API key cannot read it.
   */
  FAL_BILLING_KEY: z.string().default(""),
  FAL_MODEL_DRAFT: z.string().default("fal-ai/flux/schnell"),
  FAL_MODEL_FINAL: z.string().default("fal-ai/flux/dev"),
  /** Draft is cheap enough to generate several candidates; final is per pick. */
  IMAGE_TIER: z.enum(["draft", "final"]).default("draft"),
  IMAGE_COST_PER_MEGAPIXEL: z.coerce.number().min(0).default(0.003),
  FAL_COST_FINAL_PER_MP: z.coerce.number().min(0).default(0.025),

  MUSIC_PROVIDER: z.enum(["mock"]).default("mock"),

  /**
   * Generated clips (the clips pipeline). `mock` makes a free placeholder clip. `fal` uses the
   * FAL_KEY above and is billed per clip: width x height x seconds x 24 / 1024 tokens.
   */
  CLIPS_PROVIDER: z.enum(["mock", "fal"]).default("mock"),
  CLIPS_ENDPOINT: z.string().default("bytedance/seedance-2.0/fast/reference-to-video"),
  CLIPS_RESOLUTION: z.enum(["480p", "720p"]).default("480p"),
  CLIPS_USD_PER_1K_TOKENS: z.coerce.number().min(0).default(0.0112),
  CLIPS_MAX_SECONDS: z.coerce.number().int().min(4).max(15).default(15),
  CLIPS_REFERENCE_MODEL: z.string().default("openai/gpt-image-2"),
  CLIPS_REFERENCE_QUALITY: z.enum(["low", "medium", "high"]).default("medium"),
  CLIPS_REFERENCE_USD_PER_IMAGE: z.coerce.number().min(0).default(0.042),

  /**
   * Motion clips. `off` keeps stills + Ken Burns (the cheap default).
   * `higgsfield` animates each scene's chosen image into a short clip.
   */
  VIDEO_MOTION: z.enum(["off", "higgsfield"]).default("off"),
  HIGGSFIELD_KEY_ID: z.string().default(""),
  HIGGSFIELD_KEY_SECRET: z.string().default(""),
  /** Model slug from the Higgsfield catalog, without the host. */
  HIGGSFIELD_ENDPOINT: z.string().default("bytedance/seedance-2.5/image-to-video"),
  HIGGSFIELD_RESOLUTION: z.enum(["480p", "720p", "1080p"]).default("720p"),
  /** DoP-class models bill per generation rather than per second. */
  HIGGSFIELD_COST_PER_GENERATION: z.coerce.number().min(0).default(0.125),

  /**
   * Hard ceiling on what one video may cost, across every paid call.
   *
   * The guard reserves against it *before* a request is sent, so crossing it
   * fails a job rather than producing a surprise invoice. Set it above the
   * expected envelope: $0.20–0.40 for the MVP path, up to ~$1.10 with motion.
   */
  VIDEO_BUDGET_USD: z.coerce.number().min(0).default(0.5),
  /** Ask before a click takes one video past this total. Falls back to VIDEO_BUDGET_USD. */
  VIDEO_ALERT_USD: z.coerce.number().min(0).optional(),
  /** Default most one person may spend per calendar month (UTC), in USD. */
  MONTHLY_LIMIT_USD: z.coerce.number().min(0).default(20),
  /** Most the whole install may spend per calendar month (UTC), in USD. */
  INSTALL_MONTHLY_LIMIT_USD: z.coerce.number().min(0).default(20),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  ${issue.path.join(".")}: ${issue.message}`)
    .join("\n");
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

const raw = parsed.data;

export const env = {
  ...raw,
  isProduction: raw.NODE_ENV === "production",
  /** Absolute so storage never depends on the caller's cwd. */
  storageDir: isAbsolute(raw.STORAGE_DIR)
    ? raw.STORAGE_DIR
    : resolve(REPO_ROOT, raw.STORAGE_DIR),
  sessionTtlMs: raw.SESSION_TTL_HOURS * 60 * 60 * 1000,
  /** Absolute base for signed URLs; empty means "same origin" for the browser. */
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? `http://localhost:${raw.PORT}`,
};

export type Env = typeof env;
