import {
  REASONING_EFFORTS,
  budgetSettingsSchema,
  clipSettingsSchema,
  imageSettingsSchema,
  llmSettingsSchema,
  voiceSettingsSchema,
  type ClipProviderName,
  type ImageProviderName,
  type ImageTier,
  type LlmProviderName,
  type ReasoningEffort,
  type VoiceProviderName,
} from "@cg/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CostAccuracyCard } from "@/components/cost-accuracy";
import { Badge } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/field";
import { api } from "@/lib/api";
import { sessionQuery } from "@/lib/query";

/**
 * Settings.
 *
 * Choices live here (which AI model, what it costs, which voice model); secrets do
 * not. API keys stay in the server's `.env` file and are never shown or sent to
 * the browser. The screen only learns whether a key is set.
 */
export function SettingsPage() {
  const { data: session } = useQuery(sessionQuery);
  const isOwner = session?.user?.role === "owner";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Choose who writes, speaks and draws, and tell the app what each costs so the budget guard can protect you. Only API keys stay in .env."
      />
      {!isOwner ? (
        <p className="rounded-md border border-border/60 bg-muted px-3 py-2.5 text-xs text-secondary-foreground">
          These settings are shared by everyone on this install and only the owner can change
          them. You can see what is currently in use.
        </p>
      ) : null}
      {/* A disabled fieldset turns off every input and button inside it. */}
      <fieldset disabled={!isOwner} className="min-w-0 space-y-6">
        <LlmCard />
        <VoiceCard />
        <PicturesCard />
        <ClipsCard />
        <BudgetCard />
      </fieldset>
      {isOwner ? <CostAccuracyCard /> : null}
    </div>
  );
}

// --- helpers --------------------------------------------------------------

