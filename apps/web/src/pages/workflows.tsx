import {
  CAPTION_STYLES,
  MAX_WORKFLOW_CHARS,
  WORKFLOW_PIPELINES,
  WORKFLOW_PIPELINE_LABELS,
  workflowStats,
  type ParsedWorkflow,
  type Workflow,
  type WorkflowInputs,
  type WorkflowLocks,
  type WorkflowPipeline,
} from "@cg/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Copy, Loader2, Pencil, Plus, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/feedback";
import { Input, Label, Textarea, fieldClass } from "@/components/ui/field";
import { api, ApiError } from "@/lib/api";
import { workflowsQuery } from "@/lib/query";
import { cn, formatUsd } from "@/lib/utils";

/**
 * Workflows: written methods that you upload or paste. The app ships none. The text is
 * added to what the writer is told for every writing step of a project that follows it.
 */

type Draft = {
  /** null while creating. */
  id: string | null;
  name: string;
  description: string;
  instructions: string;
  pipeline: WorkflowPipeline;
  inputs: WorkflowInputs;
  locks: WorkflowLocks;
};

const BLANK: Draft = {
  id: null,
  name: "",
  description: "",
  instructions: "",
  pipeline: "narrated",
  inputs: { dialogue: false, characterImage: false, productImage: false, voiceSample: false },
  locks: { captionStyle: null, maxClipSeconds: null, resolution: null },
};

