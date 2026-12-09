import { platformLabel, type ProjectListItem, type StepState } from "@cg/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Clapperboard, Plus, Search, Video } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { projectsQuery } from "@/lib/query";
import { stepsFor } from "@/lib/steps";
import { cn, formatUsd, relativeTime } from "@/lib/utils";

/**
 * The home screen, opened many times a day: so nothing here animates on entry, and the only
 * motion is a small press response. Hover is for devices that hover.
 *
 * A project is told apart by what it looks like (its picture), what it says (its opening line,
 * since titles repeat) and where it stands (a stage and one segment per step).
 */

type Filter = "all" | "progress" | "finished";

const isFinished = (project: ProjectListItem) => project.progress.completed >= project.progress.total;

const SEGMENT: Record<StepState, string> = {
  done: "bg-success",
  partial: "bg-warning-dot",
  stale: "bg-warning-dot",
  todo: "bg-secondary",
};

export function DashboardPage() {
  const { data, isPending } = useQuery(projectsQuery);
  const projects = data?.projects ?? [];
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<Filter>("all");

  const counts = {
    all: projects.length,
    progress: projects.filter((project) => !isFinished(project)).length,
    finished: projects.filter(isFinished).length,
  };
  const needle = filter.trim().toLowerCase();
  const visible = projects.filter((project) => {
    if (status === "progress" && isFinished(project)) return false;
    if (status === "finished" && !isFinished(project)) return false;
    if (!needle) return true;
    return (
      project.topic.toLowerCase().includes(needle) ||
      project.excerpt.toLowerCase().includes(needle) ||
      platformLabel(project.platform).toLowerCase().includes(needle)
    );
  });

  return (
    <>
      <PageHeader
        title="Projects"
        description="Each project is one video, from the idea to the export."
        actions={
          projects.length > 0 ? (
            <Button asChild>
              <Link to="/projects/new">
                <Plus />
                New project
              </Link>
            </Button>
          ) : null
        }
      />

      {isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {[0, 1, 2, 3].map((key) => (
            <div key={key} className="aspect-[3/4] animate-pulse rounded-lg border border-border bg-card" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <Card className="mx-auto max-w-[520px]">
          <CardContent className="flex flex-col items-center px-6 py-11 text-center">
            <div className="grid h-8 w-[42px] place-items-center rounded-xl bg-primary-soft text-primary">
              <Video className="size-[18px]" />
            </div>
            <h3 className="mb-1 mt-3 text-[15px] font-bold text-secondary-foreground">No projects yet</h3>
            <p className="mx-auto max-w-80 leading-normal text-muted-foreground">
              Start with a topic and a duration. Writing the script is text only, so nothing is spent until you
              approve it.
            </p>
            <Button asChild className="mt-4">
              <Link to="/projects/new">
                <Plus />
                Create project
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-1.5" role="group" aria-label="Show projects">
              {(
                [
                  ["all", "All"],
                  ["progress", "In progress"],
                  ["finished", "Finished"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={status === value}
                  onClick={() => setStatus(value)}
                  className={cn(
                    "min-h-7 rounded-md border px-[11px] py-1 text-xs font-medium transition-[transform,background-color,color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]",
                    status === value
                      ? "border-primary bg-primary-soft text-primary"
                      : "border-input bg-card text-secondary-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted [@media(hover:hover)_and_(pointer:fine)]:hover:text-foreground",
                  )}
                >
                  {label} <span className="font-mono text-[11px] opacity-70">{counts[value]}</span>
                </button>
              ))}
            </div>
            <div className="flex h-[30px] w-[min(280px,100%)] items-center gap-2 rounded-md border border-border bg-card px-2 text-muted-foreground">
              <Search className="size-[15px] flex-none" />
              <input
                type="search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Search topic, opening line or platform"
                aria-label="Search projects"
                className="w-full min-w-0 border-0 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visible.map((project) => (
              <ProjectCard key={project.id} project={project} />
            ))}
          </div>

          {visible.length === 0 ? (
            <p className="py-8 text-center text-muted-foreground">No projects match.</p>
          ) : null}
        </div>
      )}
    </>
  );
}

function ProjectCard({ project }: { project: ProjectListItem }) {
  const { completed, total, nextStep } = project.progress;
  const steps = stepsFor(project.pipeline);
  const finished = completed >= total;
  const staleIndex = project.stepStates.findIndex((state) => state === "stale");
  const isClips = project.pipeline === "clips";

  // Where it stands, in one chip: finished, something to redo, or what to do next.
  const stage = finished
    ? { label: "Finished", tone: "bg-success-soft text-success" }
    : staleIndex >= 0
      ? { label: `Redo: ${steps[staleIndex]?.title ?? "a step"}`, tone: "bg-warning-soft text-warning" }
      : { label: `Next: ${steps[nextStep - 1]?.title ?? "—"}`, tone: "bg-primary-soft text-primary" };

  const length = isClips
    ? `${project.sceneCount} ${project.sceneCount === 1 ? "clip" : "clips"}`
    : project.durationFormat;

  return (
    <Link
      to="/projects/$projectId"
      params={{ projectId: project.id }}
      className={cn(
        "group flex flex-col overflow-hidden rounded-lg border border-border bg-card text-left text-foreground outline-none",
        // Only what changes is transitioned, and a press answers at once.
        "transition-[transform,box-shadow,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.985]",
        "focus-visible:ring-[3px] focus-visible:ring-ring/25",
        "[@media(hover:hover)_and_(pointer:fine)]:hover:border-input [@media(hover:hover)_and_(pointer:fine)]:hover:shadow-[0_6px_20px_#0c1b2c14]",
      )}
    >
      <div className="relative aspect-[4/5] overflow-hidden bg-secondary">
        {project.thumbnailUrl ? (
          <img
            src={project.thumbnailUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover object-top"
          />
        ) : (
          <div className="grid size-full place-items-center bg-gradient-to-br from-primary-soft to-secondary text-primary/70">
            {isClips ? <Clapperboard className="size-8" strokeWidth={1.5} /> : <Video className="size-8" strokeWidth={1.5} />}
          </div>
        )}
        <span className="absolute left-2 top-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] font-semibold text-white">
          {length}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="min-w-0">
          <strong className="line-clamp-2 text-sm font-semibold leading-snug">{project.topic}</strong>
          <p className={cn("mt-1 line-clamp-2 min-h-8 text-xs leading-snug", project.excerpt ? "text-muted-foreground" : "italic text-muted-foreground/60")}>
            {project.excerpt || "Nothing written yet"}
          </p>
        </div>

        <div className="mt-auto space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className={cn("max-w-full truncate rounded-sm px-1.5 py-px text-[11.5px] font-medium leading-4", stage.tone)}>
              {stage.label}
            </span>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {completed}/{total}
            </span>
          </div>
          <div className="flex gap-0.5" aria-hidden>
            {(project.stepStates.length > 0 ? project.stepStates : Array.from({ length: total }, () => "todo" as StepState)).map(
              (state, index) => (
                <span key={index} className={cn("h-1 flex-1 rounded-sm", SEGMENT[state])} />
              ),
            )}
          </div>
          <p className="truncate text-[11px] text-muted-foreground">
            <span className="uppercase">{project.language}</span> · {platformLabel(project.platform)} ·{" "}
            {project.aspectRatio}
            {project.spentUsd > 0 ? <> · <span className="font-mono">{formatUsd(project.spentUsd)}</span></> : null} ·{" "}
            {relativeTime(project.updatedAt)}
          </p>
        </div>
      </div>
    </Link>
  );
}