function Help({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{children}</p>;
}

function Field({
  label,
  children,
  help,
}: {
  label: string;
  children: React.ReactNode;
  help?: React.ReactNode;
}) {
  return (
    <div>
      <Label>{label}</Label>
      <div className="mt-1.5">{children}</div>
      {help ? <Help>{help}</Help> : null}
    </div>
  );
}

function SaveRow({
  pending,
  saved,
  error,
  onSave,
  disabled,
}: {
  pending: boolean;
  saved: boolean;
  error: string | null;
  onSave: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 pt-1">
      <Button size="sm" onClick={onSave} disabled={pending || disabled}>
        {pending ? <Loader2 className="animate-spin" /> : null}
        Save
      </Button>
      {saved && !error ? (
        <span className="flex items-center gap-1 text-xs text-success">
          <CheckCircle2 className="size-3.5" /> Saved. The next job uses it.
        </span>
      ) : null}
      {error ? <span className="text-xs text-destructive">{error}</span> : null}
    </div>
  );
}

function KeyBadge({ set, name }: { set: boolean; name: string }) {
  return (
    <Badge tone={set ? "success" : "warning"}>
      <KeyRound className="mr-1 size-3" />
      {set ? `${name} set in .env` : `${name} missing in .env`}
    </Badge>
  );
}

const EFFORT_LABEL: Record<ReasoningEffort, string> = {
  "": "Not sent (the model's own default)",
  none: "none — fastest and cheapest",
  minimal: "minimal",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh — slowest, most expensive",
};

// --- AI writing -----------------------------------------------------------

interface LlmForm {
  provider: LlmProviderName;
  model: string;
  input: string;
  output: string;
  maxTokens: string;
  effort: ReasoningEffort;
  temperature: string;
}

function LlmCard() {
  const queryClient = useQueryClient();
  const current = useQuery({ queryKey: ["settings", "llm"], queryFn: () => api.llmSettings() });
  const models = useQuery({
    queryKey: ["settings", "llm", "models"],
    queryFn: () => api.llmModels(),
    enabled: current.data?.keySet === true,
    retry: false,
    staleTime: 5 * 60_000,
  });

  const [form, setForm] = useState<LlmForm | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    const data = current.data;
    if (!data || form) return;
    const s = data.settings;
    setForm({
      provider: s.provider,
      model: s.model,
      input: String(s.inputUsdPer1M),
      output: String(s.outputUsdPer1M),
      maxTokens: String(s.maxOutputTokens),
      effort: s.reasoningEffort,
      temperature: s.temperature === null ? "" : String(s.temperature),
    });
  }, [current.data, form]);

  const parsed = form
    ? llmSettingsSchema.safeParse({
        provider: form.provider,
        model: form.model,
        inputUsdPer1M: Number(form.input),
        outputUsdPer1M: Number(form.output),
        maxOutputTokens: Number(form.maxTokens),
        reasoningEffort: form.effort,
        temperature: form.temperature.trim() === "" ? null : Number(form.temperature),
      })
    : null;
  const formError =
    parsed && !parsed.success ? (parsed.error.issues[0]?.message ?? "Check the values") : null;
  const zeroPrices = parsed?.success && parsed.data.inputUsdPer1M === 0 && parsed.data.outputUsdPer1M === 0;

  const save = useMutation({
    mutationFn: () => {
      if (!parsed?.success) throw new Error(formError ?? "Check the values");
      return api.saveLlmSettings(parsed.data);
    },
    onSuccess: async () => {
      setJustSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["settings", "llm"] });
    },
  });

  const data = current.data;
  const set = (patch: Partial<LlmForm>) => {
    setJustSaved(false);
    setForm((previous) => (previous ? { ...previous, ...patch } : previous));
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>AI writing</CardTitle>
          {data ? (
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={data.settings.provider === "openai" ? "success" : "muted"}>
                {data.settings.provider === "openai" ? "using OpenAI" : "stand-in (no real AI)"}
              </Badge>
              <KeyBadge set={data.keySet} name="LLM_API_KEY" />
              <Badge tone="muted">{data.saved ? "saved here" : "from .env"}</Badge>
            </div>
          ) : null}
        </div>
        <CardDescription>
          Writes angles, hooks, the script, the review and the titles. Every call is checked
          against the per-video budget using the prices below.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {current.isLoading || !form ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <Field
              label="Who writes"
              help="The stand-in returns canned text and costs nothing. OpenAI writes the real thing and is charged per call."
            >
              <select
                value={form.provider}
                onChange={(event) => set({ provider: event.target.value as LlmProviderName })}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 md:w-1/2"
              >
                <option value="mock">Built-in stand-in — free, canned text</option>
                <option value="openai">OpenAI — real writing, costs money</option>
              </select>
            </Field>
            {form.provider === "openai" && data && !data.keySet ? (
              <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                There is no <code>LLM_API_KEY</code> in .env, so OpenAI calls will fail. Add the
                key and restart the app.
              </p>
            ) : null}

            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="Model"
                help={
                  models.isError
                    ? `Could not load the model list (${(models.error as Error).message}). You can still type a model name.`
                    : models.data
                      ? `${models.data.models.length} text models available to your key. Start typing to search, or type any name.`
                      : data?.keySet
                        ? "Loading the list from your account…"
                        : "Add LLM_API_KEY to .env to load the list; you can still type a name."
                }
              >
                <Input
                  list="llm-models"
                  value={form.model}
                  onChange={(event) => set({ model: event.target.value })}
                  placeholder="gpt-…"
                  spellCheck={false}
                />
                <datalist id="llm-models">
                  {models.data?.models.map((model) => (
                    <option key={model.id} value={model.id} />
                  ))}
                </datalist>
              </Field>

              <Field
                label="Longest reply (tokens)"
                help="A hard cap on one reply. The budget guard reserves money for exactly this size, so a runaway reply can never cost more. About 4,000 fits a 5-minute script."
              >
                <Input
                  type="number"
                  min={256}
                  step={100}
                  value={form.maxTokens}
                  onChange={(event) => set({ maxTokens: event.target.value })}
                />
              </Field>

              <Field
                label="Input price (USD per 1M tokens)"
                help="What you pay for what the app sends. Copy it from the provider's pricing page for this exact model; the app cannot look it up."
              >
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.input}
                  onChange={(event) => set({ input: event.target.value })}
                />
              </Field>

              <Field label="Output price (USD per 1M tokens)" help="What you pay for what the model writes (usually several times the input price).">
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.output}
                  onChange={(event) => set({ output: event.target.value })}
                />
              </Field>

              <Field
                label="Reasoning effort"
                help="How long a thinking model thinks before it writes. Its thinking is billed as output and counts toward the reply cap. For scripts, none or low is usually enough. Leave unsent for models that do not think."
              >
                <select
                  value={form.effort}
                  onChange={(event) => set({ effort: event.target.value as ReasoningEffort })}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
                >
                  {REASONING_EFFORTS.map((effort) => (
                    <option key={effort || "unset"} value={effort}>
                      {EFFORT_LABEL[effort]}
                    </option>
                  ))}
                </select>
              </Field>

              <Field
                label="Temperature (creativity)"
                help="Low (near 0) is predictable and repeatable; 0.7–1 is more varied. Leave empty to not send it, which thinking models require."
              >
                <Input
                  type="number"
                  min={0}
                  max={2}
                  step="0.1"
                  value={form.temperature}
                  placeholder="not sent"
                  onChange={(event) => set({ temperature: event.target.value })}
                />
              </Field>
            </div>

            {zeroPrices && form.provider === "openai" ? (
              <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                Both prices are 0. Generation will refuse to run until you enter them: with
                no price the budget guard cannot protect you.
              </p>
            ) : null}

            <SaveRow
              pending={save.isPending}
              saved={justSaved}
              error={formError ?? (save.error ? (save.error as Error).message : null)}
              onSave={() => save.mutate()}
              disabled={Boolean(formError)}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

