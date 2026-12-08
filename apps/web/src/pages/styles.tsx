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
  type VisualStylePayload,
} from "@cg/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Loader2, Pencil, Plus, Archive, X } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/feedback";
import { Input, Label, Textarea, fieldClass } from "@/components/ui/field";
import { api, ApiError } from "@/lib/api";
import { stylesQuery } from "@/lib/query";
import { cn } from "@/lib/utils";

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

export function StylesPage() {
  const { data, isPending, isError } = useQuery(stylesQuery);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const options = data?.options ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Styles"
        description="The choices a project can use: what kind of video it is, how it looks, how it sounds and how it is captioned. Edit the starter set or add your own."
      />

      {error ? (
        <p className="rounded-lg border border-destructive/20 bg-destructive/8 px-3.5 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {isError ? (
        <p className="text-sm text-destructive">Could not load the styles.</p>
      ) : null}

      {draft ? (
        <StyleEditor
          key={draft.id ?? `new-${draft.kind}`}
          draft={draft}
          onClose={() => setDraft(null)}
          onError={setError}
        />
      ) : null}

      {isPending ? <p className="text-muted-foreground">Loading…</p> : null}

      {STYLE_KINDS.map((kind) => {
        const label = STYLE_KIND_LABELS[kind];
        const list = options.filter((option) => option.kind === kind);
        return (
          <Card key={kind}>
            <CardHeader className="flex-row items-start justify-between gap-3">
              <div>
                <CardTitle>{label.plural}</CardTitle>
                <CardDescription>{label.hint}</CardDescription>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setError(null);
                  setDraft({ id: null, kind, name: "", description: "", payload: blankPayload(kind) });
                }}
              >
                <Plus />
                Add
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              {list.length === 0 && !isPending ? (
                <p className="px-4 pb-4 text-sm text-muted-foreground">
                  None yet. Projects use the plain default for this choice.
                </p>
              ) : (
                list.map((option) => (
                  <OptionRow key={option.id} option={option} onEdit={setDraft} onError={setError} />
                ))
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function summarise(option: StyleOption): string {
  const payload = (option.payload ?? {}) as Record<string, unknown>;
  switch (option.kind) {
    case "content_type": {
      const beats = Array.isArray(payload.beats) ? (payload.beats as Beat[]) : [];
      return beats.map((beat) => beat.name).join(" → ");
    }
    case "visual_style": {
      const theme = (payload.theme ?? {}) as Record<string, string>;
      return `${theme.fontFamily ?? ""}`;
    }
    case "tone":
      return String(payload.instruction ?? "");
    case "caption_style":
      return String(payload.style ?? "");
    case "music_mood":
      return String(payload.mood ?? "");
  }
}

function OptionRow({
  option,
  onEdit,
  onError,
}: {
  option: StyleOption;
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

  const theme =
    option.kind === "visual_style"
      ? ((option.payload as VisualStylePayload | undefined)?.theme ?? null)
      : null;
  const busy = duplicate.isPending || archive.isPending;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border/60 px-4 py-3 last:border-b-0">
      {theme ? (
        <div
          className="flex h-8 w-10 shrink-0 flex-col justify-between overflow-hidden rounded-md border border-border p-1"
          style={{ background: theme.background }}
          aria-hidden
        >
          <span className="h-0.5 w-3/5 rounded-full" style={{ background: theme.foreground }} />
          <span className="h-1 w-full rounded-full" style={{ background: theme.accent }} />
        </div>
      ) : null}
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-1.5">
          <strong className="truncate font-semibold">{option.name}</strong>
          {option.isSeed ? <Badge tone="muted">starter</Badge> : null}
          {option.mine ? <Badge tone="primary">mine</Badge> : null}
          {option.shared && !option.mine ? <Badge tone="muted">shared</Badge> : null}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {option.description || summarise(option)}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        {option.canEdit ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              onEdit({
                id: option.id,
                kind: option.kind,
                name: option.name,
                description: option.description,
                payload: option.payload,
              })
            }
          >
            <Pencil />
            Edit
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => duplicate.mutate()}>
          {duplicate.isPending ? <Loader2 className="animate-spin" /> : <Copy />}
          Copy
        </Button>
        {option.canEdit ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Archive "${option.name}"? Projects that use it keep working, and it leaves the lists.`)) {
                archive.mutate();
              }
            }}
          >
            {archive.isPending ? <Loader2 className="animate-spin" /> : <Archive />}
            Archive
          </Button>
        ) : null}
      </div>
    </div>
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
          <VisualStyleFields value={draft.payload as VisualStylePayload} onChange={setPayload} />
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
          <CaptionFields value={draft.payload as CaptionStylePayload} onChange={setPayload} />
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
