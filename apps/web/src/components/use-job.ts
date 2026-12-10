import type { Job } from "@cg/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useJobSubscription } from "@/components/job-status";
import { useSpendConfirm, type ConfirmDetail } from "@/components/spend-confirm";
import { ApiError, type ConfirmOptions } from "@/lib/api";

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
  const askToSpend = useSpendConfirm();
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
    void queryClient.invalidateQueries({ queryKey: ["renders", projectId] });
    // What the next click costs depends on what now exists.
    void queryClient.invalidateQueries({ queryKey: ["quote", projectId] });
    void queryClient.invalidateQueries({ queryKey: ["cost-estimate", projectId] });
    void queryClient.invalidateQueries({ queryKey: ["spend"] });
  }, [status, queryClient, projectId]);

  /**
   * `start` receives the confirmation to send, if any. A first attempt that the server
   * answers with "confirm" (this click would take the video past the alert amount) asks
   * the person once, then repeats with their answer. Cancelling quietly does nothing.
   */
  async function run(
    start: (confirm?: ConfirmOptions) => Promise<{ job: Job }>,
  ): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      let started: { job: Job };
      try {
        started = await start();
      } catch (caught) {
        if (!(caught instanceof ApiError) || caught.code !== "confirm") throw caught;
        const answer = await askToSpend(caught.detail as ConfirmDetail);
        if (!answer.ok) {
          setBusy(false);
          return;
        }
        started = await start({ confirm: true, dontAskAgain: answer.dontAskAgain });
      }
      subscription.start(started.job);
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
