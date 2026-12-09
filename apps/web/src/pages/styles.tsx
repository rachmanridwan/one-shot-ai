import {
  CAPTION_STYLES,
  DEFAULT_CAPTION_STYLE,
  DEFAULT_REVIEW_CRITERIA,
  DEFAULT_VISUAL_STYLE,
  STYLE_KINDS,
  STYLE_KIND_LABELS,
  STYLE_PAYLOAD_SCHEMAS,
  type Beat,
  type CaptionStylePayload,
  type ContentInput,
  type ContentTypePayload,
  type StyleKind,
  type StyleOption,
  type TonePayload,
  type VisualStylePayload,
} from "@cg/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Copy, ImagePlus, Loader2, Pencil, Plus, RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BeatsPreview, LookPreview, MoodPreview, TonePreview } from "@/components/style-previews";
import { Input, Label, Textarea, fieldClass } from "@/components/ui/field";
import { TERMINAL, useJobRunner } from "@/components/use-job";
import { api, ApiError } from "@/lib/api";
import { stylesQuery } from "@/lib/query";
import { cn, formatUsd } from "@/lib/utils";

/**
 * Every style choice a video can use, in one screen: content types, visual styles,
 * tones, caption styles and music moods. Nothing here is built in. The starter set is
 * ordinary data that can be edited, copied or archived like anything a person adds.
 */

type Draft = {
  /** null while creating. */
  id: string | null;
  kind: StyleKind;
  name: string;
  description: string;
  payload: unknown;
};

function blankPayload(kind: StyleKind): unknown {
  switch (kind) {
    case "content_type":
      return {
        beats: [
          { name: "Setup", share: 50, guidance: "" },
          { name: "Payoff", share: 50, guidance: "" },
        ],
        inputs: [],
        skipHook: false,
        reviewCriteria: [...DEFAULT_REVIEW_CRITERIA],
      } satisfies ContentTypePayload;
    case "visual_style":
      return DEFAULT_VISUAL_STYLE;
    case "tone":
      return { instruction: "" };
    case "caption_style":
      return DEFAULT_CAPTION_STYLE;
    case "music_mood":
      return { mood: "" };
  }
}

const TAB_KEY = "cg:styles-tab";
const readTab = (): StyleKind => {
  try {
    const stored = localStorage.getItem(TAB_KEY);
    return (STYLE_KINDS as readonly string[]).includes(stored ?? "") ? (stored as StyleKind) : "content_type";
  } catch {
    return "content_type";
  }
};

/** Looks and captions are shown as a portrait frame, so their cards are narrower and there are more per row. */
const PORTRAIT: ReadonlySet<StyleKind> = new Set(["visual_style", "caption_style"]);

