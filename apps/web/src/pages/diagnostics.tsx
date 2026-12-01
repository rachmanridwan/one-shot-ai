import { demoVideoProps } from "@cg/video";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Boxes, Film, HardDrive, Loader2, Play } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { JobStatus, useJobSubscription } from "@/components/job-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/feedback";
import { api } from "@/lib/api";
import { systemInfoQuery } from "@/lib/query";
import { STEPS } from "@/lib/steps";

/**
 * Phase 0 exit gate, in the UI.
 *
 * Two jobs prove the architecture: a `system` job for queue + storage + signed
 * URLs, and a `render` job for the Remotion composition → MP4 path. Both run
 * through the worker, never in the browser.
 */
export function DiagnosticsPage() {
  const info = useQuery(systemInfoQuery);

  const smoke = useJobSubscription();
  const render = useJobSubscription();

  const runSmoke = useMutation({
    mutationFn: () => api.smoke("phase 0 smoke"),
    onSuccess: (result) => smoke.start(result.job),
  });

  const runRender = useMutation({
    mutationFn: () =>
      api.createJob({ type: "render", input: { videoProps: demoVideoProps } }),
    onSuccess: (result) => render.start(result.job),
  });

  const renderUrl =
    render.job?.status === "completed" &&
    typeof (render.job.output as Record<string, unknown> | null)?.url === "string"
      ? ((render.job.output as Record<string, unknown>).url as string)
      : null;

  return (
    <>
      <PageHeader
        title="Diagnostics"
        description="Infrastructure verification for Phase 0. These run real jobs through the real worker."
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Boxes className="size-4 text-muted-foreground" />
              Runtime
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs">
            {info.isPending ? (
              <p className="text-muted-foreground">Loading…</p>
            ) : info.data ? (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 font-mono">
                <Pair label="node" value={info.data.node} />
                <Pair label="platform" value={info.data.platform} />
                <Pair label="pid" value={String(info.data.pid)} />
                <Pair label="uptime" value={`${info.data.uptimeSeconds}s`} />
                <Pair label="storage" value={info.data.storageDriver} />
                <Pair label="env" value={info.data.nodeEnv} />
                <Pair label="chromium" value={info.data.chromiumMode} />
                <Pair label="web dist" value={info.data.webDistPresent ? "served" : "dev"} />
              </dl>
            ) : (
              <p className="text-destructive">Could not read system info.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HardDrive className="size-4 text-muted-foreground" />
              Queues
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {(info.data?.queues ?? []).map((queue) => (
              <div
                key={queue.name}
                className="flex items-center justify-between rounded-md border border-border px-2.5 py-1.5 text-xs"
              >
                <span className="font-mono">{queue.name}</span>
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">×{queue.concurrency}</span>
                  <Badge tone={queue.hasWorker ? "success" : "muted"}>
                    {queue.hasWorker ? "worker" : "idle"}
                  </Badge>
                </div>
              </div>
            ))}
            {info.isPending ? (
              <p className="text-xs text-muted-foreground">Loading…</p>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Boxes className="size-4 text-muted-foreground" />
              Smoke test
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Enqueues a job that writes a file through the storage adapter, reads the
              bytes back, and returns a signed URL.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button
              size="sm"
              onClick={() => {
                smoke.reset();
                runSmoke.mutate();
              }}
              disabled={runSmoke.isPending || smoke.job?.status === "active"}
            >
              {runSmoke.isPending ? <Loader2 className="animate-spin" /> : <Play />}
              Run smoke job
            </Button>
            <JobStatus job={smoke.job} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Film className="size-4 text-muted-foreground" />
              Render test
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Renders the demo composition — {demoVideoProps.scenes.length} scenes,{" "}
              {demoVideoProps.scenes
                .reduce((sum, scene) => sum + scene.durationInSeconds, 0)
                .toFixed(1)}
              s — to a 1080×1920 MP4 in the worker, using the same component the
              preview uses.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button
              size="sm"
              onClick={() => {
                render.reset();
                runRender.mutate();
              }}
              disabled={runRender.isPending || render.job?.status === "active"}
            >
              {runRender.isPending ? <Loader2 className="animate-spin" /> : <Play />}
              Render MP4
            </Button>

            <JobStatus job={render.job} />

            {renderUrl ? (
              <video
                src={renderUrl}
                controls
                className="max-h-[420px] w-auto rounded-lg border border-border bg-black"
              />
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader>
          <CardTitle>Not built yet</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-1.5">
          {STEPS.filter((step) => !step.cheap).map((step) => (
            <Badge key={step.step} tone="muted">
              {step.step}. {step.title}
            </Badge>
          ))}
        </CardContent>
      </Card>
    </>
  );
}

function Pair({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="truncate">{value}</dd>
    </div>
  );
}