export function WorkflowsPage() {
  const { data, isPending, isError } = useQuery(workflowsQuery);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workflows = data?.workflows ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Workflows"
        description="A workflow is a written method for making a kind of video. Upload a .md or .txt file, or paste the text. Its instructions are added to every writing step of a project that follows it."
        actions={
          <Button
            size="sm"
            onClick={() => {
              setError(null);
              setDraft(BLANK);
            }}
          >
            <Plus />
            Add workflow
          </Button>
        }
      />

      {error ? (
        <p className="rounded-lg border border-destructive/20 bg-destructive/8 px-3.5 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {isError ? <p className="text-sm text-destructive">Could not load the workflows.</p> : null}

      {draft ? (
        <WorkflowEditor key={draft.id ?? "new"} initial={draft} onClose={() => setDraft(null)} />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Your workflows</CardTitle>
          <CardDescription>
            Each project can follow one. Nothing is built in, so this list starts empty.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {isPending ? <p className="px-4 pb-4 text-muted-foreground">Loading…</p> : null}
          {!isPending && workflows.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted-foreground">
              No workflows yet. Add one to give a project a method to follow.
            </p>
          ) : null}
          {workflows.map((workflow) => (
            <WorkflowRow
              key={workflow.id}
              workflow={workflow}
              onEdit={(next) => {
                setError(null);
                setDraft(next);
              }}
              onError={setError}
            />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function WorkflowRow({
  workflow,
  onEdit,
  onError,
}: {
  workflow: Workflow;
  onEdit: (draft: Draft) => void;
  onError: (message: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["workflows"] });
  const fail = (cause: unknown) => onError(cause instanceof ApiError ? cause.message : "That did not work.");

  const duplicate = useMutation({
    mutationFn: () => api.duplicateWorkflow(workflow.id),
    onMutate: () => onError(null),
    onSuccess: refresh,
    onError: fail,
  });
  const archive = useMutation({
    mutationFn: () => api.archiveWorkflow(workflow.id),
    onMutate: () => onError(null),
    onSuccess: refresh,
    onError: fail,
  });
  const busy = duplicate.isPending || archive.isPending;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border/60 px-4 py-3 last:border-b-0">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-center gap-1.5">
          <strong className="truncate font-semibold">{workflow.name}</strong>
          {workflow.mine ? <Badge tone="primary">mine</Badge> : null}
          {workflow.shared && !workflow.mine ? <Badge tone="muted">shared</Badge> : null}
          {workflow.pipeline === "clips" ? <Badge tone="warning">generated clips: not runnable yet</Badge> : null}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {workflow.description || "No description"} · {workflow.chars.toLocaleString()} characters, about{" "}
          {workflow.approxTokens.toLocaleString()} tokens
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        {workflow.canEdit ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              onEdit({
                id: workflow.id,
                name: workflow.name,
                description: workflow.description,
                instructions: workflow.instructions,
                pipeline: workflow.pipeline,
                inputs: workflow.inputs,
                locks: workflow.locks,
              })
            }
          >
            <Pencil />
            Edit
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => duplicate.mutate()}>
          {duplicate.isPending ? <Loader2 className="animate-spin" /> : <Copy />}
          Copy
        </Button>
        {workflow.canEdit ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  `Archive "${workflow.name}"? Projects that follow it keep using it, and it leaves the lists.`,
                )
              ) {
                archive.mutate();
              }
            }}
          >
            {archive.isPending ? <Loader2 className="animate-spin" /> : <Archive />}
            Archive
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function WorkflowEditor({ initial, onClose }: { initial: Draft; onClose: () => void }) {
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [read, setRead] = useState<ParsedWorkflow | null>(null);
  const [reading, setReading] = useState(false);

  const stats = workflowStats(draft.instructions);
  const tooLong = draft.instructions.length > MAX_WORKFLOW_CHARS;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: draft.name,
        description: draft.description,
        instructions: draft.instructions,
        pipeline: draft.pipeline,
        inputs: draft.inputs,
        locks: draft.locks,
      };
      return draft.id === null ? api.createWorkflow(body) : api.updateWorkflow(draft.id, body);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["workflows"] });
      onClose();
    },
    onError: (cause) => setProblem(cause instanceof ApiError ? cause.message : "Could not save."),
  });

  async function onFile(file: File | undefined) {
    if (!file) return;
    setProblem(null);
    setReading(true);
    try {
      const parsed = await api.parseWorkflow(await file.text(), file.name);
      setRead(parsed);
      setDraft((current) => ({
        ...current,
        name: parsed.name,
        description: parsed.description,
        instructions: parsed.instructions,
      }));
    } catch (cause) {
      setRead(null);
      setProblem(cause instanceof ApiError ? cause.message : "Could not read that file.");
    } finally {
      setReading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  function submit() {
    setProblem(null);
    if (draft.name.trim().length === 0) {
      setProblem("Give it a name.");
      return;
    }
    if (draft.instructions.trim().length === 0) {
      setProblem("The instructions are empty.");
      return;
    }
    if (tooLong) {
      setProblem(`The instructions are over ${MAX_WORKFLOW_CHARS.toLocaleString()} characters.`);
      return;
    }
    save.mutate();
  }

  const isClips = draft.pipeline === "clips";

  return (
    <Card className="border-primary/40">
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>{draft.id === null ? "New workflow" : "Edit workflow"}</CardTitle>
          <CardDescription>
            Upload a file to fill this in, or paste and edit the text yourself.
          </CardDescription>
        </div>
        <Button size="icon" variant="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </CardHeader>
      <CardContent className="grid gap-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInput}
            type="file"
            accept=".md,.txt,text/markdown,text/plain"
            className="sr-only"
            id="workflow-file"
            onChange={(event) => void onFile(event.target.files?.[0])}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={reading}
            onClick={() => fileInput.current?.click()}
          >
            {reading ? <Loader2 className="animate-spin" /> : <Upload />}
            Upload a .md or .txt file
          </Button>
          <span className="text-[11px] text-muted-foreground">
            A first block with <code className="font-mono">name:</code> and{" "}
            <code className="font-mono">description:</code> fills those fields.
          </span>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="workflow-name">Name</Label>
            <Input
              id="workflow-name"
              value={draft.name}
              maxLength={80}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="workflow-description">Description (optional)</Label>
            <Input
              id="workflow-description"
              value={draft.description}
              maxLength={300}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="workflow-instructions">Instructions</Label>
          <Textarea
            id="workflow-instructions"
            value={draft.instructions}
            onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
            className="min-h-56 font-mono text-xs"
            placeholder="Paste the method here, in plain words."
          />
          <p className={cn("text-[11px]", tooLong ? "text-destructive" : "text-muted-foreground")}>
            {stats.chars.toLocaleString()} of {MAX_WORKFLOW_CHARS.toLocaleString()} characters, about{" "}
            {stats.approxTokens.toLocaleString()} tokens.
            {read && !tooLong
              ? ` Adds about ${formatUsd(read.addedUsdPerCall)} to each writing call at the current model.`
              : " This text is sent with every writing step, so a longer method costs a little more each time."}
          </p>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="workflow-pipeline">Makes</Label>
            <select
              id="workflow-pipeline"
              value={draft.pipeline}
              className={cn(fieldClass, "h-8")}
              onChange={(event) => setDraft({ ...draft, pipeline: event.target.value as WorkflowPipeline })}
            >
              {WORKFLOW_PIPELINES.map((pipeline) => (
                <option key={pipeline} value={pipeline}>
                  {WORKFLOW_PIPELINE_LABELS[pipeline]}
                </option>
              ))}
            </select>
            {isClips ? (
              <p className="text-[11px] text-warning">
                You can save a generated-clips workflow now, but a project cannot follow it until
                clips are supported.
              </p>
            ) : null}
          </div>
        </div>

        {isClips ? (
          <div className="grid gap-3 rounded-md border border-border/60 bg-muted p-3">
            <div className="space-y-1.5">
              <Label>A project that follows it must provide</Label>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {(
                  [
                    ["dialogue", "The spoken lines"],
                    ["characterImage", "A character picture"],
                    ["productImage", "A product picture"],
                    ["voiceSample", "A voice sample"],
                  ] as const
                ).map(([key, text]) => (
                  <label key={key} className="flex items-center gap-1.5 text-xs text-secondary-foreground">
                    <input
                      type="checkbox"
                      checked={draft.inputs[key]}
                      onChange={(event) =>
                        setDraft({ ...draft, inputs: { ...draft.inputs, [key]: event.target.checked } })
                      }
                    />
                    {text}
                  </label>
                ))}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="lock-captions">Captions fixed to</Label>
                <select
                  id="lock-captions"
                  value={draft.locks.captionStyle ?? ""}
                  className={cn(fieldClass, "h-8")}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      locks: {
                        ...draft.locks,
                        captionStyle: (event.target.value || null) as WorkflowLocks["captionStyle"],
                      },
                    })
                  }
                >
                  <option value="">Not fixed</option>
                  {CAPTION_STYLES.map((style) => (
                    <option key={style} value={style}>
                      {style}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lock-seconds">Longest clip (seconds)</Label>
                <Input
                  id="lock-seconds"
                  type="number"
                  min={1}
                  max={30}
                  value={draft.locks.maxClipSeconds ?? ""}
                  placeholder="Not fixed"
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      locks: {
                        ...draft.locks,
                        maxClipSeconds: event.target.value === "" ? null : Number(event.target.value),
                      },
                    })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lock-resolution">Resolution fixed to</Label>
                <select
                  id="lock-resolution"
                  value={draft.locks.resolution ?? ""}
                  className={cn(fieldClass, "h-8")}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      locks: {
                        ...draft.locks,
                        resolution: (event.target.value || null) as WorkflowLocks["resolution"],
                      },
                    })
                  }
                >
                  <option value="">Not fixed</option>
                  <option value="480p">480p</option>
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                </select>
              </div>
            </div>
          </div>
        ) : null}

        {problem ? (
          <p className="rounded-lg border border-destructive/20 bg-destructive/8 px-3 py-2.5 text-xs text-destructive">
            {problem}
          </p>
        ) : null}

        <div className="flex items-center gap-2">
          <Button size="sm" disabled={save.isPending || reading} onClick={submit}>
            {save.isPending ? <Loader2 className="animate-spin" /> : null}
            Save
          </Button>
          <Button size="sm" variant="ghost" disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
