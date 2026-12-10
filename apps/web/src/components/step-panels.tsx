import {
  FORMAT_SPECS,
  criterionLabel,
  durationTolerance,
  type Angle,
  type Hook,
  type LlmTask,
  type Scene,
  type Workspace,
} from "@cg/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Loader2,
  RefreshCw,
  Sparkles,
  Wand2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { JobStatus, useJobSubscription } from "@/components/job-status";
import { useJobRunner } from "@/components/use-job";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CostEstimateBlock } from "@/components/cost-estimate";
import { useQuote } from "@/components/use-quote";
import { Badge, Progress, Separator } from "@/components/ui/feedback";
import { Textarea } from "@/components/ui/field";
import { api } from "@/lib/api";
import { cn, formatUsd } from "@/lib/utils";

/**
 * Step 2–6 panels.
 *
 * All five follow the same shape — enqueue a job, stream it, refetch the
 * workspace on completion — so the generation lifecycle lives in one hook
 * instead of being reimplemented per step.
 */
function useGeneration(projectId: string, task: LlmTask) {
  const runner = useJobRunner(projectId);
  const price = useQuote(projectId, task);

  return {
    start: () => runner.run((confirm) => api.generate(projectId, task, confirm)),
    price,
    busy: runner.busy,
    job: runner.job,
    running: runner.running,
    error: runner.error,
  };
}

