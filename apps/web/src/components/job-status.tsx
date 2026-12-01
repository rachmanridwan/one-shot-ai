import type { Job } from "@cg/shared";
import { useEffect, useState } from "react";
import { Badge, Progress } from "@/components/ui/feedback";
import { cn, formatBytes, relativeTime } from "@/lib/utils";

/**
 * Subscribes to a job's SSE stream.
 *
 * The server sends a full snapshot on every change (rather than deltas), so the
 * client never has to reconcile partial state — it just replaces what it has.
 */
export function useJobSubscription() {
  const [job, setJob] = useState<Job | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);

  useEffect(() => {
    if (!jobId) return;
    const source = new EventSource(`/api/jobs/${jobId}/events`);

    const handleSnapshot = (event: MessageEvent<string>) => {
      const payload = JSON.parse(event.data) as { job: Job };
      setJob(payload.job);
      if (payload.job.status === "completed" || payload.job.status === "failed") {
        source.close();
      }
    };

    source.addEventListener("snapshot", handleSnapshot as EventListener);
    source.onerror = () => source.close();

    return () => source.close();
  }, [jobId]);

  return {
    job,
    start: (initial: Job) => {
      setJob(initial);
      setJobId(initial.id);
    },
    reset: () => {
      setJob(null);
      setJobId(null);
    },
  };
}

const STATUS_TONE = {
  queued: "muted",
  active: "primary",
  completed: "success",
  failed: "danger",
  cancelled: "muted",
} as const;

export function JobStatus({
  job,
  className,
}: {
  job: Job | null;
  className?: string;
}) {
  if (!job) return null;

  const output = job.output as Record<string, unknown> | null;
  const url = typeof output?.url === "string" ? output.url : null;

  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={STATUS_TONE[job.status]}>{job.status}</Badge>
        <span className="font-mono text-[11px] text-muted-foreground">{job.id}</span>
        <span className="text-xs text-muted-foreground">
          attempt {job.attempt}/{job.maxAttempts} · {relativeTime(job.createdAt)}
        </span>
      </div>

      <Progress value={job.status === "completed" ? 100 : job.progress} />

      {job.error ? (
        <pre className="overflow-x-auto rounded-md border border-destructive/30 bg-destructive/8 p-3 font-mono text-[11px] leading-relaxed text-destructive">
          {job.error}
        </pre>
      ) : null}

      {output && job.status === "completed" ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-md border border-border bg-muted/40 p-3 font-mono text-[11px] sm:grid-cols-3">
          {Object.entries(output)
            .filter(([key]) => key !== "url")
            .map(([key, value]) => (
              <div key={key} className="flex min-w-0 flex-col">
                <dt className="text-muted-foreground">{key}</dt>
                <dd className="truncate text-foreground">
                  {typeof value === "number" && key.toLowerCase().includes("bytes")
                    ? formatBytes(value)
                    : String(value)}
                </dd>
              </div>
            ))}
        </dl>
      ) : null}

      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          title={url}
          className="block truncate font-mono text-[11px] text-primary underline underline-offset-2 hover:text-primary/80"
        >
          {url.length > 64 ? `${url.slice(0, 42)}…${url.slice(-18)}` : url}
        </a>
      ) : null}
    </div>
  );
}
