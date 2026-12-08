import { FORMAT_SPECS, platformLabel } from "@cg/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Plus, Search, Video } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/feedback";
import { projectsQuery } from "@/lib/query";
import { stepsFor } from "@/lib/steps";
import { relativeTime } from "@/lib/utils";

export function DashboardPage() {
  const { data, isPending } = useQuery(projectsQuery);
  const projects = data?.projects ?? [];
  const [filter, setFilter] = useState("");

  const needle = filter.trim().toLowerCase();
  const visible = needle
    ? projects.filter(
        (project) =>
          project.topic.toLowerCase().includes(needle) ||
          platformLabel(project.platform).toLowerCase().includes(needle),
      )
    : projects;

  return (
    <>
      <PageHeader
        title="Projects"
        description="Each project is one video: topic, script, voice, visuals and export."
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
        <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border">
          {[0, 1, 2].map((key) => (
            <div key={key} className="h-[60px] animate-pulse bg-card" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <Card className="mx-auto max-w-[520px]">
          <CardContent className="flex flex-col items-center px-6 py-11 text-center">
            <div className="grid h-8 w-[42px] place-items-center rounded-xl bg-primary-soft text-primary">
              <Video className="size-[18px]" />
            </div>
            <h3 className="mb-1 mt-3 text-[15px] font-bold text-secondary-foreground">
              No projects yet
            </h3>
            <p className="mx-auto max-w-80 leading-normal text-muted-foreground">
              Start with a topic and a duration. Steps 1–6 are text only, so nothing is
              spent until you approve the script.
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
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">All projects</h2>
              <Badge tone="primary">{projects.length}</Badge>
            </div>
            <div className="flex h-[30px] w-[min(260px,100%)] items-center gap-2 rounded-md border border-border bg-muted px-2 text-muted-foreground">
              <Search className="size-[15px] flex-none" />
              <input
                type="search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Filter by topic or platform"
                aria-label="Filter projects"
                className="w-full min-w-0 border-0 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
          </div>

          {visible.map((project) => {
            const spec = FORMAT_SPECS[project.durationFormat];
            const { completed, total, nextStep } = project.progress;
            const pct = Math.min(100, (completed / total) * 100);
            const finished = completed >= total;
            return (
              <Link
                key={project.id}
                to="/projects/$projectId"
                params={{ projectId: project.id }}
                className="flex min-h-[60px] items-center gap-3 border-b border-border/60 px-4 py-2.5 text-left text-foreground transition-colors last:border-b-0 hover:bg-muted"
              >
                <span className="grid size-9 flex-none place-items-center rounded-md bg-primary-soft text-xs font-bold text-primary">
                  {project.durationFormat}
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-sm font-semibold">
                    {project.topic}
                  </strong>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Badge>{project.pipeline === "clips" ? "clips" : spec.label}</Badge>
                    <Badge>{platformLabel(project.platform)}</Badge>
                    <Badge>{project.aspectRatio}</Badge>
                    <Badge tone={project.mode === "quick" ? "primary" : "default"} className="capitalize">
                      {project.mode}
                    </Badge>
                    <span className="whitespace-nowrap text-[11px] text-muted-foreground">
                      {finished ? "finished" : `next: ${stepsFor(project.pipeline)[nextStep - 1]?.title ?? "—"}`} · updated{" "}
                      {relativeTime(project.updatedAt)}
                    </span>
                  </span>
                </span>
                <span className="hidden w-[110px] min-w-20 flex-none flex-col items-end gap-1.5 sm:flex">
                  <span className="whitespace-nowrap text-[11px] leading-tight text-muted-foreground">
                    {completed} of {total} done
                  </span>
                  <span className="block h-1 w-full overflow-hidden rounded-sm bg-secondary">
                    <span
                      className="block h-full rounded-sm bg-primary"
                      style={{ width: `${pct}%` }}
                    />
                  </span>
                </span>
                <ArrowRight className="size-4 flex-none text-muted-foreground" />
              </Link>
            );
          })}

          {visible.length === 0 ? (
            <p className="px-4 py-6 text-center text-muted-foreground">
              No projects match “{filter}”.
            </p>
          ) : null}
        </Card>
      )}
    </>
  );
}
