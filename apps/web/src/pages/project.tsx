import {
  FORMAT_SPECS,
  computeProjectProgress,
  platformLabel,
  type ProjectProgress,
  type StepState,
  type Workspace,
} from "@cg/shared";
import { useQuery } from "@tanstack/react-query";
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
import { api } from "@/lib/api";
import { PHASES, STEPS, TOTAL_STEPS, stepsForPhase } from "@/lib/steps";
import { cn, relativeTime } from "@/lib/utils";

/** The furthest step the app can actually run today. */
const IMPLEMENTED_THROUGH = 11;

export function ProjectPage({ projectId }: { projectId: string }) {
  const { data, isPending } = useQuery({
    queryKey: ["workspace", projectId],
    queryFn: () => api.workspace(projectId),
  });

  const [manualStep, setManualStep] = useState<number | null>(null);

  if (isPending) {
    return <div className="h-64 animate-pulse rounded-xl border border-border bg-card/50" />;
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
            <Badge tone="muted" className="h-9 px-3">
              Step {activeStep} of {TOTAL_STEPS} · {progress.completed} done
            </Badge>
            <Button asChild variant="ghost" size="sm">
              <Link to="/">
                <ArrowLeft />
                Projects
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[248px_minmax(0,1fr)]">
        <Stepper
          progress={progress}
          activeStep={activeStep}
          onSelect={setManualStep}
        />

        <div className="min-w-0">
          <div className="mb-3 flex items-baseline gap-2">
            <span className="font-mono text-[11px] text-muted-foreground">
              {String(activeStep).padStart(2, "0")}
            </span>
            <h2 className="text-lg font-semibold tracking-tight">
              {STEPS[activeStep - 1]?.title}
            </h2>
          </div>

          <StepBody step={activeStep} projectId={projectId} workspace={data} />

          <div className="mt-4 flex items-center justify-between">
            <Button
              variant="ghost"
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
  done: "border-success/50 bg-success/15 text-success",
  partial: "border-amber-400/60 bg-amber-400/15 text-amber-300",
  stale: "border-amber-400/60 bg-amber-400/15 text-amber-300",
  todo: "border-border text-muted-foreground/60",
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
    <aside className="lg:sticky lg:top-8 lg:self-start">
      <Card>
        <CardContent className="space-y-4 pt-4">
          <div>
            <div className="mb-1.5 flex items-baseline justify-between text-[11px]">
              <span className="font-medium text-foreground">
                {progress.completed} of {TOTAL_STEPS} done
              </span>
              <span className="text-muted-foreground">
                {progress.completed >= TOTAL_STEPS ? "all finished" : `next: ${STEPS[progress.next - 1]?.title}`}
              </span>
            </div>
            <Progress value={(progress.completed / TOTAL_STEPS) * 100} />
          </div>

          {(Object.keys(PHASES) as (keyof typeof PHASES)[]).map((phase) => (
            <div key={phase}>
              <div
                className={cn(
                  "mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-widest",
                  PHASES[phase].color,
                )}
              >
                {PHASES[phase].label}
              </div>
              <div className="space-y-0.5">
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
                        "flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-xs transition-colors",
                        active && "bg-accent",
                        locked
                          ? "cursor-not-allowed text-muted-foreground/50"
                          : "hover:bg-accent/60",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-4 shrink-0 place-items-center rounded-full border text-[9px] font-semibold",
                          CIRCLE[state],
                          // The step to do next gets the accent ring, unless it is already partly done.
                          isNext && state === "todo" && "border-primary/60 bg-primary/15 text-primary",
                          active && "ring-2 ring-foreground/25",
                        )}
                      >
                        {state === "done" ? (
                          <Check className="size-2.5" strokeWidth={3} />
                        ) : state === "stale" ? (
                          "!"
                        ) : (
                          step.step
                        )}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate",
                          active || state === "done"
                            ? "text-foreground"
                            : "text-muted-foreground",
                        )}
                      >
                        {step.title}
                      </span>
                      {entry?.detail ? (
                        <span
                          className={cn(
                            "shrink-0 text-[10px]",
                            state === "partial" || state === "stale"
                              ? "text-amber-300"
                              : "text-muted-foreground",
                          )}
                        >
                          {entry.detail}
                        </span>
                      ) : isNext ? (
                        <span className="shrink-0 text-[10px] font-medium text-primary">next</span>
                      ) : null}
                      {locked ? <Lock className="size-2.5 shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="space-y-1 border-t border-border pt-3 text-[10px] leading-relaxed text-muted-foreground">
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              <span className="flex items-center gap-1">
                <span className="size-2 rounded-full bg-success/60" /> done
              </span>
              <span className="flex items-center gap-1">
                <span className="size-2 rounded-full bg-amber-400/70" /> partly done / redo
              </span>
              <span className="flex items-center gap-1">
                <span className="size-2 rounded-full border border-primary/70" /> next
              </span>
            </div>
            <p>
              Steps 7–10 generate media and cost money. Nothing is rendered until you
              press export in step 11.
            </p>
          </div>
        </CardContent>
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
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Step 1 — recorded</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          <Row label="Topic" value={project.topic} />
          {project.notes ? <Row label="Notes" value={project.notes} /> : null}
          <Row label="Duration" value={`${spec.label} · ${spec.seconds}s`} />
          <Row
            label="Narration target"
            value={`${spec.narrationWords[0]}–${spec.narrationWords[1]} words`}
          />
          <Row label="Scenes" value={`${spec.scenes[0]}–${spec.scenes[1]}`} />
          <Row label="Structure" value={spec.structure} />
          <Row
            label="Language"
            value={project.language === "id" ? "Bahasa Indonesia" : "English"}
          />
          <Row label="Created" value={relativeTime(project.createdAt)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Progress</CardTitle>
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

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-md border border-border bg-muted/30 px-2.5 py-2">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div className="mt-0.5 font-mono text-xs">{value}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3">
      <div className="w-32 shrink-0 text-[11px] text-muted-foreground">{label}</div>
      <div className="min-w-0 flex-1 text-xs">{value}</div>
    </div>
  );
}
