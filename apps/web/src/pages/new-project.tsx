import {
  ASPECT_RATIOS,
  AVAILABLE_PIPELINES,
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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/feedback";
import { Label, Textarea, fieldClass } from "@/components/ui/field";
import { NO_STYLE_CHOICES, StyleChoicesForm, type StyleChoices } from "@/components/style-choices";
import { api, ApiError } from "@/lib/api";
import { stylesQuery, workflowsQuery } from "@/lib/query";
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
        "min-h-7 whitespace-nowrap rounded-md border px-[11px] py-1 text-xs font-medium transition-colors",
        active
          ? "border-primary bg-primary-soft text-primary"
          : "border-input bg-card text-secondary-foreground hover:bg-muted hover:text-foreground",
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
  const [choices, setChoices] = useState<StyleChoices>(NO_STYLE_CHOICES);
  const [workflowId, setWorkflowId] = useState<string | null>(null);
  const [dialogue, setDialogue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const styles = useQuery(stylesQuery);
  const workflows = useQuery(workflowsQuery);
  // A workflow that makes generated clips changes what is asked: the exact words, no duration.
  const isClips = (workflows.data?.workflows ?? []).find((workflow) => workflow.id === workflowId)?.pipeline === "clips";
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
        ...(isClips ? {} : choices),
        workflowId,
        ...(isClips ? { dialogue: dialogue.trim() } : {}),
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
          <Button asChild variant="outline" size="sm">
            <a href="/">
              <ArrowLeft />
              Back
            </a>
          </Button>
        }
      />

      <form
        className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]"
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          if (topic.trim().length === 0) {
            setError("A topic is required.");
            return;
          }
          if (isClips && dialogue.trim().length === 0) {
            setError("Write the words that will be spoken.");
            return;
          }
          create.mutate();
        }}
      >
        <div className="grid gap-4">
          <Card>
            <CardHeader>
              <CardTitle>What is it about?</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3.5">
              <div className="space-y-1.5">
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
              <div className="space-y-1.5">
                <Label htmlFor="notes">Notes or references (optional)</Label>
                <Textarea
                  id="notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Links, facts that must be included, things to avoid…"
                  className="min-h-20"
                />
              </div>
              <div className="space-y-1.5">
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

          {!isClips ? (
            <Card>
              <CardHeader>
                <CardTitle>Duration</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(110px,1fr))]">
                  {DURATION_FORMATS.map((value) => {
                    const item = FORMAT_SPECS[value];
                    const active = durationFormat === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        onClick={() => chooseFormat(value)}
                        className={cn(
                          "rounded-md border px-3 py-2.5 text-left transition-colors",
                          active
                            ? "border-primary bg-primary-soft"
                            : "border-input bg-card hover:bg-muted",
                        )}
                      >
                        <div
                          className={cn(
                            "text-sm font-semibold",
                            active ? "text-primary" : "text-secondary-foreground",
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
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Platform and framing</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3.5">
              <div className="space-y-1.5">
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
              <div className="grid gap-3.5 sm:grid-cols-2">
                <div className="space-y-1.5">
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
                <div className="space-y-1.5">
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

          <Card>
            <CardHeader>
              <CardTitle>Workflow</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2">
              <Label htmlFor="workflow">Method to follow (optional)</Label>
              <select
                id="workflow"
                value={workflowId ?? ""}
                disabled={workflows.isPending}
                onChange={(event) => setWorkflowId(event.target.value || null)}
                className={cn(fieldClass, "h-8")}
              >
                <option value="">None</option>
                {(workflows.data?.workflows ?? []).map((workflow) => {
                  const runnable = AVAILABLE_PIPELINES.includes(workflow.pipeline);
                  return (
                    <option key={workflow.id} value={workflow.id} disabled={!runnable}>
                      {workflow.name}
                      {runnable ? "" : " (generated clips: not available yet)"}
                    </option>
                  );
                })}
              </select>
              <p className="text-[11px] leading-normal text-muted-foreground">
                {(workflows.data?.workflows ?? []).find((workflow) => workflow.id === workflowId)?.description ||
                  "A workflow is a written method you uploaded. Its instructions are added to every writing step. Add one on the Workflows page."}
              </p>
            </CardContent>
          </Card>

          {isClips ? (
            <Card>
              <CardHeader>
                <CardTitle>The words</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-2">
                <Label htmlFor="dialogue">Exactly what is spoken</Label>
                <Textarea
                  id="dialogue"
                  value={dialogue}
                  onChange={(event) => setDialogue(event.target.value)}
                  className="min-h-28"
                  placeholder="The words, in the order they are said. The plan splits them across clips but never changes them."
                />
                <p className="text-[11px] leading-normal text-muted-foreground">
                  A voice speaks about 2.5 to 3 words a second, and a clip is 4 to 15 seconds, so 25 words fill about 10 seconds.
                </p>
              </CardContent>
            </Card>
          ) : null}

          {!isClips ? (
            <Card>
              <CardHeader>
                <CardTitle>Style</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3">
                <p className="text-xs text-muted-foreground">
                  All optional. Leave a choice on Default for the plain behaviour, and change any of them later.
                </p>
                <StyleChoicesForm
                  value={choices}
                  onChange={setChoices}
                  options={styles.data?.options ?? []}
                  disabled={styles.isPending}
                />
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div className="lg:sticky lg:top-0 lg:self-start">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="size-[15px] text-primary" />
                What happens next
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3.5">
              {isClips ? (
                <>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                  <div>
                    <dt className="eyebrow">Clip length</dt>
                    <dd className="mt-0.5 font-medium">4–15 s</dd>
                  </div>
                  <div>
                    <dt className="eyebrow">Aspect</dt>
                    <dd className="mt-0.5 font-medium">{aspectRatio}</dd>
                  </div>
                </dl>

                <Separator />

                <div className="eyebrow">Up next</div>
                <ol className="grid gap-2 text-xs text-secondary-foreground">
                  <li className="flex gap-2.5">
                    <span className="font-mono font-medium text-primary">2</span>
                    Your words split into clips, with a video prompt for each
                  </li>
                  <li className="flex gap-2.5">
                    <span className="font-mono font-medium text-primary">3</span>
                    Reference pictures of the character and anything else that must stay the same
                  </li>
                  <li className="flex gap-2.5">
                    <span className="font-mono font-medium text-primary">4</span>
                    A voice line for each clip, as a voice reference
                  </li>
                  <li className="flex gap-2.5">
                    <span className="font-mono font-medium text-primary">5</span>
                    The clips, one at a time, each priced before you press the button
                  </li>
                </ol>

                <Separator />

                <p className="rounded-md border border-border/60 bg-muted px-3 py-2.5 text-xs leading-normal text-secondary-foreground">
                  Planning the clips is text only and costs a fraction of a cent. Reference pictures, voice lines and clips
                  cost money, and a clip is the expensive part.
                </p>

                </>
              ) : (
                <>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                  <div>
                    <dt className="eyebrow">Duration</dt>
                    <dd className="mt-0.5 font-medium">{spec.label}</dd>
                  </div>
                  <div>
                    <dt className="eyebrow">Scenes</dt>
                    <dd className="mt-0.5 font-medium">
                      {spec.scenes[0]}–{spec.scenes[1]}
                    </dd>
                  </div>
                  <div>
                    <dt className="eyebrow">Aspect</dt>
                    <dd className="mt-0.5 font-medium">{aspectRatio}</dd>
                  </div>
                  <div>
                    <dt className="eyebrow">Mode</dt>
                    <dd className="mt-0.5 font-medium capitalize">{defaultModeFor(durationFormat)}</dd>
                  </div>
                </dl>

                <Separator />

                <div className="eyebrow">Up next</div>
                <ol className="grid gap-2 text-xs text-secondary-foreground">
                  <li className="flex gap-2.5">
                    <span className="font-mono font-medium text-primary">2</span>
                    Five angles sized for a {formatAdjective(durationFormat)} video
                  </li>
                  <li className="flex gap-2.5">
                    <span className="font-mono font-medium text-primary">3</span>
                    Three to five hooks, each with a visual idea
                  </li>
                  <li className="flex gap-2.5">
                    <span className="font-mono font-medium text-primary">4</span>
                    Full script as {spec.scenes[0]}–{spec.scenes[1]} scenes
                  </li>
                  <li className="flex gap-2.5">
                    <span className="font-mono font-medium text-primary">5</span>
                    AI review before any media is generated
                  </li>
                </ol>

                <Separator />

                <p className="rounded-md border border-border/60 bg-muted px-3 py-2.5 text-xs leading-normal text-secondary-foreground">
                  Steps 1–6 are text only and effectively free. Voice, images and
                  rendering start at step 7, after you approve the review.
                </p>

                </>
              )}

              {error ? (
                <p className="rounded-lg border border-destructive/20 bg-destructive/8 px-3 py-2.5 text-xs text-destructive">
                  {error}
                </p>
              ) : null}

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