// --- Voice ----------------------------------------------------------------

function VoiceCard() {
  const queryClient = useQueryClient();
  const current = useQuery({ queryKey: ["settings", "voice"], queryFn: () => api.voiceSettings() });
  const models = useQuery({
    queryKey: ["settings", "voice", "models"],
    queryFn: () => api.voiceModels(),
    enabled: current.data?.keySet === true,
    retry: false,
    staleTime: 5 * 60_000,
  });

  const [provider, setProvider] = useState<VoiceProviderName>("mock");
  const [modelId, setModelId] = useState<string | null>(null);
  const [creditFactor, setCreditFactor] = useState<number>(1);
  const [price, setPrice] = useState<string>("");
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    const data = current.data;
    if (!data || modelId !== null) return;
    setProvider(data.settings.provider);
    setModelId(data.settings.modelId);
    setCreditFactor(data.settings.creditFactor);
    setPrice(String(data.settings.usdPer1kCredits));
  }, [current.data, modelId]);

  const parsed = voiceSettingsSchema.safeParse({
    provider,
    modelId: modelId ?? "",
    usdPer1kCredits: Number(price),
    creditFactor,
  });
  const formError = parsed.success ? null : (parsed.error.issues[0]?.message ?? "Check the values");
  const costPer1kChars = parsed.success ? parsed.data.usdPer1kCredits * parsed.data.creditFactor : null;

  const save = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new Error(formError ?? "Check the values");
      return api.saveVoiceSettings(parsed.data);
    },
    onSuccess: async () => {
      setJustSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["settings", "voice"] });
    },
  });

  const data = current.data;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Voice</CardTitle>
          {data ? (
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={data.settings.provider === "elevenlabs" ? "success" : "warning"}>
                {data.settings.provider === "elevenlabs" ? "real voice (ElevenLabs)" : "placeholder beeps"}
              </Badge>
              <KeyBadge set={data.keySet} name="ELEVENLABS_API_KEY" />
              <Badge tone="muted">{data.saved ? "saved here" : "from .env"}</Badge>
            </div>
          ) : null}
        </div>
        <CardDescription>
          The voice model and what it costs. The narrator itself is chosen per project, on the
          project's Voice step.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {current.isLoading || modelId === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <Field
              label="Who speaks"
              help="Placeholder makes plain beeps (free) and ignores the narrator you pick. ElevenLabs makes the real narration and uses your credits."
            >
              <select
                value={provider}
                onChange={(event) => {
                  setJustSaved(false);
                  setProvider(event.target.value as VoiceProviderName);
                }}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 md:w-1/2"
              >
                <option value="mock">Placeholder beeps — free, not a real voice</option>
                <option value="elevenlabs">ElevenLabs — real narration, uses credits</option>
              </select>
            </Field>
            {provider === "elevenlabs" && data && !data.keySet ? (
              <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                There is no <code>ELEVENLABS_API_KEY</code> in .env, so voice generation will fail.
                Add the key and restart the app.
              </p>
            ) : null}

            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="Voice model"
                help={
                  models.isError
                    ? `Could not load the model list (${(models.error as Error).message}).`
                    : "Flash costs half the credits of Multilingual. Only models that speak Indonesian are shown first."
                }
              >
                <select
                  value={modelId}
                  onChange={(event) => {
                    const chosen = models.data?.models.find((model) => model.id === event.target.value);
                    setJustSaved(false);
                    setModelId(event.target.value);
                    if (chosen) setCreditFactor(chosen.creditFactor);
                  }}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
                >
                  {!models.data?.models.some((model) => model.id === modelId) ? (
                    <option value={modelId}>{modelId}</option>
                  ) : null}
                  {models.data?.models.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name} — {model.creditFactor}× credits
                      {model.supportsIndonesian ? " — Indonesian ✓" : " — no Indonesian"}
                    </option>
                  ))}
                </select>
              </Field>

              <Field
                label="Value of 1,000 credits (USD)"
                help="Your plan price ÷ its credits × 1,000. Starter: $6 ÷ 30,000 × 1,000 = 0.20. Use the plan you actually pay for."
              >
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={price}
                  onChange={(event) => {
                    setJustSaved(false);
                    setPrice(event.target.value);
                  }}
                />
              </Field>
            </div>

            {costPer1kChars !== null ? (
              <p className="text-xs text-muted-foreground">
                That is about <strong className="text-foreground">${costPer1kChars.toFixed(3)}</strong> per
                1,000 characters of narration (a 60-second video is roughly 800–1,000 characters).
              </p>
            ) : null}

            <SaveRow
              pending={save.isPending}
              saved={justSaved}
              error={formError ?? (save.error ? (save.error as Error).message : null)}
              onSave={() => save.mutate()}
              disabled={Boolean(formError)}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

