import { FORMAT_SPECS } from "@cg/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Plus, Video } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/feedback";
import { projectsQuery } from "@/lib/query";
import { relativeTime } from "@/lib/utils";

export function DashboardPage() {
  const { data, isPending } = useQuery(projectsQuery);
  const projects = data?.projects ?? [];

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
        <div className="grid gap-3">
          {[0, 1, 2].map((key) => (
            <div
              key={key}
              className="h-20 animate-pulse rounded-xl border border-border bg-card/50"
            />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <Card className="mx-auto max-w-lg">
          <CardContent className="flex flex-col items-center gap-4 py-14 text-center">
            <div className="grid size-12 place-items-center rounded-full border border-primary/25 bg-primary/10">
              <Video className="size-5 text-primary" />
            </div>
            <div>
              <p className="font-medium">No projects yet</p>
              <p className="mx-auto mt-1.5 max-w-xs text-sm leading-relaxed text-muted-foreground">
                Start with a topic and a duration. Steps 1–6 are text only, so nothing
                is spent until you approve the script.
              </p>
            </div>
            <Button asChild size="sm" className="mt-1">
              <Link to="/projects/new">
                <Plus />
                Create project
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {projects.map((project) => {
            const spec = FORMAT_SPECS[project.durationFormat];
            return (
              <Link
                key={project.id}
                to="/projects/$projectId"
                params={{ projectId: project.id }}
                className="group"
              >
                <Card className="transition-colors group-hover:border-border/80 group-hover:bg-card/80">
                  <CardContent className="flex items-center gap-4 pt-5">
                    <div className="grid size-11 shrink-0 place-items-center rounded-lg border border-border bg-secondary text-xs font-semibold">
                      {project.durationFormat}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{project.topic}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Badge tone="muted">{spec.label}</Badge>
                        <Badge tone="muted">{project.platform}</Badge>
                        <Badge tone="muted">{project.aspectRatio}</Badge>
                        <Badge tone={project.mode === "quick" ? "primary" : "muted"}>
                          {project.mode}
                        </Badge>
                        <span className="text-[11px] text-muted-foreground">
                          step {project.currentStep}/11 · {relativeTime(project.updatedAt)}
                        </span>
                      </div>
                    </div>
                    <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