export function StylesPage() {
  const { data, isPending, isError } = useQuery(stylesQuery);
  const [kind, setKind] = useState<StyleKind>(readTab);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const queryClient = useQueryClient();
  const options = data?.options ?? [];
  const list = options.filter((option) => option.kind === kind);
  const label = STYLE_KIND_LABELS[kind];

  // Sample pictures: one paid job for the styles that have none, or for one style to redo.
  // The job belongs to no project, so the runner is given none.
  const runner = useJobRunner("");
  const missing = options.filter((option) => option.kind === "visual_style" && option.canEdit && !option.previewUrl);
  const missingPrice = useQuery({
    queryKey: ["style-preview-quote", missing.map((option) => option.id).join(",")],
    queryFn: () => api.stylePreviewQuote(),
    enabled: missing.length > 0,
    staleTime: 3_000,
  });
  const status = runner.job?.status;
  useEffect(() => {
    if (!status || !TERMINAL.has(status)) return;
    void queryClient.invalidateQueries({ queryKey: ["styles"] });
    void queryClient.invalidateQueries({ queryKey: ["style-preview-quote"] });
  }, [status, queryClient]);
  // A caption is easiest to judge over a real picture, so caption cards use one that exists.
  const samplePicture = options.find((option) => option.kind === "visual_style" && option.previewUrl)?.previewUrl ?? null;

  function chooseTab(next: StyleKind) {
    setKind(next);
    setDraft(null);
    setError(null);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      // Remembering the tab is a convenience; the page works without it.
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Styles"
        description="The choices a project can use. Pick a kind, and see each one before you use it."
        actions={
          <Button
            onClick={() => {
              setError(null);
              setDraft({ id: null, kind, name: "", description: "", payload: blankPayload(kind) });
            }}
          >
            <Plus />
            Add {label.singular.toLowerCase()}
          </Button>
        }
      />

      <div role="tablist" aria-label="Kinds of style" className="flex flex-wrap gap-1.5">
        {STYLE_KINDS.map((value) => {
          const count = options.filter((option) => option.kind === value).length;
          const active = value === kind;
          return (
            <button
              key={value}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => chooseTab(value)}
              className={cn(
                "min-h-8 rounded-md border px-3 py-1 text-[12.5px] font-medium transition-[transform,background-color,color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]",
                active
                  ? "border-primary bg-primary-soft text-primary"
                  : "border-input bg-card text-secondary-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted [@media(hover:hover)_and_(pointer:fine)]:hover:text-foreground",
              )}
            >
              {STYLE_KIND_LABELS[value].plural} <span className="font-mono text-[11px] opacity-70">{count}</span>
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{label.hint}</p>

      {kind === "visual_style" && (missing.length > 0 || runner.running) ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-3.5 py-3">
          <p className="text-xs text-secondary-foreground">
            {runner.running
              ? "Making sample pictures. Each one is the same scene drawn in that style."
              : `${missing.length} of these styles ${missing.length === 1 ? "has" : "have"} no sample picture yet. Each one draws the same scene in that style, so you can compare them.`}
          </p>
          <Button
            size="sm"
            disabled={runner.running || missing.length === 0}
            onClick={() => void runner.run((confirm) => api.generateStylePreviews(undefined, confirm))}
          >
            {runner.running ? <Loader2 className="animate-spin" /> : <ImagePlus />}
            {runner.running ? "Making pictures…" : `Make ${missing.length} ${missing.length === 1 ? "picture" : "pictures"}`}
            {!runner.running && missingPrice.data && missingPrice.data.quoteUsd > 0 ? (
              <span className="font-mono text-[11px] opacity-80">· {formatUsd(missingPrice.data.quoteUsd)}</span>
            ) : null}
          </Button>
        </div>
      ) : null}
      {runner.error ? <p className="text-xs text-destructive">{runner.error}</p> : null}
      {runner.job?.status === "failed" ? <p className="text-xs text-destructive">{runner.job.error}</p> : null}

      {error ? (
        <p className="rounded-lg border border-destructive/20 bg-destructive/8 px-3.5 py-3 text-sm text-destructive">{error}</p>
      ) : null}
      {isError ? <p className="text-sm text-destructive">Could not load the styles.</p> : null}

      {draft ? (
        <StyleEditor key={draft.id ?? `new-${draft.kind}`} draft={draft} onClose={() => setDraft(null)} onError={setError} />
      ) : null}

      {isPending ? <p className="text-muted-foreground">Loading…</p> : null}

      <div
        className={cn(
          "grid gap-4",
          PORTRAIT.has(kind)
            ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6"
            : "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4",
        )}
      >
        {list.map((option) => (
          <StyleCard
            key={option.id}
            option={option}
            samplePicture={samplePicture}
            busy={runner.running}
            onRemake={() => void runner.run((confirm) => api.generateStylePreviews([option.id], confirm))}
            onEdit={setDraft}
            onError={setError}
          />
        ))}
      </div>

      {list.length === 0 && !isPending ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          None yet. Projects use the plain default for this choice.
        </p>
      ) : null}
    </div>
  );
}

/** What to show for a style: its look drawn by the real renderer, or its contents drawn small. */
function StylePreview({ option, samplePicture }: { option: StyleOption; samplePicture: string | null }) {
  const payload = (option.payload ?? {}) as Record<string, unknown>;
  switch (option.kind) {
    case "visual_style": {
      const parsed = STYLE_PAYLOAD_SCHEMAS.visual_style.safeParse(payload);
      return <LookPreview theme={parsed.success ? parsed.data.theme : undefined} imageUrl={option.previewUrl} />;
    }
    case "caption_style": {
      const parsed = STYLE_PAYLOAD_SCHEMAS.caption_style.safeParse(payload);
      return <LookPreview caption={parsed.success ? parsed.data : undefined} imageUrl={samplePicture} />;
    }
    case "content_type": {
      const parsed = STYLE_PAYLOAD_SCHEMAS.content_type.safeParse(payload);
      return parsed.success ? <BeatsPreview payload={parsed.data} /> : null;
    }
    case "tone":
      return <TonePreview instruction={String((payload as Partial<TonePayload>).instruction ?? "")} />;
    case "music_mood":
      return <MoodPreview mood={String(payload.mood ?? "")} />;
  }
}

function StyleCard({
  option,
  samplePicture,
  busy: jobBusy,
  onRemake,
  onEdit,
  onError,
}: {
  option: StyleOption;
  samplePicture: string | null;
  busy: boolean;
  onRemake: () => void;
  onEdit: (draft: Draft) => void;
  onError: (message: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["styles"] });
  const fail = (cause: unknown) => onError(cause instanceof ApiError ? cause.message : "That did not work.");

  const duplicate = useMutation({
    mutationFn: () => api.duplicateStyle(option.id),
    onMutate: () => onError(null),
    onSuccess: refresh,
    onError: fail,
  });
  const archive = useMutation({
    mutationFn: () => api.archiveStyle(option.id),
    onMutate: () => onError(null),
    onSuccess: refresh,
    onError: fail,
  });
  const busy = duplicate.isPending || archive.isPending;
  const portrait = PORTRAIT.has(option.kind);

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
      {portrait ? (
        <div className="bg-secondary p-2">
          <StylePreview option={option} samplePicture={samplePicture} />
        </div>
      ) : (
        <div className="min-h-[104px] border-b border-border/60 bg-muted p-3">
          <StylePreview option={option} samplePicture={samplePicture} />
        </div>
      )}
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <div className="min-w-0">
          <strong className="line-clamp-1 text-sm font-semibold">{option.name}</strong>
          <div className="mt-0.5 flex flex-wrap gap-1 text-[11px] text-muted-foreground">
            {option.isSeed ? <span>starter</span> : null}
            {option.mine ? <span className="font-medium text-primary">· mine</span> : null}
            {option.shared && !option.mine && !option.isSeed ? <span>· shared</span> : null}
          </div>
        </div>
        {option.description ? <p className="line-clamp-2 text-xs leading-snug text-muted-foreground">{option.description}</p> : null}
        <div className="mt-auto flex items-center gap-0.5 pt-1">
          {option.canEdit ? (
            <IconAction
              label={`Edit ${option.name}`}
              disabled={busy}
              onClick={() =>
                onEdit({ id: option.id, kind: option.kind, name: option.name, description: option.description, payload: option.payload })
              }
            >
              <Pencil />
            </IconAction>
          ) : null}
          {option.kind === "visual_style" && option.canEdit ? (
            <IconAction
              label={option.previewUrl ? `Make the sample picture of ${option.name} again` : `Make a sample picture for ${option.name}`}
              disabled={busy || jobBusy}
              onClick={onRemake}
            >
              {option.previewUrl ? <RefreshCw /> : <ImagePlus />}
            </IconAction>
          ) : null}
          <IconAction label={`Copy ${option.name}`} disabled={busy} onClick={() => duplicate.mutate()}>
            {duplicate.isPending ? <Loader2 className="animate-spin" /> : <Copy />}
          </IconAction>
          {option.canEdit ? (
            <IconAction
              label={`Archive ${option.name}`}
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Archive "${option.name}"? Projects that use it keep working, and it leaves the lists.`)) {
                  archive.mutate();
                }
              }}
            >
              {archive.isPending ? <Loader2 className="animate-spin" /> : <Archive />}
            </IconAction>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function IconAction({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-7 place-items-center rounded-md text-muted-foreground transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.94] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent [@media(hover:hover)_and_(pointer:fine)]:hover:text-foreground"
    >
      {children}
    </button>
  );
}

// --- Editor -------------------------------------------------------------------

function StyleEditor({
  draft: initial,
  onClose,
  onError,
}: {
  draft: Draft;
  onClose: () => void;
  onError: (message: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const label = STYLE_KIND_LABELS[draft.kind];

  const save = useMutation({
    mutationFn: () =>
      draft.id === null
        ? api.createStyle({
            kind: draft.kind,
            name: draft.name,
            description: draft.description,
            payload: draft.payload,
          })
        : api.updateStyle(draft.id, {
            name: draft.name,
            description: draft.description,
            payload: draft.payload,
          }),
    onSuccess: async () => {
      onError(null);
      await queryClient.invalidateQueries({ queryKey: ["styles"] });
      onClose();
    },
    onError: (cause) =>
      setProblem(cause instanceof ApiError ? cause.message : "Could not save."),
  });

  function submit() {
    setProblem(null);
    if (draft.name.trim().length === 0) {
      setProblem("Give it a name.");
      return;
    }
    const parsed = STYLE_PAYLOAD_SCHEMAS[draft.kind].safeParse(draft.payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setProblem(issue ? `${issue.path.join(" › ") || label.singular}: ${issue.message}` : "Check the fields.");
      return;
    }
    // Send the cleaned values (trimmed, defaults filled in).
    setDraft((current) => ({ ...current, payload: parsed.data }));
    save.mutate();
  }

  const setPayload = (payload: unknown) => setDraft((current) => ({ ...current, payload }));

  return (
    <Card className="border-primary/40">
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>
            {draft.id === null ? "New" : "Edit"} {label.singular.toLowerCase()}
          </CardTitle>
          <CardDescription>{label.hint}</CardDescription>
        </div>
        <Button size="icon" variant="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </CardHeader>
      <CardContent className="grid gap-3.5">
        <div className="grid gap-3.5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="style-name">Name</Label>
            <Input
              id="style-name"
              value={draft.name}
              maxLength={80}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="style-description">Description (optional)</Label>
            <Input
              id="style-description"
              value={draft.description}
              maxLength={300}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
          </div>
        </div>

        {draft.kind === "content_type" ? (
          <ContentTypeFields value={draft.payload as ContentTypePayload} onChange={setPayload} />
        ) : null}
        {draft.kind === "visual_style" ? (
          <div className="flex flex-wrap gap-4">
            <div className="w-32 shrink-0">
              <LookPreview theme={(draft.payload as VisualStylePayload).theme} />
            </div>
            <div className="min-w-[16rem] flex-1">
              <VisualStyleFields value={draft.payload as VisualStylePayload} onChange={setPayload} />
            </div>
          </div>
        ) : null}
        {draft.kind === "tone" ? (
          <div className="space-y-1.5">
            <Label htmlFor="tone-instruction">Instruction to the writer</Label>
            <Textarea
              id="tone-instruction"
              value={(draft.payload as { instruction: string }).instruction}
              maxLength={400}
              onChange={(event) => setPayload({ instruction: event.target.value })}
            />
          </div>
        ) : null}
        {draft.kind === "caption_style" ? (
          <div className="flex flex-wrap gap-4">
            <div className="w-32 shrink-0">
              <LookPreview caption={draft.payload as CaptionStylePayload} />
            </div>
            <div className="min-w-[16rem] flex-1">
              <CaptionFields value={draft.payload as CaptionStylePayload} onChange={setPayload} />
            </div>
          </div>
        ) : null}
        {draft.kind === "music_mood" ? (
          <div className="space-y-1.5">
            <Label htmlFor="music-mood">Mood</Label>
            <Input
              id="music-mood"
              value={(draft.payload as { mood: string }).mood}
              maxLength={60}
              placeholder="e.g. warm, slow, acoustic"
              onChange={(event) => setPayload({ mood: event.target.value })}
            />
          </div>
        ) : null}

        {problem ? (
          <p className="rounded-lg border border-destructive/20 bg-destructive/8 px-3 py-2.5 text-xs text-destructive">
            {problem}
          </p>
        ) : null}

        <div className="flex items-center gap-2">
          <Button size="sm" disabled={save.isPending} onClick={submit}>
            {save.isPending ? <Loader2 className="animate-spin" /> : null}
            Save
          </Button>
          <Button size="sm" variant="ghost" disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function ContentTypeFields({
  value,
  onChange,
}: {
  value: ContentTypePayload;
  onChange: (next: ContentTypePayload) => void;
}) {
  const setBeat = (index: number, patch: Partial<Beat>) =>
    onChange({
      ...value,
      beats: value.beats.map((beat, at) => (at === index ? { ...beat, ...patch } : beat)),
    });
  const setInput = (index: number, patch: Partial<ContentInput>) =>
    onChange({
      ...value,
      inputs: value.inputs.map((input, at) => (at === index ? { ...input, ...patch } : input)),
    });

  return (
    <div className="grid gap-4">
      <div className="space-y-2">
        <Label>Parts of the video, in order</Label>
        <p className="text-[11px] text-muted-foreground">
          The share is roughly how much of the running time the part takes. Guidance tells the writer what belongs in it.
        </p>
        {value.beats.map((beat, index) => (
          <div key={index} className="grid gap-2 rounded-md border border-border/60 bg-muted p-2.5 sm:grid-cols-[10rem_5rem_1fr_auto]">
            <Input
              value={beat.name}
              maxLength={40}
              placeholder="Name"
              aria-label={`Part ${index + 1} name`}
              onChange={(event) => setBeat(index, { name: event.target.value })}
            />
            <Input
              type="number"
              min={1}
              max={100}
              value={beat.share}
              aria-label={`Part ${index + 1} share in percent`}
              onChange={(event) => setBeat(index, { share: Number(event.target.value) })}
            />
            <Input
              value={beat.guidance}
              maxLength={300}
              placeholder="What belongs here"
              aria-label={`Part ${index + 1} guidance`}
              onChange={(event) => setBeat(index, { guidance: event.target.value })}
            />
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Remove part ${index + 1}`}
              disabled={value.beats.length <= 1}
              onClick={() => onChange({ ...value, beats: value.beats.filter((_, at) => at !== index) })}
            >
              <X />
            </Button>
          </div>
        ))}
        <Button
          size="sm"
          variant="outline"
          disabled={value.beats.length >= 8}
          onClick={() => onChange({ ...value, beats: [...value.beats, { name: "", share: 20, guidance: "" }] })}
        >
          <Plus />
          Add a part
        </Button>
      </div>

      <div className="space-y-2">
        <Label>Extra details asked on a new project</Label>
        {value.inputs.map((input, index) => (
          <div key={index} className="grid gap-2 rounded-md border border-border/60 bg-muted p-2.5 sm:grid-cols-[9rem_1fr_8rem_auto_auto]">
            <Input
              value={input.key}
              maxLength={24}
              placeholder="key"
              aria-label={`Detail ${index + 1} key`}
              onChange={(event) => setInput(index, { key: event.target.value })}
            />
            <Input
              value={input.label}
              maxLength={60}
              placeholder="Question shown to the person"
              aria-label={`Detail ${index + 1} label`}
              onChange={(event) => setInput(index, { label: event.target.value })}
            />
            <select
              value={input.kind}
              aria-label={`Detail ${index + 1} type`}
              className={cn(fieldClass, "h-8")}
              onChange={(event) => setInput(index, { kind: event.target.value as ContentInput["kind"] })}
            >
              <option value="text">Short text</option>
              <option value="longtext">Long text</option>
              <option value="number">Number</option>
            </select>
            <label className="flex items-center gap-1.5 text-xs text-secondary-foreground">
              <input
                type="checkbox"
                checked={input.required}
                onChange={(event) => setInput(index, { required: event.target.checked })}
              />
              Required
            </label>
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Remove detail ${index + 1}`}
              onClick={() => onChange({ ...value, inputs: value.inputs.filter((_, at) => at !== index) })}
            >
              <X />
            </Button>
          </div>
        ))}
        <Button
          size="sm"
          variant="outline"
          disabled={value.inputs.length >= 4}
          onClick={() =>
            onChange({
              ...value,
              inputs: [...value.inputs, { key: "", label: "", kind: "text", required: false }],
            })
          }
        >
          <Plus />
          Add a detail
        </Button>
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="review-criteria">What a review scores</Label>
          <Input
            id="review-criteria"
            value={value.reviewCriteria.join(", ")}
            placeholder="hook, pacing, clarity"
            onChange={(event) =>
              onChange({
                ...value,
                reviewCriteria: event.target.value
                  .split(",")
                  .map((part) => part.trim().toLowerCase())
                  .filter((part) => part.length > 0),
              })
            }
          />
          <p className="text-[11px] text-muted-foreground">Comma separated, lowercase words.</p>
        </div>
        <label className="flex items-start gap-2 pt-5 text-xs text-secondary-foreground">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={value.skipHook}
            onChange={(event) => onChange({ ...value, skipHook: event.target.checked })}
          />
          <span>
            No separate hook step. The video opens straight into its first part, so step 3 is skipped.
          </span>
        </label>
      </div>
    </div>
  );
}

function VisualStyleFields({
  value,
  onChange,
}: {
  value: VisualStylePayload;
  onChange: (next: VisualStylePayload) => void;
}) {
  const setTheme = (patch: Partial<VisualStylePayload["theme"]>) =>
    onChange({ ...value, theme: { ...value.theme, ...patch } });

  return (
    <div className="grid gap-3.5">
      <div className="space-y-1.5">
        <Label htmlFor="image-style">Picture style</Label>
        <Textarea
          id="image-style"
          value={value.imageStyle}
          maxLength={500}
          placeholder="One sentence of art direction, in English, added to every picture prompt"
          onChange={(event) => onChange({ ...value, imageStyle: event.target.value })}
        />
      </div>
      <div className="grid gap-3.5 sm:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="theme-font">Font</Label>
          <Input
            id="theme-font"
            value={value.theme.fontFamily}
            maxLength={60}
            onChange={(event) => setTheme({ fontFamily: event.target.value })}
          />
        </div>
        {(
          [
            ["background", "Background"],
            ["foreground", "Text"],
            ["accent", "Accent"],
          ] as const
        ).map(([key, text]) => (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={`theme-${key}`}>{text}</Label>
            <input
              id={`theme-${key}`}
              type="color"
              value={value.theme[key]}
              className="h-8 w-full cursor-pointer rounded-md border border-input bg-card p-1"
              onChange={(event) => setTheme({ [key]: event.target.value })}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function CaptionFields({
  value,
  onChange,
}: {
  value: CaptionStylePayload;
  onChange: (next: CaptionStylePayload) => void;
}) {
  return (
    <div className="grid gap-3.5 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor="caption-kind">Look</Label>
        <select
          id="caption-kind"
          value={value.style}
          className={cn(fieldClass, "h-8")}
          onChange={(event) => onChange({ ...value, style: event.target.value as CaptionStylePayload["style"] })}
        >
          {CAPTION_STYLES.map((style) => (
            <option key={style} value={style}>
              {style}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="caption-scale">Text size (share of the frame height)</Label>
        <Input
          id="caption-scale"
          type="number"
          step="0.002"
          min={0.02}
          max={0.12}
          value={value.scale}
          onChange={(event) => onChange({ ...value, scale: Number(event.target.value) })}
        />
      </div>
    </div>
  );
}
