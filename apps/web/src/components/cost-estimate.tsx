import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { api } from "@/lib/api";
import { formatUsd } from "@/lib/utils";

/**
 * The review step's cost line: what this video should cost, and what it could
 * cost if everything is regenerated once, against the per-video budget.
 */
export function CostEstimateBlock({ projectId }: { projectId: string }) {
  const { data } = useQuery({
    queryKey: ["cost-estimate", projectId],
    queryFn: () => api.costEstimate(projectId),
    // Prices, the budget and the media all change what this says.
    staleTime: 0,
  });

  if (!data) return null;

  const parts: Array<[string, number]> = [
    ["already spent", data.spentUsd],
    ["voice still to buy", data.voiceUsd],
    ["pictures still to buy", data.imagesUsd],
    ["music", data.musicUsd],
  ];

  return (
    <div className="grid gap-2 rounded-md border border-border/60 bg-muted px-3 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-xs text-secondary-foreground">
          Estimated production cost:{" "}
          <strong className="font-mono font-semibold text-foreground">
            {formatUsd(data.expectedUsd)}
          </strong>
        </span>
        <span className="text-[11px] text-muted-foreground">
          worst case{" "}
          <span className="font-mono text-foreground">{formatUsd(data.worstCaseUsd)}</span>{" "}
          · budget <span className="font-mono text-foreground">{formatUsd(data.budgetUsd)}</span>
        </span>
      </div>

      <p className="text-[11px] leading-normal text-muted-foreground">
        {parts
          .filter(([, value]) => value > 0)
          .map(([label, value]) => `${formatUsd(value)} ${label}`)
          .join(" · ") || "Nothing left to buy."}
        . Worst case buys every voice line and every picture once more.
      </p>

      {!data.expectedWithinBudget ? (
        <p className="flex items-start gap-1.5 text-[11px] text-destructive">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          The expected cost is over the per-video budget. Voice or pictures will be refused
          partway. Raise the budget in Settings first.
        </p>
      ) : !data.worstCaseWithinBudget ? (
        <p className="flex items-start gap-1.5 text-[11px] text-warning">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          This fits the budget, but regenerating everything once would not. A purchase that
          would cross the budget is refused; raise it in Settings if you expect to redo work.
        </p>
      ) : null}
    </div>
  );
}
