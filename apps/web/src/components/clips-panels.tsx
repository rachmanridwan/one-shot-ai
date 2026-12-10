import {
  CLIP_MAX_SECONDS,
  CLIP_MIN_SECONDS,
  MAX_REFERENCES,
  REFERENCE_ROLES,
  REFERENCE_ROLE_LABELS,
  clipSecondsForVoice,
  countWords,
  referenceLegend,
  speechFit,
  type ReferenceRole,
  type Scene,
  type Workspace,
} from "@cg/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Film, ImagePlus, Loader2, RefreshCw, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EmptyHint, GenerateBar } from "@/components/step-panels";
import { useJobRunner } from "@/components/use-job";
import { useQuote } from "@/components/use-quote";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/feedback";
import { Input, Label, Textarea, fieldClass } from "@/components/ui/field";
import { api } from "@/lib/api";
import { cn, formatUsd, relativeTime } from "@/lib/utils";

/** Panels for the clips pipeline: the clip plan, reference pictures and the clips. */

/**
 * The project's reference pictures in the order the server numbers them (@Image1 is the oldest),
 * so what is shown on screen is what the clip prompt says. The workspace lists assets newest first.
 */
function referencesOf(workspace: Workspace, onlyInUse = false) {
  return workspace.assets
    .filter((asset) => asset.kind === "reference" && (!onlyInUse || asset.isSelected))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

const roleLabel = (role: unknown): string =>
  typeof role === "string" && role in REFERENCE_ROLE_LABELS
    ? REFERENCE_ROLE_LABELS[role as ReferenceRole].toLowerCase()
    : "reference";

// --- Clip plan ---------------------------------------------------------------

export function ClipPlanPanel({ projectId, workspace }: { projectId: string; workspace: Workspace }) {
  const queryClient = useQueryClient();
  const runner = useJobRunner(projectId);
  const price = useQuote(projectId, "clip_plan");
  const [dialogue, setDialogue] = useState(workspace.project.dialogue);
  const [saving, setSaving] = useState(false);
  const saved = workspace.project.dialogue;

  useEffect(() => setDialogue(saved), [saved]);

  async function saveDialogue() {
    if (dialogue === saved) return;
    setSaving(true);
    try {
      await api.updateProject(projectId, { dialogue });
      await queryClient.invalidateQueries({ queryKey: ["workspace", projectId] });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>The words</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <Textarea
            value={dialogue}
            onChange={(event) => setDialogue(event.target.value)}
            onBlur={() => void saveDialogue()}
            className="min-h-28"
            placeholder="The exact words that will be spoken."
            aria-label="Dialogue"
          />
          <p className="text-[11px] text-muted-foreground">
            {countWords(dialogue)} words. The plan may split them across clips but never changes them.
            {saving ? " Saving…" : ""}
          </p>
        </CardContent>
      </Card>

      <GenerateBar
        label="Splits your words into clips and writes a video prompt for each. Planning again adds a new version and keeps this one."
        running={runner.running}
        job={runner.job}
        error={runner.error}
        onRun={() => void runner.run((confirm) => api.generate(projectId, "clip_plan", confirm))}
        priceUsd={price}
        disabled={dialogue.trim().length === 0}
      />

      {workspace.scenes.length === 0 ? (
        <EmptyHint>No clips planned yet.</EmptyHint>
      ) : (
        <div className="space-y-3">
          {workspace.scenes.map((scene, index) => (
            <ClipEditor key={scene.id} projectId={projectId} scene={scene} index={index} />
          ))}
        </div>
      )}
    </div>
  );
}

function ClipEditor({ projectId, scene, index }: { projectId: string; scene: Scene; index: number }) {
  const queryClient = useQueryClient();
  const [narration, setNarration] = useState(scene.narration);
  const [prompt, setPrompt] = useState(scene.clipPrompt);
  const [seconds, setSeconds] = useState(String(scene.clipSeconds ?? ""));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setNarration(scene.narration), [scene.narration]);
  useEffect(() => setPrompt(scene.clipPrompt), [scene.clipPrompt]);
  useEffect(() => setSeconds(String(scene.clipSeconds ?? "")), [scene.clipSeconds]);

  async function save(patch: { narration?: string; clipPrompt?: string; clipSeconds?: number }) {
    setError(null);
    try {
      const result = await api.updateScene(projectId, scene.id, patch);
      queryClient.setQueryData(["workspace", projectId], result.workspace);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
    }
  }

  return (
    <Card>
      <CardContent className="space-y-2.5 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
          <Badge tone="muted">{countWords(narration)} words</Badge>
          <div className="ml-auto flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <label htmlFor={`seconds-${scene.id}`}>Length</label>
            <Input
              id={`seconds-${scene.id}`}
              type="number"
              min={CLIP_MIN_SECONDS}
              max={CLIP_MAX_SECONDS}
              value={seconds}
              onChange={(event) => setSeconds(event.target.value)}
              onBlur={() => {
                const value = Number(seconds);
                if (Number.isInteger(value) && value >= CLIP_MIN_SECONDS && value <= CLIP_MAX_SECONDS && value !== scene.clipSeconds) {
                  void save({ clipSeconds: value });
                } else setSeconds(String(scene.clipSeconds ?? ""));
              }}
              className="h-7 w-16"
            />
            s
          </div>
        </div>
        <div className="space-y-1">
          <div className="eyebrow">Spoken words</div>
          <Textarea
            value={narration}
            onChange={(event) => setNarration(event.target.value)}
            onBlur={() => narration !== scene.narration && void save({ narration })}
            className="min-h-14"
            aria-label={`Words of clip ${index + 1}`}
          />
        </div>
        <div className="space-y-1">
          <div className="eyebrow">Video prompt</div>
          <Textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onBlur={() => prompt !== scene.clipPrompt && void save({ clipPrompt: prompt })}
            className="min-h-24 font-mono text-xs"
            aria-label={`Prompt of clip ${index + 1}`}
          />
        </div>
        {error ? <p className="text-[11px] text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

// --- References --------------------------------------------------------------

export function ReferencesPanel({ projectId, workspace }: { projectId: string; workspace: Workspace }) {
  const queryClient = useQueryClient();
  const runner = useJobRunner(projectId);
  const price = useQuote(projectId, "reference");
  const fileInput = useRef<HTMLInputElement>(null);
  const [role, setRole] = useState<ReferenceRole>("character");
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const references = referencesOf(workspace);
  const full = references.length >= MAX_REFERENCES;

  async function upload(file: File | undefined) {
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const next = await api.uploadReference(projectId, file, role);
      queryClient.setQueryData(["workspace", projectId], next);
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not upload.");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function remove(assetId: string) {
    setError(null);
    try {
      queryClient.setQueryData(["workspace", projectId], await api.deleteReference(projectId, assetId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove it.");
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 pt-5">
          <p className="text-xs text-muted-foreground">
            Every clip is made from these pictures, so who and what appears stays the same. Each one needs a role.
            At least one picture is required, and the main character first.
          </p>
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <div className="space-y-1.5">
              <Label htmlFor="reference-role">This picture is the</Label>
              <select
                id="reference-role"
                value={role}
                onChange={(event) => setRole(event.target.value as ReferenceRole)}
                className={cn(fieldClass, "h-8")}
              >
                {REFERENCE_ROLES.map((value) => (
                  <option key={value} value={value}>
                    {REFERENCE_ROLE_LABELS[value].toLowerCase()}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reference-prompt">Describe it, to make a picture</Label>
              <Textarea
                id="reference-prompt"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                className="min-h-16"
                placeholder="Who or what it shows, how it looks, the setting."
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={runner.running || prompt.trim().length === 0 || full}
              onClick={() =>
                void runner.run((confirm) => api.generateReference(projectId, { role, prompt: prompt.trim() }, confirm))
              }
            >
              {runner.running ? <Loader2 className="animate-spin" /> : <ImagePlus />}
              {runner.running ? "Making…" : "Make the picture"}
              {!runner.running && price !== undefined && price > 0 ? (
                <span className="font-mono text-[11px] opacity-80">· {formatUsd(price)}</span>
              ) : null}
            </Button>
            <span className="text-[11px] text-muted-foreground">or</span>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              aria-label="Upload a reference picture"
              onChange={(event) => void upload(event.target.files?.[0])}
            />
            <Button size="sm" variant="outline" disabled={uploading || full} onClick={() => fileInput.current?.click()}>
              {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
              Upload your own
            </Button>
            <span className="text-[11px] text-muted-foreground">PNG, JPEG or WebP, up to 8 MB.</span>
          </div>
          {runner.error || error ? <p className="text-[11px] text-destructive">{runner.error ?? error}</p> : null}
          {runner.job?.status === "failed" ? <p className="text-[11px] text-destructive">{runner.job.error}</p> : null}
        </CardContent>
      </Card>

      {references.length === 0 ? (
        <EmptyHint>No reference pictures yet.</EmptyHint>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {references.map((asset, index) => {
            const number = references.filter((item) => item.isSelected).indexOf(asset) + 1;
            return (
            <Card key={asset.id} className="overflow-hidden">
              {asset.url ? (
                <img src={asset.url} alt={`Reference ${index + 1}`} className={cn("aspect-[2/3] w-full bg-muted object-cover object-top", !asset.isSelected && "opacity-60")} />
              ) : null}
              <CardContent className="space-y-1.5 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  {asset.isSelected ? (
                    <Badge tone="primary">
                      @Image{number} · {roleLabel(asset.meta.role)}
                    </Badge>
                  ) : (
                    <Badge tone="muted">compared, not used</Badge>
                  )}
                  <Button size="icon" variant="ghost" aria-label={`Remove reference ${index + 1}`} onClick={() => void remove(asset.id)}>
                    <Trash2 />
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {typeof asset.meta.label === "string"
                    ? asset.meta.label
                    : asset.source === "upload"
                      ? "uploaded"
                      : asset.provider === "mock"
                        ? "placeholder (free mode)"
                        : "made here"}
                </p>
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// --- Clips -------------------------------------------------------------------

export function ClipsPanel({ projectId, workspace }: { projectId: string; workspace: Workspace }) {
  const runner = useJobRunner(projectId);
  const allPrice = useQuote(projectId, "clips");
  const references = referencesOf(workspace, true);
  const clipOf = new Map(
    workspace.assets
      .filter((asset) => asset.kind === "video" && asset.isSelected && asset.sceneId)
      .map((asset) => [asset.sceneId as string, asset] as const),
  );
  const made = workspace.scenes.filter((scene) => clipOf.has(scene.id)).length;
  const blocked =
    workspace.scenes.length === 0
      ? "Plan the clips first."
      : references.length === 0
        ? "Add at least one reference picture first."
        : null;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Film className="size-3.5 text-primary" />
              {made}/{workspace.scenes.length} clips made · {references.length} reference{references.length === 1 ? "" : "s"}
            </div>
            <Button
              size="sm"
              disabled={runner.running || blocked !== null}
              onClick={() => void runner.run((confirm) => api.generateClips(projectId, {}, confirm))}
            >
              {runner.running ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              {runner.running ? "Making clips…" : made > 0 ? "Make all again" : "Make the clips"}
              {!runner.running && allPrice !== undefined && allPrice > 0 ? (
                <span className="font-mono text-[11px] opacity-80">· {formatUsd(allPrice)}</span>
              ) : null}
            </Button>
          </div>
          {blocked ? <p className="text-[11px] text-muted-foreground">{blocked}</p> : null}
          {runner.error ? <p className="text-[11px] text-destructive">{runner.error}</p> : null}
          {runner.job?.status === "failed" ? <p className="text-[11px] text-destructive">{runner.job.error}</p> : null}
          <p className="text-[11px] leading-normal text-muted-foreground">
            Each clip is made on its own, so you can redo one without paying for the others. The voice is made by the
            clip model itself; your voice line only guides it.
          </p>
        </CardContent>
      </Card>

      {workspace.scenes.length === 0 ? (
        <EmptyHint>No clips are planned yet.</EmptyHint>
      ) : (
        <div className="space-y-3">
          {workspace.scenes.map((scene, index) => (
            <ClipCard
              key={scene.id}
              projectId={projectId}
              scene={scene}
              index={index}
              workspace={workspace}
              clipUrl={clipOf.get(scene.id)?.url ?? null}
              clipProvider={clipOf.get(scene.id)?.provider ?? null}
              busy={runner.running}
              blocked={blocked !== null}
              onMake={() => void runner.run((confirm) => api.generateClips(projectId, { sceneIds: [scene.id] }, confirm))}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ClipCard({
  projectId,
  scene,
  index,
  workspace,
  clipUrl,
  clipProvider,
  busy,
  blocked,
  onMake,
}: {
  projectId: string;
  scene: Scene;
  index: number;
  workspace: Workspace;
  clipUrl: string | null;
  clipProvider: string | null;
  busy: boolean;
  blocked: boolean;
  onMake: () => void;
}) {
  const queryClient = useQueryClient();
  const price = useQuote(projectId, "clips", undefined, scene.id);
  const [copied, setCopied] = useState(false);
  const seconds = scene.clipSeconds ?? CLIP_MIN_SECONDS;
  const voiceSeconds = scene.actualSeconds;
  const fit = voiceSeconds !== null && voiceSeconds > 0 ? speechFit(voiceSeconds, seconds) : null;

  const roles = referencesOf(workspace, true)
    .map((asset) => (REFERENCE_ROLES as readonly string[]).includes(String(asset.meta.role)) ? (asset.meta.role as ReferenceRole) : "character");
  const hasVoice = workspace.assets.some((asset) => asset.kind === "voice" && asset.isSelected && asset.sceneId === scene.id);

  async function copyPrompt() {
    const text = [
      referenceLegend(roles, hasVoice),
      scene.clipPrompt.trim(),
      `DIALOGUE (use exactly, in this order, no extra words, accurate lip-sync): "${scene.narration.trim()}"`,
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be refused; the prompt is also visible in the plan step.
    }
  }

  async function fitLength() {
    if (voiceSeconds === null) return;
    const result = await api.updateScene(projectId, scene.id, { clipSeconds: clipSecondsForVoice(voiceSeconds) });
    queryClient.setQueryData(["workspace", projectId], result.workspace);
    void queryClient.invalidateQueries({ queryKey: ["quote", projectId] });
  }

  return (
    <Card>
      <CardContent className="space-y-2.5 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
          <Badge tone="muted">{seconds}s</Badge>
          {clipProvider === "mock" ? <Badge tone="warning">placeholder</Badge> : null}
          {fit ? (
            <Badge tone={fit.fit === "good" ? "success" : "warning"}>
              voice {voiceSeconds?.toFixed(1)}s · {fit.fit === "good" ? "fits" : fit.fit}
            </Badge>
          ) : (
            <Badge tone="muted">no voice line yet</Badge>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => void copyPrompt()} title="Copy the full prompt, to use in another tool">
              {copied ? <Check /> : <Copy />}
              {copied ? "Copied" : "Copy prompt"}
            </Button>
            <Button size="sm" variant="outline" disabled={busy || blocked} onClick={onMake}>
              <RefreshCw />
              {clipUrl ? "Make again" : "Make"}
              {price !== undefined && price > 0 ? <span className="font-mono text-[11px] opacity-80">· {formatUsd(price)}</span> : null}
            </Button>
          </div>
        </div>
        <p className="text-sm leading-relaxed">{scene.narration}</p>
        {fit && fit.fit !== "good" ? (
          <p className="text-[11px] text-warning">
            {fit.message}{" "}
            <button type="button" className="underline underline-offset-2" onClick={() => void fitLength()}>
              Set the clip to {clipSecondsForVoice(voiceSeconds ?? 0)}s
            </button>
          </p>
        ) : null}
        {clipUrl ? (
          <video src={clipUrl} controls playsInline preload="metadata" className="mx-auto max-h-[28rem] rounded-md bg-black" />
        ) : null}
        <ClipVersions projectId={projectId} sceneId={scene.id} workspace={workspace} />
      </CardContent>
    </Card>
  );
}

/**
 * Every version of a clip, newest first. Making a clip again, or trying a fix, adds a version
 * instead of replacing the last one, so any of them can be put back in use.
 */
function ClipVersions({ projectId, sceneId, workspace }: { projectId: string; sceneId: string; workspace: Workspace }) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<string | null>(null);
  const versions = workspace.assets
    .filter((asset) => asset.kind === "video" && asset.sceneId === sceneId)
    .sort((a, b) => b.version - a.version);
  if (versions.length < 2) return null;

  async function use(assetId: string) {
    setPending(assetId);
    try {
      queryClient.setQueryData(["workspace", projectId], await api.selectAsset(projectId, assetId));
      void queryClient.invalidateQueries({ queryKey: ["video-props", projectId] });
    } finally {
      setPending(null);
    }
  }

  return (
    <details className="rounded-md border border-border/60 bg-muted px-3 py-2 text-xs">
      <summary className="cursor-pointer select-none font-medium text-secondary-foreground">
        {versions.length} versions of this clip
      </summary>
      <ul className="mt-2 grid gap-1.5">
        {versions.map((asset) => (
          <li key={asset.id} className="flex items-center gap-2">
            <span className="w-7 shrink-0 font-mono text-muted-foreground">v{asset.version}</span>
            <span className="min-w-0 flex-1 text-secondary-foreground">
              {typeof asset.meta.label === "string" ? asset.meta.label : `${asset.provider ?? "clip"} ${relativeTime(asset.createdAt)}`}
            </span>
            {asset.isSelected ? (
              <Badge tone="success">in use</Badge>
            ) : (
              <Button size="sm" variant="outline" disabled={pending !== null} onClick={() => void use(asset.id)}>
                {pending === asset.id ? <Loader2 className="animate-spin" /> : null}
                Use this
              </Button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Shown above the voice step in a clips project, where the voice line plays a different part. */
export function VoiceLineNote() {
  return (
    <Card className="mb-3">
      <CardContent className="py-3 text-xs leading-normal text-muted-foreground">
        In a clips project this line is a <strong className="text-foreground">reference</strong>: the clip model hears it
        and speaks the words itself, so its length matters. A line that fills about 90% of its clip gives the most
        natural pace. Check each clip&apos;s fit in the Clips step.
      </CardContent>
    </Card>
  );
}
