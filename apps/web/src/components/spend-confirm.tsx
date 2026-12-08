import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type * as React from "react";
import { Button } from "@/components/ui/button";
import { formatUsd } from "@/lib/utils";

/** What the server sends with a "confirm" answer. */
export interface ConfirmDetail {
  quoteUsd: number;
  projectSpentUsd: number;
  projectTotalAfterUsd: number;
  alertUsd: number;
  /** True when this click takes the video past the alert; false when only a balance is short. */
  pastAlert?: boolean;
  /** Provider balances too low for this job, in the server's own words. */
  warnings?: Array<{ message: string }>;
}

export interface ConfirmAnswer {
  ok: boolean;
  dontAskAgain: boolean;
}

type Ask = (detail: ConfirmDetail) => Promise<ConfirmAnswer>;

const SpendConfirmContext = createContext<Ask | null>(null);

/**
 * One dialog for the whole app. A paid click that would take a video past the alert
 * amount asks here, and `useJobRunner` repeats the request with the answer, so no
 * individual panel needs its own confirmation UI.
 */
export function SpendConfirmProvider({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = useState<{
    detail: ConfirmDetail;
    resolve: (answer: ConfirmAnswer) => void;
  } | null>(null);
  const [dontAskAgain, setDontAskAgain] = useState(false);
  const continueRef = useRef<HTMLButtonElement>(null);

  const ask = useCallback<Ask>(
    (detail) =>
      new Promise((resolve) => {
        setDontAskAgain(false);
        setPending({ detail, resolve });
      }),
    [],
  );

  const answer = useCallback(
    (ok: boolean) => {
      pending?.resolve({ ok, dontAskAgain: ok && dontAskAgain });
      setPending(null);
    },
    [pending, dontAskAgain],
  );

  useEffect(() => {
    if (!pending) return;
    continueRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") answer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, answer]);

  // An older server answer has no pastAlert: treat it as the alert question.
  const pastAlert = pending ? pending.detail.pastAlert !== false : false;
  const warnings = pending?.detail.warnings ?? [];

  return (
    <SpendConfirmContext.Provider value={ask}>
      {children}
      {pending ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-foreground/40 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) answer(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="spend-confirm-title"
            className="w-full max-w-md rounded-lg border border-border bg-card p-5 shadow-[0_16px_48px_#0c1b2c33]"
          >
            <h2 id="spend-confirm-title" className="text-base font-semibold">
              This will cost about {formatUsd(pending.detail.quoteUsd)}
            </h2>
            {pastAlert ? (
              <p className="mt-2 text-sm leading-normal text-secondary-foreground">
                This video has used {formatUsd(pending.detail.projectSpentUsd)} so far. This takes it
                to <strong>{formatUsd(pending.detail.projectTotalAfterUsd)}</strong>, past your{" "}
                {formatUsd(pending.detail.alertUsd)} alert. Nothing is wrong; this is only a
                check before spending.
              </p>
            ) : null}
            {warnings.length > 0 ? (
              <div className="mt-3 rounded-md border border-warning/30 bg-warning-soft px-3 py-2.5 text-xs leading-normal text-warning">
                <p className="font-semibold">Your provider account may not cover this</p>
                <ul className="mt-1 grid gap-1">
                  {warnings.map((warning) => (
                    <li key={warning.message}>{warning.message}</li>
                  ))}
                </ul>
                <p className="mt-1.5">
                  If it runs out part way, the job fails and what was already made is kept. You can top up first, or continue.
                </p>
              </div>
            ) : null}
            {pastAlert ? (
              <label className="mt-3 flex items-center gap-2 text-xs text-secondary-foreground">
                <input
                  type="checkbox"
                  checked={dontAskAgain}
                  onChange={(event) => setDontAskAgain(event.target.checked)}
                />
                Do not ask again for this video
              </label>
            ) : null}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => answer(false)}>
                Cancel
              </Button>
              <Button ref={continueRef} onClick={() => answer(true)}>
                Continue
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </SpendConfirmContext.Provider>
  );
}

export function useSpendConfirm(): Ask {
  const ask = useContext(SpendConfirmContext);
  if (!ask) throw new Error("useSpendConfirm must be used inside SpendConfirmProvider");
  return ask;
}