// --- Pictures ---------------------------------------------------------------

/** A 1080x1920 picture is about 2.07 megapixels. */
const PICTURE_MEGAPIXELS = (1080 * 1920) / 1_000_000;

function PicturesCard() {
  const queryClient = useQueryClient();
  const current = useQuery({ queryKey: ["settings", "images"], queryFn: () => api.imageSettings() });

  const [form, setForm] = useState<{
    provider: ImageProviderName;
    tier: ImageTier;
    draftModel: string;
    finalModel: string;
    draftPrice: string;
    finalPrice: string;
  } | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    const data = current.data;
    if (!data || form) return;
    const s = data.settings;
    setForm({
      provider: s.provider,
      tier: s.tier,
      draftModel: s.draftModel,
      finalModel: s.finalModel,
      draftPrice: String(s.draftUsdPerMegapixel),
      finalPrice: String(s.finalUsdPerMegapixel),
    });
  }, [current.data, form]);

  const parsed = form
    ? imageSettingsSchema.safeParse({
        provider: form.provider,
        tier: form.tier,
        draftModel: form.draftModel,
        finalModel: form.finalModel,
        draftUsdPerMegapixel: Number(form.draftPrice),
        finalUsdPerMegapixel: Number(form.finalPrice),
      })
    : null;
  const formError =
    parsed && !parsed.success ? (parsed.error.issues[0]?.message ?? "Check the values") : null;

  const save = useMutation({
    mutationFn: () => {
      if (!parsed?.success) throw new Error(formError ?? "Check the values");
      return api.saveImageSettings(parsed.data);
    },
    onSuccess: async () => {
      setJustSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["settings", "images"] });
    },
  });

  const data = current.data;
  const set = (patch: Partial<NonNullable<typeof form>>) => {
    setJustSaved(false);
    setForm((previous) => (previous ? { ...previous, ...patch } : previous));
  };
  const activePrice = form ? Number(form.tier === "final" ? form.finalPrice : form.draftPrice) : 0;
  const perPicture = Number.isFinite(activePrice) ? activePrice * PICTURE_MEGAPIXELS : null;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Pictures</CardTitle>
          {data ? (
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={data.settings.provider === "fal" ? "success" : "warning"}>
                {data.settings.provider === "fal" ? "real pictures (fal)" : "placeholder art"}
              </Badge>
              <KeyBadge set={data.keySet} name="FAL_KEY" />
              <Badge tone="muted">{data.saved ? "saved here" : "from .env"}</Badge>
            </div>
          ) : null}
        </div>
        <CardDescription>
          Draws one picture per scene (and a few alternatives to choose from). Each picture is
          charged by its size, in megapixels.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {current.isLoading || !form ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="Who draws"
                help="Placeholder art is flat free graphics, not a real picture. fal makes real pictures and charges per picture."
              >
                <select
                  value={form.provider}
                  onChange={(event) => set({ provider: event.target.value as ImageProviderName })}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
                >
                  <option value="mock">Placeholder art — free, not real pictures</option>
                  <option value="fal">fal — real pictures, charged per picture</option>
                </select>
              </Field>

              <Field
                label="Quality"
                help="Draft is the fast cheap model, good for trying ideas. Final uses the better model for every picture and costs several times more."
              >
                <select
                  value={form.tier}
                  onChange={(event) => set({ tier: event.target.value as ImageTier })}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
                >
                  <option value="draft">Draft — fast and cheap</option>
                  <option value="final">Final — better quality, costs more</option>
                </select>
              </Field>

              <Field label="Draft model" help="The fal model used for Draft.">
                <Input
                  value={form.draftModel}
                  onChange={(event) => set({ draftModel: event.target.value })}
                  spellCheck={false}
                />
              </Field>

              <Field label="Final model" help="The fal model used for Final.">
                <Input
                  value={form.finalModel}
                  onChange={(event) => set({ finalModel: event.target.value })}
                  spellCheck={false}
                />
              </Field>

              <Field
                label="Draft price (USD per megapixel)"
                help="From fal's pricing page for the draft model. Checked against fal's usage page on 2026-12-04: it does not round up (it billed 2.00 megapixels per 1072×1920 picture)."
              >
                <Input
                  type="number"
                  min={0}
                  step="0.001"
                  value={form.draftPrice}
                  onChange={(event) => set({ draftPrice: event.target.value })}
                />
              </Field>

              <Field
                label="Final price (USD per megapixel)"
                help="From fal's pricing page for the final model. Its docs disagree on per megapixel versus per picture, so check the live page before using Final."
              >
                <Input
                  type="number"
                  min={0}
                  step="0.001"
                  value={form.finalPrice}
                  onChange={(event) => set({ finalPrice: event.target.value })}
                />
              </Field>
            </div>

            {perPicture !== null ? (
              <p className="text-xs text-muted-foreground">
                That is about <strong className="text-foreground">${perPicture.toFixed(3)}</strong> per
                picture ({PICTURE_MEGAPIXELS.toFixed(1)} megapixels), or about{" "}
                <strong className="text-foreground">${(perPicture * 20).toFixed(2)}</strong> for 2 choices on each
                of 10 scenes.
              </p>
            ) : null}

            {form.provider === "fal" && data && !data.keySet ? (
              <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                There is no <code>FAL_KEY</code> in .env, so picture generation will fail. Add the
                key and restart the app.
              </p>
            ) : null}

            <SaveRow
              pending={save.isPending}
              saved={justSaved}
              error={formError ?? (save.error ? (save.error as Error).message : null)}
              onSave={() => save.mutate()}
              disabled={Boolean(formError)}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

// --- Generated clips ----------------------------------------------------------

function ClipsCard() {
  const queryClient = useQueryClient();
  const current = useQuery({ queryKey: ["settings", "clips"], queryFn: () => api.clipSettings() });
  const [form, setForm] = useState<{
    provider: ClipProviderName;
    endpoint: string;
    resolution: "480p" | "720p";
    price: string;
    maxSeconds: string;
    referenceModel: string;
    referenceQuality: "low" | "medium" | "high";
    referencePrice: string;
  } | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    const data = current.data;
    if (!data || form) return;
    const s = data.settings;
    setForm({
      provider: s.provider,
      endpoint: s.endpoint,
      resolution: s.resolution,
      price: String(s.usdPer1kTokens),
      maxSeconds: String(s.maxClipSeconds),
      referenceModel: s.referenceModel,
      referenceQuality: s.referenceQuality,
      referencePrice: String(s.referenceUsdPerImage),
    });
  }, [current.data, form]);

  const parsed = form
    ? clipSettingsSchema.safeParse({
        provider: form.provider,
        endpoint: form.endpoint,
        resolution: form.resolution,
        usdPer1kTokens: Number(form.price),
        maxClipSeconds: Number(form.maxSeconds),
        referenceModel: form.referenceModel,
        referenceQuality: form.referenceQuality,
        referenceUsdPerImage: Number(form.referencePrice),
      })
    : null;
  const formError = parsed && !parsed.success ? (parsed.error.issues[0]?.message ?? "Check the values") : null;

  const save = useMutation({
    mutationFn: () => {
      if (!parsed?.success) throw new Error(formError ?? "Check the values");
      return api.saveClipSettings(parsed.data);
    },
    onSuccess: async () => {
      setJustSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["settings", "clips"] });
      await queryClient.invalidateQueries({ queryKey: ["quote"] });
    },
  });

  const data = current.data;
  const set = (patch: Partial<NonNullable<typeof form>>) => {
    setJustSaved(false);
    setForm((previous) => (previous ? { ...previous, ...patch } : previous));
  };
  // A clip is width x height x frames / 1024 tokens; 480p in 9:16 came back 496x864.
  const perSecond = form
    ? ((form.resolution === "480p" ? 496 * 864 : 1280 * 720) * 24 * Number(form.price)) / 1024 / 1000
    : null;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Generated clips</CardTitle>
          {data ? (
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={data.settings.provider === "fal" ? "success" : "warning"}>
                {data.settings.provider === "fal" ? "real clips (fal)" : "placeholder clips"}
              </Badge>
              <KeyBadge set={data.keySet} name="FAL_KEY" />
              <Badge tone="muted">{data.saved ? "saved here" : "from .env"}</Badge>
            </div>
          ) : null}
        </div>
        <CardDescription>
          Talking clips for a clips workflow, made from reference pictures and a voice line. Billed per clip by its length;
          reference pictures are billed per picture.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {current.isLoading || !form ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Who makes the clips" help="Placeholder clips are a tiny free test video. fal makes real clips and charges per clip.">
                <select
                  value={form.provider}
                  onChange={(event) => set({ provider: event.target.value as ClipProviderName })}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
                >
                  <option value="mock">Placeholder clips: free, not real video</option>
                  <option value="fal">fal: real clips, charged per clip</option>
                </select>
              </Field>
              <Field label="Resolution" help="480p is the draft quality that was tested. 720p costs more than twice as much.">
                <select
                  value={form.resolution}
                  onChange={(event) => set({ resolution: event.target.value as "480p" | "720p" })}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
                >
                  <option value="480p">480p: draft</option>
                  <option value="720p">720p</option>
                </select>
              </Field>
              <Field label="Clip model (fal endpoint)" help="Takes reference pictures, a voice line and a prompt.">
                <Input value={form.endpoint} onChange={(event) => set({ endpoint: event.target.value })} spellCheck={false} />
              </Field>
              <Field label="Price (USD per 1,000 tokens)" help="From fal's pricing page. Checked against fal's dashboard: it billed a 5 second 480p clip $0.567146.">
                <Input type="number" min={0} step="0.0001" value={form.price} onChange={(event) => set({ price: event.target.value })} />
              </Field>
              <Field label="Longest clip (seconds)" help="The model allows 4 to 15.">
                <Input type="number" min={4} max={15} step="1" value={form.maxSeconds} onChange={(event) => set({ maxSeconds: event.target.value })} />
              </Field>
              <Field label="Reference picture model" help="Makes the reference pictures.">
                <Input value={form.referenceModel} onChange={(event) => set({ referenceModel: event.target.value })} spellCheck={false} />
              </Field>
              <Field label="Reference picture quality" help="Medium looked right in testing and costs a quarter of High.">
                <select
                  value={form.referenceQuality}
                  onChange={(event) => set({ referenceQuality: event.target.value as "low" | "medium" | "high" })}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </Field>
              <Field label="Reference picture price (USD each)" help="From fal's price table for the model and quality.">
                <Input type="number" min={0} step="0.001" value={form.referencePrice} onChange={(event) => set({ referencePrice: event.target.value })} />
              </Field>
            </div>

            {perSecond !== null && Number.isFinite(perSecond) ? (
              <p className="text-xs text-muted-foreground">
                That is about <strong className="text-foreground">${perSecond.toFixed(3)}</strong> per second of clip, or about{" "}
                <strong className="text-foreground">${(perSecond * 10).toFixed(2)}</strong> for a 10 second clip.
              </p>
            ) : null}

            {form.provider === "fal" && data && !data.keySet ? (
              <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                There is no <code>FAL_KEY</code> in .env, so clip generation will fail. Add the key and restart the app.
              </p>
            ) : null}

            <SaveRow
              pending={save.isPending}
              saved={justSaved}
              error={formError ?? (save.error ? (save.error as Error).message : null)}
              onSave={() => save.mutate()}
              disabled={Boolean(formError)}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

// --- Budget -----------------------------------------------------------------

function BudgetCard() {
  const queryClient = useQueryClient();
  const current = useQuery({ queryKey: ["settings", "budget"], queryFn: () => api.budgetSettings() });
  const [values, setValues] = useState<{ alert: string; user: string; install: string } | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    if (current.data && values === null) {
      const { perVideoAlertUsd, userMonthlyLimitUsd, installMonthlyLimitUsd } = current.data.settings;
      setValues({
        alert: String(perVideoAlertUsd),
        user: String(userMonthlyLimitUsd),
        install: String(installMonthlyLimitUsd),
      });
    }
  }, [current.data, values]);

  const parsed = budgetSettingsSchema.safeParse({
    perVideoAlertUsd: Number(values?.alert ?? ""),
    userMonthlyLimitUsd: Number(values?.user ?? ""),
    installMonthlyLimitUsd: Number(values?.install ?? ""),
  });
  const formError = parsed.success ? null : "Enter dollar amounts of 0 or more (up to 100000)";

  const save = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new Error(formError ?? "Check the value");
      return api.saveBudgetSettings(parsed.data);
    },
    onSuccess: async () => {
      setJustSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["settings", "budget"] });
      await queryClient.invalidateQueries({ queryKey: ["spend"] });
    },
  });

  const set = (key: "alert" | "user" | "install") => (event: React.ChangeEvent<HTMLInputElement>) => {
    setJustSaved(false);
    setValues((previous) => (previous ? { ...previous, [key]: event.target.value } : previous));
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Spending limits</CardTitle>
          {current.data ? (
            <Badge tone="muted">{current.data.saved ? "saved here" : "from .env"}</Badge>
          ) : null}
        </div>
        <CardDescription>
          Nothing here stops you from redoing work on purpose, except the monthly limits.
          Every job is also held to the price shown on its button, which stops a runaway
          loop; that has no setting.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {values === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                label="Ask before a video passes (USD)"
                help="When a click would take one video past this total, you are asked to confirm first. Nothing is refused."
              >
                <Input type="number" min={0} step="0.05" value={values.alert} onChange={set("alert")} />
              </Field>
              <Field
                label="Monthly limit per person (USD)"
                help="The most one person may spend in a calendar month (UTC). The owner can give a person their own limit on the Users page."
              >
                <Input type="number" min={0} step="1" value={values.user} onChange={set("user")} />
              </Field>
              <Field
                label="Monthly limit for the install (USD)"
                help="Everyone together. Your provider balances are the outer wall behind it."
              >
                <Input type="number" min={0} step="1" value={values.install} onChange={set("install")} />
              </Field>
            </div>
            <SaveRow
              pending={save.isPending}
              saved={justSaved}
              error={formError ?? (save.error ? (save.error as Error).message : null)}
              onSave={() => save.mutate()}
              disabled={Boolean(formError)}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}
