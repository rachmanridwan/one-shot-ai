import {
  budgetSettingsSchema,
  imageSettingsSchema,
  llmSettingsSchema,
  voiceSettingsSchema,
  type BudgetSettingsResponse,
  type ImageSettingsResponse,
  type LlmSettingsResponse,
  type VoiceSettingsResponse,
} from "@cg/shared";
import { Hono } from "hono";
import {
  getBudgetSettings,
  getImageSettings,
  getLlmSettings,
  getVoiceSettings,
  saveBudgetSettings,
  saveImageSettings,
  saveLlmSettings,
  saveVoiceSettings,
} from "../../config";
import { env } from "../../env";
import { createLogger } from "../../logger";
import { llmCatalogProvider, voiceCatalogProvider } from "../../providers";

const log = createLogger("settings");

/**
 * Settings screen API.
 *
 * Lists (models, voices) come straight from the provider and cost nothing. Saving
 * only stores non-secret choices; keys are never accepted or returned, only
 * whether one is set.
 */
export const settingsRoutes = new Hono();

function failure(c: { json: (body: unknown, status: 502) => Response }, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  log.warn(`provider list failed: ${message}`);
  return c.json({ error: message }, 502);
}

// --- AI writing -----------------------------------------------------------

settingsRoutes.get("/llm", async (c) => {
  const { settings, saved } = await getLlmSettings();
  const body: LlmSettingsResponse = {
    baseUrl: env.LLM_BASE_URL,
    keySet: env.LLM_API_KEY.length > 0,
    settings,
    saved,
  };
  return c.json(body);
});

settingsRoutes.put("/llm", async (c) => {
  const parsed = llmSettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid settings", detail: parsed.error.issues }, 400);
  }
  await saveLlmSettings(parsed.data);
  return c.json({ ok: true });
});

settingsRoutes.get("/llm/models", async (c) => {
  const provider = llmCatalogProvider();
  try {
    const models = (await provider.listModels?.()) ?? [];
    return c.json({ models });
  } catch (error) {
    return failure(c, error);
  }
});

// --- Voice ----------------------------------------------------------------

settingsRoutes.get("/voice", async (c) => {
  const { settings, saved } = await getVoiceSettings();
  const body: VoiceSettingsResponse = {
    keySet: env.ELEVENLABS_API_KEY.length > 0,
    settings,
    saved,
  };
  return c.json(body);
});

settingsRoutes.put("/voice", async (c) => {
  const parsed = voiceSettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid settings", detail: parsed.error.issues }, 400);
  }
  await saveVoiceSettings(parsed.data);
  return c.json({ ok: true });
});

settingsRoutes.get("/voice/models", async (c) => {
  const provider = voiceCatalogProvider();
  try {
    const models = (await provider.listModels?.()) ?? [];
    return c.json({ models });
  } catch (error) {
    return failure(c, error);
  }
});

/**
 * Narrators to pick from. `scope=account` lists your own voices; `scope=library`
 * searches the public library (default language Indonesian).
 */
settingsRoutes.get("/voices", async (c) => {
  const scope = c.req.query("scope") === "library" ? "library" : "account";
  const page = Number(c.req.query("page") ?? 0);
  const provider = voiceCatalogProvider();
  try {
    const result = await provider.listVoices?.({
      scope,
      language: c.req.query("language") ?? (scope === "library" ? "id" : undefined),
      search: c.req.query("q") ?? undefined,
      page: Number.isFinite(page) && page > 0 ? page : undefined,
    });
    return c.json(
      result ?? { voices: [], hasMore: false, note: "This voice provider has no voice list." },
    );
  } catch (error) {
    return failure(c, error);
  }
});

// --- Pictures -------------------------------------------------------------

settingsRoutes.get("/images", async (c) => {
  const { settings, saved } = await getImageSettings();
  const body: ImageSettingsResponse = {
    keySet: env.FAL_KEY.length > 0,
    settings,
    saved,
  };
  return c.json(body);
});

settingsRoutes.put("/images", async (c) => {
  const parsed = imageSettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid settings", detail: parsed.error.issues }, 400);
  }
  await saveImageSettings(parsed.data);
  return c.json({ ok: true });
});

// --- Budget ---------------------------------------------------------------

settingsRoutes.get("/budget", async (c) => {
  const { settings, saved } = await getBudgetSettings();
  const body: BudgetSettingsResponse = { settings, saved };
  return c.json(body);
});

settingsRoutes.put("/budget", async (c) => {
  const parsed = budgetSettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid settings", detail: parsed.error.issues }, 400);
  }
  await saveBudgetSettings(parsed.data);
  return c.json({ ok: true });
});
