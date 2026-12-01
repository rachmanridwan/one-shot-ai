import {
  ASPECT_RATIOS,
  DEFAULT_FORMAT,
  DURATION_FORMATS,
  FORMAT_SPECS,
  LANGUAGES,
  PLATFORMS,
  PROJECT_GOALS,
  defaultModeFor,
  formatAdjective,
  type AspectRatio,
  type DurationFormat,
  type Language,
  type Platform,
  type ProjectGoal,
} from "@cg/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/feedback";
import { Label, Textarea } from "@/components/ui/field";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

function Chip({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
        active
          ? "border-primary/50 bg-primary/12 text-primary"
          : "border-border bg-transparent text-muted-foreground hover:border-border/80 hover:bg-accent hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

const GOAL_LABELS: Record<ProjectGoal, string> = {
  educate: "Educate",
  entertain: "Entertain",
  promote: "Promote",
};

const PLATFORM_LABELS: Record<Platform, string> = {
  tiktok: "TikTok",
  reels: "Reels",
  shorts: "Shorts",
  youtube: "YouTube",
  facebook: "Facebook",
};

const LANGUAGE_LABELS: Record<Language, string> = {
  id: "Bahasa Indonesia",
  en: "English",
};

export function NewProjectPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState("");
  const [goal, setGoal] = useState<ProjectGoal>("educate");
  const [durationFormat, setDurationFormat] = useState<DurationFormat>(DEFAULT_FORMAT);
  const [platform, setPlatform] = useState<Platform>(
    FORMAT_SPECS[DEFAULT_FORMAT].defaultPlatforms[0] ?? "tiktok",
  );
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(
    FORMAT_SPECS[DEFAULT_FORMAT].defaultAspectRatio,
  );
  const [language, setLanguage] = useState<Language>("id");
  const [error, setError] = useState<string | null>(null);

  const spec = FORMAT_SPECS[durationFormat];

  function chooseFormat(next: DurationFormat) {
    setDurationFormat(next);
    const nextSpec = FORMAT_SPECS[next];
    setPlatform(nextSpec.defaultPlatforms[0] ?? "tiktok");
    setAspectRatio(nextSpec.defaultAspectRatio);
  }

  const create = useMutation({
    mutationFn: () =>
      api.createProject({
        topic: topic.trim(),
        notes,
        goal,
        durationFormat,
        platform,
        aspectRatio,
        language,
        mode: defaultModeFor(durationFormat),
      }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      await navigate({
        to: "/projects/$projectId",
        params: { projectId: result.project.id },
      });
    },
    onError: (cause) => {
      setError(
        cause instanceof ApiError ? cause.message : "Could not create the project.",
      );
    },
  });

  return (
    <>
      <PageHeader
        title="New project"
        description="Step 1 of 11. Duration decides the script length, structure and scene count."
        actions={
          <Button asChild variant="ghost" size="sm">
            <a href="/">
              <ArrowLeft />
              Back
            </a>
          </Button>
        }
      />

      <form
        className="grid gap-5 lg:grid-cols-[1.6fr_1fr]"
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          if (topic.trim().length === 0) {
            setError("A topic is required.");
            return;
          }
          create.mutate();
        }}
      >
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>What is it about?</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="topic">Topic</Label>
                <Textarea
                  id="topic"
                  autoFocus
                  value={topic}
                  onChange={(event) => setTopic(event.target.value)}
                  placeholder="e.g. Why your first coffee should wait 90 minutes"
                  className="min-h-20"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="notes">Notes or references (optional)</Label>
                <Textarea
                  id="notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Links, facts that must be included, things to avoid…"
                  className="min-h-20"
                />
              </div>
              <div className="space-y-2">
                <Label>Goal</Label>
                <div className="flex flex-wrap gap-2">
                  {PROJECT_GOALS.map((value) => (
                    <Chip
                      key={value}
                      active={goal === value}
                      onClick={() => setGoal(value)}
                    >
                      {GOAL_LABELS[value]}
                    </Chip>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Duration</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {DURATION_FORMATS.map((value) => {
                  const item = FORMAT_SPECS[value];
                  const active = durationFormat === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => chooseFormat(value)}
                      className={cn(
                        "rounded-lg border p-3 text-left transition-colors",
                        active
                          ? "border-primary/50 bg-primary/10"
                          : "border-border hover:bg-accent",
                      )}
                    >
                      <div
                        className={cn(
                          "text-sm font-semibold",
                          active ? "text-primary" : "text-foreground",
                        )}
                      >
                        {item.label}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {item.narrationWords[0]}–{item.narrationWords[1]} words
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                {spec.structure} · {spec.scenes[0]}–{spec.scenes[1]} scenes ·{" "}
                {defaultModeFor(durationFormat)} mode
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Platform and framing</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Platform</Label>
                <div className="flex flex-wrap gap-2">
                  {PLATFORMS.map((value) => (
                    <Chip
                      key={value}
                      active={platform === value}
                      onClick={() => setPlatform(value)}
                    >
                      {PLATFORM_LABELS[value]}
                    </Chip>
                  ))}
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Aspect ratio</Label>
                  <div className="flex flex-wrap gap-2">
                    {ASPECT_RATIOS.map((value) => (
                      <Chip
                        key={value}
                        active={aspectRatio === value}
                        onClick={() => setAspectRatio(value)}
                      >
                        {value}
                      </Chip>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>Language</Label>
                  <div className="flex flex-wrap gap-2">
                    {LANGUAGES.map((value) => (
                      <Chip
                        key={value}
                        active={language === value}
                        onClick={() => setLanguage(value)}
                      >
                        {LANGUAGE_LABELS[value]}
                      </Chip>
                    ))}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="lg:sticky lg:top-8 lg:self-start">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="size-4 text-primary" />
                What happens next
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Duration
                  </dt>
                  <dd className="font-medium">{spec.label}</dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Scenes
                  </dt>
                  <dd className="font-medium">
                    {spec.scenes[0]}–{spec.scenes[1]}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Aspect
                  </dt>
                  <dd className="font-medium">{aspectRatio}</dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Mode
                  </dt>
                  <dd className="font-medium">{defaultModeFor(durationFormat)}</dd>
                </div>
              </dl>

              <Separator />

              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Up next
              </div>
              <ol className="space-y-2 text-xs text-muted-foreground">
                <li className="flex gap-2">
                  <span className="font-mono text-foreground/70">2</span>
                  Five angles sized for a {formatAdjective(durationFormat)} video
                </li>
                <li className="flex gap-2">
                  <span className="font-mono text-foreground/70">3</span>
                  Three to five hooks, each with a visual idea
                </li>
                <li className="flex gap-2">
                  <span className="font-mono text-foreground/70">4</span>
                  Full script as {spec.scenes[0]}–{spec.scenes[1]} scenes
                </li>
                <li className="flex gap-2">
                  <span className="font-mono text-foreground/70">5</span>
                  AI review before any media is generated
                </li>
              </ol>

              <Separator />

              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Steps 1–6 are text only and effectively free. Voice, images and
                rendering start at step 7, after you approve the review.
              </p>

              {error ? <p className="text-xs text-destructive">{error}</p> : null}

              <Button
                type="submit"
                className="w-full"
                disabled={create.isPending || topic.trim().length === 0}
              >
                {create.isPending ? <Loader2 className="animate-spin" /> : null}
                Create project
              </Button>
            </CardContent>
          </Card>
        </div>
      </form>
    </>
  );
}