export function GenerateBar({
  label,
  running,
  job,
  onRun,
  disabled,
  error,
  priceUsd,
}: {
  label: string;
  running: boolean;
  job: ReturnType<typeof useJobSubscription>["job"];
  onRun: () => void;
  disabled?: boolean;
  /** Set when the request to start the job was rejected. */
  error?: string | null;
  /** What this click costs, shown on the button. Left out while loading. */
  priceUsd?: number;
}) {
  const failed = job?.status === "failed";
  return (
    <Card>
      <CardContent className="space-y-3 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Sparkles className="size-3.5 text-primary" />
            {label}
          </div>
          <Button size="sm" onClick={onRun} disabled={running || disabled}>
            {running ? <Loader2 className="animate-spin" /> : job ? <RefreshCw /> : <Wand2 />}
            {running ? "Generating…" : job ? "Regenerate" : "Generate"}
            {!running && priceUsd !== undefined && priceUsd > 0 ? (
              <span className="font-mono text-[11px] opacity-80">· {formatUsd(priceUsd)}</span>
            ) : null}
          </Button>
        </div>
        {running || failed ? (
          <div className="space-y-2">
            <Progress value={job?.progress ?? 0} />
            {failed ? (
              <p className="text-[11px] text-destructive">{job?.error}</p>
            ) : null}
          </div>
        ) : null}
        {error ? <p className="text-[11px] text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

function SectionHeader({
  title,
  count,
  children,
}: {
  title: string;
  count?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {count ? <Badge tone="muted">{count}</Badge> : null}
      </div>
      {children}
    </div>
  );
}

export function EmptyHint({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
      {children}
    </div>
  );
}

// --- Step 2 ---------------------------------------------------------------

export function AnglesPanel({
  projectId,
  workspace,
}: {
  projectId: string;
  workspace: Workspace;
}) {
  const generation = useGeneration(projectId, "angles");
  const queryClient = useQueryClient();
  const [selecting, setSelecting] = useState<string | null>(null);

  async function select(angle: Angle) {
    setSelecting(angle.id);
    try {
      const next = await api.selectAngle(projectId, angle.id);
      queryClient.setQueryData(["workspace", projectId], next);
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    } finally {
      setSelecting(null);
    }
  }

  return (
    <div className="space-y-4">
      <GenerateBar
        label="Angles are text-only and free. Pick the promise the video makes."
        running={generation.running}
        job={generation.job}
        error={generation.error}
        onRun={() => void generation.start()}
        priceUsd={generation.price}
      />

      {workspace.angles.length === 0 ? (
        <EmptyHint>
          No angles yet. Generating one set here does not spend anything on media.
        </EmptyHint>
      ) : (
        <div className="space-y-2">
          <SectionHeader
            title="Choose one"
            count={`${workspace.angles.length} options`}
          />
          {workspace.angles.map((angle) => (
            <button
              key={angle.id}
              type="button"
              onClick={() => void select(angle)}
              disabled={selecting !== null}
              className={cn(
                "w-full rounded-lg border p-3 text-left transition-colors",
                angle.isSelected
                  ? "border-primary bg-primary-soft"
                  : "border-border hover:bg-accent",
              )}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className={cn(
                    "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
                    angle.isSelected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border",
                  )}
                >
                  {angle.isSelected ? <Check className="size-2.5" strokeWidth={3} /> : null}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium leading-snug">{angle.text}</p>
                  {angle.rationale ? (
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      {angle.rationale}
                    </p>
                  ) : null}
                </div>
                {selecting === angle.id ? (
                  <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                ) : null}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// --- Step 3 ---------------------------------------------------------------

export function HooksPanel({
  projectId,
  workspace,
}: {
  projectId: string;
  workspace: Workspace;
}) {
  const generation = useGeneration(projectId, "hooks");
  const queryClient = useQueryClient();
  const angle = workspace.angles.find((item) => item.isSelected);

  async function select(hook: Hook) {
    const next = await api.selectHook(projectId, hook.id);
    queryClient.setQueryData(["workspace", projectId], next);
    void queryClient.invalidateQueries({ queryKey: ["projects"] });
  }

  if (workspace.styles.contentType?.payload.skipHook) {
    return (
      <EmptyHint>
        {workspace.styles.contentType.name} has no separate hook step, so this one is skipped. The
        script opens with its first beat instead. Change the content type in step 7 to bring hooks back.
      </EmptyHint>
    );
  }

  if (!angle) {
    return (
      <EmptyHint>
        Choose an angle in step 2 first — hooks are written for a specific promise.
      </EmptyHint>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-5">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Angle
          </div>
          <p className="mt-1 text-sm">{angle.text}</p>
        </CardContent>
      </Card>

      <GenerateBar
        label="A hook is spoken in under three seconds and sets the first shot."
        running={generation.running}
        job={generation.job}
        error={generation.error}
        onRun={() => void generation.start()}
        priceUsd={generation.price}
      />

      {workspace.hooks.length === 0 ? (
        <EmptyHint>No hooks yet.</EmptyHint>
      ) : (
        <div className="space-y-2">
          <SectionHeader title="Choose one" count={`${workspace.hooks.length} options`} />
          {workspace.hooks.map((hook) => (
            <button
              key={hook.id}
              type="button"
              onClick={() => void select(hook)}
              className={cn(
                "w-full rounded-lg border p-3 text-left transition-colors",
                hook.isSelected
                  ? "border-primary bg-primary-soft"
                  : "border-border hover:bg-accent",
              )}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className={cn(
                    "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
                    hook.isSelected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border",
                  )}
                >
                  {hook.isSelected ? <Check className="size-2.5" strokeWidth={3} /> : null}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-medium leading-snug">
                    “{hook.spokenLine}”
                  </p>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {hook.visualIdea}
                  </p>
                  {hook.onScreenText ? (
                    <Badge tone="primary">{hook.onScreenText}</Badge>
                  ) : null}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// --- Step 4 ---------------------------------------------------------------

export function ScriptPanel({
  projectId,
  workspace,
}: {
  projectId: string;
  workspace: Workspace;
}) {
  const generation = useGeneration(projectId, "script");
  const hook = workspace.hooks.find((item) => item.isSelected);
  const spec = FORMAT_SPECS[workspace.project.durationFormat];
  const total = workspace.scenes.reduce((sum, scene) => sum + scene.estSeconds, 0);
  const window = durationTolerance(spec.seconds, 0.1);
  const onTarget = total >= window.min && total <= window.max;
  const delta = total - spec.seconds;
  const scaleMax = spec.seconds * 1.3;
  const pos = (value: number) =>
    `${Math.min(100, Math.max(0, (value / scaleMax) * 100))}%`;

  // A content type that opens straight into its story has no hook step, so none is needed.
  if (!hook && !workspace.styles.contentType?.payload.skipHook) {
    return <EmptyHint>Choose a hook in step 3 first.</EmptyHint>;
  }

  return (
    <div className="space-y-4">
      <GenerateBar
        label={`${spec.scenes[0]}–${spec.scenes[1]} scenes, ${spec.narrationWords[0]}–${spec.narrationWords[1]} words.${workspace.scenes.length > 0 ? " Regenerating adds a new version and keeps this one." : ""}`}
        running={generation.running}
        job={generation.job}
        error={generation.error}
        onRun={() => void generation.start()}
        priceUsd={generation.price}
      />

      {workspace.scenes.length > 0 ? (
        <Card>
          <CardContent className="space-y-3 pt-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-xs text-muted-foreground">Estimated length</span>
              <span className="font-mono text-sm">
                <span className={onTarget ? "text-success" : "text-warning"}>
                  {total.toFixed(1)}s
                </span>
                <span className="text-muted-foreground"> · target {spec.seconds}s</span>
              </span>
            </div>

            {/* A gauge, not a progress bar: the shaded band is the tolerance
                window and the marker is actual length, so "within target" is
                read from position instead of from a colour alone. */}
            <div className="relative h-2 w-full rounded-full bg-secondary">
              <div
                className="absolute inset-y-0 rounded-full bg-success/20"
                style={{ left: pos(window.min), width: `calc(${pos(window.max)} - ${pos(window.min)})` }}
              />
              <div
                className="absolute -top-1 h-4 w-[3px] -translate-x-1/2 rounded-full"
                style={{
                  left: pos(total),
                  background: onTarget ? "var(--success)" : "#fbbf24",
                }}
              />
            </div>

            <p className="text-[11px] text-muted-foreground">
              <span className={onTarget ? "text-success" : "text-warning"}>
                {onTarget
                  ? "Within tolerance"
                  : delta > 0
                    ? `${delta.toFixed(1)}s over target`
                    : `${Math.abs(delta).toFixed(1)}s under target`}
              </span>
              {" · "}
              {workspace.scenes.length} scenes ·{" "}
              {workspace.scenes.reduce(
                (sum, scene) => sum + scene.narration.trim().split(/\s+/).filter(Boolean).length,
                0,
              )}{" "}
              words · band {window.min.toFixed(0)}–{window.max.toFixed(0)}s
            </p>
          </CardContent>
        </Card>
      ) : null}

      {workspace.scenes.length === 0 ? (
        <EmptyHint>No script yet.</EmptyHint>
      ) : (
        <div className="space-y-2">
          {workspace.scenes.map((scene, index) => (
            <SceneEditor
              key={scene.id}
              projectId={projectId}
              scene={scene}
              index={index}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SceneEditor({
  projectId,
  scene,
  index,
}: {
  projectId: string;
  scene: Scene;
  index: number;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(scene.narration);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(scene.narration);
  }, [scene.narration]);

  const dirty = draft !== scene.narration;

  async function save() {
    if (!dirty) return;
    setSaving(true);
    try {
      const result = await api.updateScene(projectId, scene.id, { narration: draft });
      queryClient.setQueryData(["workspace", projectId], result.workspace);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardContent className="space-y-2 pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-muted-foreground">
              {String(index + 1).padStart(2, "0")}
            </span>
            <Badge tone="muted">{scene.estSeconds.toFixed(1)}s</Badge>
            {scene.beat ? <Badge tone="primary">{scene.beat}</Badge> : null}
            {scene.staleFlags.length > 0 ? (
              <Badge tone="warning">{scene.staleFlags.join(" · ")} stale</Badge>
            ) : null}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            {saving ? <Loader2 className="size-3 animate-spin" /> : null}
            {dirty ? (
              <button
                type="button"
                onClick={() => void save()}
                className="text-primary underline underline-offset-2"
              >
                Save
              </button>
            ) : null}
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Narration
          </div>
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => void save()}
            className="min-h-14 resize-none rounded-md border border-border/70 bg-muted/30 px-2.5 py-2 text-sm leading-relaxed hover:border-border focus-visible:border-ring focus-visible:bg-background"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
          <span>{draft.trim().split(/\s+/).filter(Boolean).length} words</span>
          {scene.onScreenText ? (
            <>
              <span>·</span>
              <span className="text-muted-foreground/70">on-screen</span>
              <span className="text-primary">{scene.onScreenText}</span>
            </>
          ) : null}
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground/80">
          {scene.visualDesc}
        </p>
      </CardContent>
    </Card>
  );
}

// --- Step 5 ---------------------------------------------------------------

export function ReviewPanel({
  projectId,
  workspace,
}: {
  projectId: string;
  workspace: Workspace;
}) {
  const generation = useGeneration(projectId, "review");
  const review = workspace.review;
  const stale = workspace.project.staleFlags.includes("review");

  return (
    <div className="space-y-4">
      <GenerateBar
        label="Checks the script before any media is generated, so bad pacing costs nothing."
        running={generation.running}
        job={generation.job}
        error={generation.error}
        onRun={() => void generation.start()}
        priceUsd={generation.price}
        disabled={workspace.scenes.length === 0}
      />

      {stale ? (
        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-[11px] text-warning">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          The script changed after this review. Scores below describe the previous
          version.
        </div>
      ) : null}

      {!review ? (
        <EmptyHint>No review yet.</EmptyHint>
      ) : (
        <>
          <Card>
            <CardContent className="space-y-4 pt-5">
              <div className="flex items-end gap-3">
                <span className="text-3xl font-semibold leading-none">
                  {review.overall.toFixed(1)}
                </span>
                <span className="pb-1 text-xs text-muted-foreground">/ 10 overall</span>
              </div>
              <Separator />
              <div className="space-y-2">
                {Object.entries(review.scores).flatMap(([key, score]) => (score === null ? [] : [{ key, score }])).map(
                  (criterion) => {
                    const value = criterion.score;
                    return (
                      <div key={criterion.key} className="flex items-center gap-3">
                        <span className="w-24 shrink-0 text-[11px] text-muted-foreground">
                          {criterionLabel(criterion.key)}
                        </span>
                        <Progress value={value * 10} className="h-1" />
                        <span className="w-6 shrink-0 text-right font-mono text-[11px]">
                          {value}
                        </span>
                      </div>
                    );
                  },
                )}
              </div>
              <p className="text-[10px] text-muted-foreground">Each criterion scored 1–10.</p>
              <CostEstimateBlock projectId={projectId} />
            </CardContent>
          </Card>

          {review.suggestions.length > 0 ? (
            <div className="space-y-2">
              <SectionHeader title="Suggestions" count={`${review.suggestions.length}`} />
              {review.suggestions.map((suggestion, index) => (
                <Card key={`${suggestion.criterion}-${index}`}>
                  <CardContent className="space-y-1.5 pt-4">
                    <div className="flex items-center gap-2">
                      <Badge tone="primary">{criterionLabel(suggestion.criterion)}</Badge>
                      {suggestion.sceneOrder !== null ? (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          scene {suggestion.sceneOrder + 1}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-foreground/90">{suggestion.issue}</p>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {suggestion.fix}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              No blocking issues found.
            </p>
          )}
        </>
      )}
    </div>
  );
}

// --- Step 6 ---------------------------------------------------------------

export function PackagingPanel({
  projectId,
  workspace,
}: {
  projectId: string;
  workspace: Workspace;
}) {
  const generation = useGeneration(projectId, "packaging");
  const queryClient = useQueryClient();
  const packaging = workspace.packaging;
  const [caption, setCaption] = useState(packaging?.caption ?? "");
  const [title, setTitle] = useState(packaging?.title ?? "");

  useEffect(() => {
    setCaption(packaging?.caption ?? "");
    setTitle(packaging?.title ?? "");
  }, [packaging?.caption, packaging?.title]);

  async function save(patch: { title?: string | null; caption?: string | null }) {
    const result = await api.updatePackaging(projectId, patch);
    queryClient.setQueryData(["workspace", projectId], result.workspace);
  }

  return (
    <div className="space-y-4">
      <GenerateBar
        label="Publishing metadata: titles, thumbnail direction, caption and hashtags."
        running={generation.running}
        job={generation.job}
        error={generation.error}
        onRun={() => void generation.start()}
        priceUsd={generation.price}
        disabled={workspace.scenes.length === 0}
      />

      {!packaging ? (
        <EmptyHint>No packaging yet.</EmptyHint>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Title</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {packaging.titleOptions.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => {
                    setTitle(option);
                    void save({ title: option });
                  }}
                  className={cn(
                    "w-full rounded-md border px-3 py-2 text-left text-xs transition-colors",
                    title === option
                      ? "border-primary bg-primary-soft text-foreground"
                      : "border-border text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {option}
                </button>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Caption</CardTitle>
            </CardHeader>
            <CardContent>
              <Textarea
                value={caption}
                onChange={(event) => setCaption(event.target.value)}
                onBlur={() => void save({ caption })}
                className="min-h-24 text-xs leading-relaxed"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {packaging.hashtags.map((tag) => (
                  <Badge key={tag} tone="muted">
                    {tag}
                  </Badge>
                ))}
              </div>
            </CardContent>
          </Card>

          {packaging.thumbnailConcept ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Thumbnail</CardTitle>
              </CardHeader>
              <CardContent className="text-xs leading-relaxed text-muted-foreground">
                {packaging.thumbnailConcept}
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}

export { JobStatus };
