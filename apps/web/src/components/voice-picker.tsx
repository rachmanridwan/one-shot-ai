import type { Project, VoiceOption } from "@cg/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, Loader2, Mic, Search } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/feedback";
import { Input } from "@/components/ui/field";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

type Scope = "library" | "account";

/**
 * Choose the narrator for one project.
 *
 * Lists come straight from the voice provider (free), with a sample you can play
 * before choosing. "Indonesian library" searches the provider's public voices
 * labelled Indonesian; "My voices" lists what is already in your account. The
 * choice is saved on the project, so the voice job just uses it.
 */
export function VoicePicker({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(!project.voiceId);
  const [scope, setScope] = useState<Scope>("library");
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);

  const list = useQuery({
    queryKey: ["voices", scope, search, page],
    queryFn: () => api.voices({ scope, q: search, page }),
    enabled: open,
    retry: false,
    staleTime: 5 * 60_000,
  });

  const choose = useMutation({
    mutationFn: (voice: { id: string; name: string } | null) =>
      api.updateProject(project.id, {
        voiceId: voice?.id ?? null,
        voiceName: voice?.name ?? null,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace", project.id] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
      ]);
    },
  });

  const switchScope = (next: Scope) => {
    setScope(next);
    setPage(0);
  };

  return (
    <Card>
      <CardContent className="space-y-3 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <Mic className="size-3.5 text-primary" />
            {project.voiceId ? (
              <span>
                Narrator: <strong>{project.voiceName ?? project.voiceId}</strong>
              </span>
            ) : (
              <span className="text-muted-foreground">
                No narrator chosen yet. Pick one below, or the default from .env is used.
              </span>
            )}
          </div>
          <div className="flex gap-2">
            {project.voiceId ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={choose.isPending}
                onClick={() => choose.mutate(null)}
              >
                Clear
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={() => setOpen((value) => !value)}>
              {open ? "Hide voices" : "Choose voice"}
            </Button>
          </div>
        </div>

        {choose.error ? (
          <p className="text-[11px] text-destructive">{(choose.error as Error).message}</p>
        ) : null}

        {open ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ["library", "Indonesian library"],
                  ["account", "My voices"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => switchScope(value)}
                  className={cn(
                    "rounded border px-2.5 py-1 text-xs",
                    scope === value
                      ? "border-primary/50 bg-primary/12 text-primary"
                      : "border-border text-muted-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
              <form
                className="ml-auto flex items-center gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  setPage(0);
                  setSearch(draft);
                }}
              >
                <Input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Search by name or style"
                  className="h-8 w-52 text-xs"
                />
                <Button size="sm" variant="outline" type="submit">
                  <Search />
                </Button>
              </form>
            </div>

            {list.isLoading ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> Loading voices…
              </p>
            ) : null}
            {list.isError ? (
              <p className="text-xs text-destructive">
                Could not load voices: {(list.error as Error).message}
              </p>
            ) : null}
            {list.data?.note ? (
              <p className="text-[11px] text-muted-foreground">{list.data.note}</p>
            ) : null}
            {list.data && list.data.voices.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No voices found{search ? ` for “${search}”` : ""}.
              </p>
            ) : null}

            <div className="space-y-2">
              {list.data?.voices.map((voice) => (
                <VoiceRow
                  key={voice.id}
                  voice={voice}
                  selected={voice.id === project.voiceId}
                  busy={choose.isPending}
                  onChoose={() => choose.mutate({ id: voice.id, name: voice.name })}
                />
              ))}
            </div>

            {list.data && (page > 0 || list.data.hasMore) ? (
              <div className="flex items-center justify-between pt-1">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={page === 0}
                  onClick={() => setPage((value) => Math.max(0, value - 1))}
                >
                  <ChevronLeft /> Previous
                </Button>
                <span className="text-[11px] text-muted-foreground">Page {page + 1}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!list.data.hasMore}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Next <ChevronRight />
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function VoiceRow({
  voice,
  selected,
  busy,
  onChoose,
}: {
  voice: VoiceOption;
  selected: boolean;
  busy: boolean;
  onChoose: () => void;
}) {
  const facts = [voice.gender, voice.age, voice.accent, voice.useCase?.replace(/_/g, " ")].filter(
    (fact): fact is string => Boolean(fact),
  );

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3",
        selected ? "border-primary/50 bg-primary/5" : "border-border",
      )}
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium">{voice.name}</span>
          {voice.language ? <Badge tone="muted">{voice.language}</Badge> : null}
          {facts.map((fact) => (
            <Badge key={fact} tone="muted">
              {fact}
            </Badge>
          ))}
        </div>
        {voice.description ? (
          <p className="line-clamp-2 text-[11px] text-muted-foreground">{voice.description}</p>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        {voice.previewUrl ? (
          <audio
            controls
            preload="none"
            src={voice.previewUrl}
            className="h-8 w-48"
            onPlay={(event) => {
              // One sample at a time.
              document.querySelectorAll("audio").forEach((other) => {
                if (other !== event.currentTarget) other.pause();
              });
            }}
          />
        ) : (
          <span className="text-[11px] text-muted-foreground">no sample</span>
        )}
        <Button size="sm" variant={selected ? "secondary" : "outline"} disabled={busy || selected} onClick={onChoose}>
          {selected ? (
            <>
              <Check /> Chosen
            </>
          ) : (
            "Use this voice"
          )}
        </Button>
      </div>
    </div>
  );
}
