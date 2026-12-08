import {
  AVAILABLE_PIPELINES,
  FORMAT_SPECS,
  computeProjectProgress,
  platformLabel,
  type ProjectProgress,
  type StepState,
  type Workspace,
} from "@cg/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Lock } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import {
  AnglesPanel,
  HooksPanel,
  PackagingPanel,
  ReviewPanel,
  ScriptPanel,
} from "@/components/step-panels";
import {
  MusicPanel,
  RenderPanel,
  StylePanel,
  VisualsPanel,
  VoicePanel,
} from "@/components/media-panels";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Progress } from "@/components/ui/feedback";
import { api, ApiError } from "@/lib/api";
import { workflowsQuery } from "@/lib/query";
import { fieldClass } from "@/components/ui/field";
import { PHASES, STEPS, TOTAL_STEPS, stepsForPhase } from "@/lib/steps";
import { cn, formatUsd, relativeTime } from "@/lib/utils";

/** The furthest step the app can actually run today. */
const IMPLEMENTED_THROUGH = 11;

export function ProjectPage({ projectId }: { projectId: string }) {
  const { data, isPending } = useQuery({
    queryKey: ["workspace", projectId],
    queryFn: () => api.workspace(projectId),
  });

  const [manualStep, setManualStep] = useState<number | null>(null);

  if (isPending) {
    return <div className="h-64 animate-pulse rounded-lg border border-border bg-card" />;
  }

  if (!data) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          Project not found.{" "}
          <Link to="/" className="text-primary underline underline-offset-2">
            Back to projects
          </Link>
        </CardContent>
      </Card>
    );
  }

  const spec = FORMAT_SPECS[data.project.durationFormat];
  // Progress is read from what exists (chosen angle, script, voiced scenes, exported
  // video), not from a stored counter. Until the user clicks a step, open on the
  // first one that is not finished.
  const progress = computeProjectProgress(data);
  const activeStep = manualStep ?? Math.min(progress.next, IMPLEMENTED_THROUGH);

  return (
    <>
      <PageHeader
        title={data.project.topic}
        description={`${spec.label} · ${platformLabel(data.project.platform)} · ${data.project.aspectRatio} · ${data.project.mode} mode`}
        actions={
          <>
            <Badge tone="primary" className="h-7 px-2.5">
              Step {activeStep} of {TOTAL_STEPS} · {progress.completed} done
            </Badge>
            <Button asChild variant="outline" size="sm">
              <Link to="/">
                <ArrowLeft />
                Projects
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid items-start gap-4 lg:grid-cols-[248px_minmax(0,1fr)]">
        <Stepper
          progress={progress}
          activeStep={activeStep}
          onSelect={setManualStep}
        />

        <div className="min-w-0">
          <div className="mb-3 flex items-baseline gap-2">
            <span className="font-mono text-[11.5px] font-medium text-primary">
              {String(activeStep).padStart(2, "0")}
            </span>
            <h2 className="text-base font-semibold tracking-[-0.01em]">
              {STEPS[activeStep - 1]?.title}
            </h2>
          </div>

          <StepBody step={activeStep} projectId={projectId} workspace={data} />

          <div className="mt-4 flex items-center justify-between">
            <Button
              variant="outline"
              size="sm"
              disabled={activeStep <= 1}
              onClick={() => setManualStep(Math.max(1, activeStep - 1))}
            >
              <ChevronLeft />
              Previous
            </Button>
            <Button
              size="sm"
              disabled={activeStep >= IMPLEMENTED_THROUGH}
              onClick={() =>
                setManualStep(Math.min(IMPLEMENTED_THROUGH, activeStep + 1))
              }
            >
              Next step
              <ChevronRight />
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}

/** How each state looks in the stepper's small circle. */
const CIRCLE: Record<StepState, string> = {
  done: "border-success bg-success text-white",
  partial: "border-warning-dot bg-warning-soft text-warning",
  stale: "border-warning-dot bg-warning-soft text-warning",
  todo: "border-input bg-card text-muted-foreground",
};

function Stepper({
  progress,
  activeStep,
  onSelect,
}: {
  progress: ProjectProgress;
  activeStep: number;
  onSelect: (step: number) => void;
}) {
  const byStep = new Map(progress.steps.map((entry) => [entry.step, entry]));

  return (
    <aside className="lg:sticky lg:top-0 lg:self-start">
      <Card>
        <div className="border-b border-border/60 px-3.5 py-3">
          <div className="mb-[7px] flex items-baseline justify-between text-[11.5px]">
            <strong className="whitespace-nowrap font-semibold">
              {progress.completed} of {TOTAL_STEPS} done
            </strong>
            <span className="ml-2 truncate text-muted-foreground">
              {progress.completed >= TOTAL_STEPS
                ? "all finished"
                : `next: ${STEPS[progress.next - 1]?.title}`}
            </span>
          </div>
          <Progress value={(progress.completed / TOTAL_STEPS) * 100} />
        </div>

        <div className="px-2 pb-2.5 pt-1.5">
          {(Object.keys(PHASES) as (keyof typeof PHASES)[]).map((phase) => (
            <div key={phase}>
              <div className={cn("eyebrow mx-2 mb-1 mt-2.5", PHASES[phase].color)}>
                {PHASES[phase].label}
              </div>
              {stepsForPhase(phase).map((step) => {
                const entry = byStep.get(step.step);
                const state: StepState = entry?.state ?? "todo";
                const active = step.step === activeStep;
                const isNext = step.step === progress.next && state !== "done";
                const locked = step.step > IMPLEMENTED_THROUGH;
                return (
                  <button
                    key={step.step}
                    type="button"
                    disabled={locked}
                    aria-current={active ? "step" : undefined}
                    onClick={() => onSelect(step.step)}
                    className={cn(
                      "flex min-h-8 w-full items-center gap-[9px] rounded-md px-2 py-1.5 text-left transition-colors",
                      active && "bg-accent",
                      locked ? "cursor-not-allowed opacity-50" : "hover:bg-accent",
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-[18px] shrink-0 place-items-center rounded-full border text-[10px] font-semibold",
                        CIRCLE[state],
                        // The step to do next gets the accent ring, unless it is already partly done.
                        isNext && state === "todo" && "border-primary text-primary",
                        active && "ring-[3px] ring-primary/20",
                      )}
                    >
                      {state === "done" ? (
                        <Check className="size-2.5" strokeWidth={3.5} />
                      ) : state === "stale" ? (
                        "!"
                      ) : (
                        step.step
                      )}
                    </span>
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-[12.5px]",
                        active ? "font-semibold text-foreground" : "text-secondary-foreground",
                      )}
                    >
                      {step.title}
                    </span>
                    {entry?.detail ? (
                      <span
                        className={cn(
                          "shrink-0 text-[11px] font-medium",
                          state === "partial" || state === "stale"
                            ? "text-warning"
                            : "text-muted-foreground",
                        )}
                      >
                        {entry.detail}
                      </span>
                    ) : isNext ? (
                      <span className="shrink-0 text-[11px] font-medium text-primary">next</span>
                    ) : null}
                    {locked ? <Lock className="size-2.5 shrink-0" /> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="grid gap-2 border-t border-border/60 px-3.5 pb-3.5 pt-2.5 text-[11px] leading-normal text-muted-foreground">
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <span className="flex items-center gap-[5px]">
              <span className="size-2 rounded-full bg-success" /> done
            </span>
            <span className="flex items-center gap-[5px]">
              <span className="size-2 rounded-full bg-warning-dot" /> partly done / redo
            </span>
            <span className="flex items-center gap-[5px]">
              <span className="size-2 rounded-full border-[1.5px] border-primary" /> next
            </span>
          </div>
          <p>
            Steps 7–10 generate media and cost money. Nothing is rendered until you press
            export in step 11.
          </p>
        </div>
      </Card>
    </aside>
  );
}

function StepBody({
  step,
  projectId,
  workspace,
}: {
  step: number;
  projectId: string;
  workspace: Workspace;
}) {
  switch (step) {
    case 1:
      return <OverviewPanel workspace={workspace} />;
    case 2:
      return <AnglesPanel projectId={projectId} workspace={workspace} />;
    case 3:
      return <HooksPanel projectId={projectId} workspace={workspace} />;
    case 4:
      return <ScriptPanel projectId={projectId} workspace={workspace} />;
    case 5:
      return <ReviewPanel projectId={projectId} workspace={workspace} />;
    case 6:
      return <PackagingPanel projectId={projectId} workspace={workspace} />;
    case 7:
      return <StylePanel projectId={projectId} workspace={workspace} />;
    case 8:
      return <VoicePanel projectId={projectId} workspace={workspace} />;
    case 9:
      return <VisualsPanel projectId={projectId} workspace={workspace} />;
    case 10:
      return <MusicPanel projectId={projectId} workspace={workspace} />;
    case 11:
      return <RenderPanel projectId={projectId} workspace={workspace} />;
    default:
      return (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            Not built yet.
          </CardContent>
        </Card>
      );
  }
}

function OverviewPanel({ workspace }: { workspace: Workspace }) {
  const { project } = workspace;
  const spec = FORMAT_SPECS[project.durationFormat];
  const scriptSeconds = workspace.scenes.reduce((sum, scene) => sum + scene.estSeconds, 0);

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader>
          <CardTitle>Step 1 — recorded</CardTitle>
        </CardHeader>
        <CardContent className="px-4 py-1.5">
          <Row label="Topic" value={project.topic} />
          {project.notes ? <Row label="Notes" value={project.notes} /> : null}
          <Row label="Duration" value={`${spec.label} · ${spec.seconds}s`} />
          <Row
            label="Narration target"
            value={`${spec.narrationWords[0]}–${spec.narrationWords[1]} words`}
          />
          <Row label="Scenes" value={`${spec.scenes[0]}–${spec.scenes[1]}`} />
          <Row
            label="Structure"
            value={
              workspace.styles.contentType
                ? `${workspace.styles.contentType.name}: ${workspace.styles.contentType.payload.beats.map((beat) => beat.name).join(" → ")}`
                : spec.structure
            }
          />
          <Row label="Workflow" value={workspace.workflow?.name ?? "None"} />
          <Row
            label="Language"
            value={project.language === "id" ? "Bahasa Indonesia" : "English"}
          />
          <Row label="Created" value={relativeTime(project.createdAt)} />
        </CardContent>
      </Card>

      <WorkflowCard workspace={workspace} />

      <CostHistoryCard projectId={workspace.project.id} />

      <Card>
        <CardHeader>
          <CardTitle>Progress</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat label="Angles" value={workspace.angles.length} />
          <Stat label="Hooks" value={workspace.hooks.length} />
          <Stat label="Scenes" value={workspace.scenes.length} />
          <Stat label="Script" value={`${scriptSeconds.toFixed(1)}s`} />
          <Stat label="Review" value={workspace.review ? workspace.review.overall.toFixed(1) : "—"} />
          <Stat label="Packaging" value={workspace.packaging ? "done" : "—"} />
        </CardContent>
      </Card>
    </div>
  );
}

/** What this video has actually cost so far, one line per job, from the usage ledger. */
function CostHistoryCard({ projectId }: { projectId: string }) {
  const history = useQuery({
    queryKey: ["cost-history", projectId],
    queryFn: () => api.costHistory(projectId),
  });
  const entries = history.data?.entries ?? [];
  const jobLabel = (type: string | null) =>
    ({ llm: "Writing", tts: "Voice", image: "Pictures", music: "Music", motion: "Motion" })[type ?? ""] ?? (type ?? "Earlier job");

  return (
    <Card>
      <CardHeader>
        <CardTitle>What this has cost</CardTitle>
      </CardHeader>
      <CardContent className="px-4 py-1.5">
        {history.isPending ? (
          <p className="py-2 text-xs text-muted-foreground">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="py-2 text-xs text-muted-foreground">Nothing spent yet.</p>
        ) : (
          <>
            {entries.map((entry) => (
              <div
                key={entry.jobId ?? "no-job"}
                className="flex items-baseline gap-3 border-b border-border/60 py-[7px] text-xs"
              >
                <span className="w-24 shrink-0 font-medium">{jobLabel(entry.type)}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {entry.providers.join(", ")} · {entry.calls} {entry.calls === 1 ? "call" : "calls"} ·{" "}
                  {relativeTime(entry.at)}
                </span>
                <span className="font-mono">{formatUsd(entry.costUsd)}</span>
              </div>
            ))}
            <div className="flex items-baseline justify-between py-[7px] text-xs font-semibold">
              <span>Total</span>
              <span className="font-mono">{formatUsd(history.data?.totalUsd ?? 0)}</span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Which uploaded method this project follows. Changing it affects text written from now on. */
function WorkflowCard({ workspace }: { workspace: Workspace }) {
  const queryClient = useQueryClient();
  const projectId = workspace.project.id;
  const workflows = useQuery(workflowsQuery);
  const [error, setError] = useState<string | null>(null);
  const choose = useMutation({
    mutationFn: (workflowId: string | null) => api.setProjectWorkflow(projectId, workflowId),
    onMutate: () => setError(null),
    onSuccess: (next) => queryClient.setQueryData(["workspace", projectId], next),
    onError: (cause) => setError(cause instanceof ApiError ? cause.message : "Could not change the workflow."),
  });
  const list = workflows.data?.workflows ?? [];
  const current = workspace.workflow;
  const known = current ? list.some((workflow) => workflow.id === current.id) : true;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Workflow</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2">
        <select
          aria-label="Workflow"
          value={current?.id ?? ""}
          disabled={choose.isPending || workflows.isPending}
          onChange={(event) => choose.mutate(event.target.value || null)}
          className={cn(fieldClass, "h-8")}
        >
          <option value="">None</option>
          {!known && current ? <option value={current.id}>{current.name} (archived)</option> : null}
          {list.map((workflow) => (
            <option key={workflow.id} value={workflow.id} disabled={!AVAILABLE_PIPELINES.includes(workflow.pipeline)}>
              {workflow.name}
              {AVAILABLE_PIPELINES.includes(workflow.pipeline) ? "" : " (generated clips: not available yet)"}
            </option>
          ))}
        </select>
        <p className="text-[11px] leading-normal text-muted-foreground">
          Its instructions are added to every writing step. Changing it only affects text you write from now on.
        </p>
        {error ? <p className="text-[11px] text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-md border border-border/60 bg-muted px-2.5 py-2">
      <div className="eyebrow">{label}</div>
      <div className="mt-[3px] font-mono text-[13px] font-medium">{value}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3 border-b border-border/60 py-[7px] last:border-b-0">
      <div className="w-[140px] shrink-0 text-xs text-muted-foreground">{label}</div>
      <div className="min-w-0 flex-1 text-sm">{value}</div>
    </div>
  );
}
