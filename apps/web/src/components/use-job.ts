import type { Job } from "@cg/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useJobSubscription } from "@/components/job-status";

const TERMINAL = new Set(["completed", "failed", "cancelled"]);

/**
 * The generation lifecycle, once.
 *
 * Every step of the app does the same thing — enqueue, stream, refetch — so it
 * lives here rather than being reimplemented per panel. `run` receives the call
 * that enqueues, which keeps this hook agnostic about *what* is being generated.
 */
export function useJobRunner(projectId: string) {
  const queryClient = useQueryClient();
  const subscription = useJobSubscription();
  const [busy, setBusy] = useState(false);
  // Why starting the job failed (for example "project is not renderable"). Without
  // this, a rejected request left the button silently doing nothing.
  const [error, setError] = useState<string | null>(null);

  const status = subscription.job?.status;

  useEffect(() => {
    if (!status || !TERMINAL.has(status)) return;
    setBusy(false);
    void queryClient.invalidateQueries({ queryKey: ["workspace", projectId] });
    void queryClient.invalidateQueries({ queryKey: ["projects"] });
    void queryClient.invalidateQueries({ queryKey: ["video-props", projectId] });
  }, [status, queryClient, projectId]);

  async function run(start: () => Promise<{ job: Job }>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const { job } = await start();
      subscription.start(job);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not start the job.");
      setBusy(false);
    }
  }

  return {
    run,
    busy,
    error,
    job: subscription.job,
    running: busy && status !== "failed",
  };
}

export { TERMINAL };
