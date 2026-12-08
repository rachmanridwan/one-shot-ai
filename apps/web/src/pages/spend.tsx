import type { ElevenLabsQuota, FalBalance, Live } from "@cg/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PageHeader } from "@/components/app-shell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/feedback";
import { spendQuery } from "@/lib/query-spend";
import { formatUsd } from "@/lib/utils";

const PROVIDER_LABELS: Record<string, string> = {
  openai: "Writing (OpenAI)",
  elevenlabs: "Voice (ElevenLabs)",
  fal: "Pictures (fal)",
  higgsfield: "Motion (Higgsfield)",
  mock: "Placeholders (free)",
};

const dateOnly = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** This person's month against their limit, where it went, and the owner's provider balances. */
export function SpendPage() {
  const { data, isPending, error } = useQuery(spendQuery);

  if (isPending) return <div className="h-48 animate-pulse rounded-lg border border-border bg-card" />;
  if (error || !data) {
    return <p className="text-sm text-destructive">Could not load spend: {(error as Error | null)?.message}</p>;
  }

  const { month } = data;
  const pct = month.userLimitUsd > 0 ? (month.userSpentUsd / month.userLimitUsd) * 100 : 100;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Spend"
        description="What you have spent this month against your limit, where it went, and what is left."
      />

      <Card>
        <CardHeader>
          <CardTitle>This month</CardTitle>
          <CardDescription>
            Counted from {dateOnly(month.startsAt)}. It resets on {dateOnly(month.resetsAt)} (UTC).
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <span className="font-mono text-2xl font-semibold">{formatUsd(month.userSpentUsd)}</span>{" "}
              <span className="text-muted-foreground">of {formatUsd(month.userLimitUsd)} limit</span>
            </div>
            <span className="text-sm text-secondary-foreground">
              <span className="font-mono font-medium">{formatUsd(month.remainingUsd)}</span> left
            </span>
          </div>
          <Progress value={pct} />
          <p className="text-xs leading-normal text-muted-foreground">
            {data.videosLeft !== null && data.averageVideoCostUsd !== null
              ? `About ${data.videosLeft} more video${data.videosLeft === 1 ? "" : "s"} at your average of ${formatUsd(data.averageVideoCostUsd)} per finished video.`
              : "Once you have a finished video, this shows about how many more fit in what is left."}
            {month.installLimitUsd !== null && month.installSpentUsd !== null
              ? ` The whole install has used ${formatUsd(month.installSpentUsd)} of ${formatUsd(month.installLimitUsd)}.`
              : ""}
          </p>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Where it went</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            {data.byProvider.length === 0 ? (
              <p className="text-muted-foreground">Nothing spent this month.</p>
            ) : (
              data.byProvider.map((row) => (
                <div key={row.provider} className="flex items-center justify-between gap-3 border-b border-border/60 py-1.5 last:border-b-0">
                  <span>{PROVIDER_LABELS[row.provider] ?? row.provider}</span>
                  <span className="font-mono">{formatUsd(row.spentUsd)}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Biggest projects this month</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            {data.topProjects.length === 0 ? (
              <p className="text-muted-foreground">Nothing spent this month.</p>
            ) : (
              data.topProjects.map((row) => (
                <Link
                  key={row.id}
                  to="/projects/$projectId"
                  params={{ projectId: row.id }}
                  className="flex items-center justify-between gap-3 border-b border-border/60 py-1.5 text-foreground last:border-b-0 hover:text-primary"
                >
                  <span className="truncate">{row.topic}</span>
                  <span className="font-mono">{formatUsd(row.spentUsd)}</span>
                </Link>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {data.warnings.length > 0 ? (
        <div className="rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-3 text-sm text-warning">
          <p className="font-semibold">Worth a look before the next video</p>
          <ul className="mt-1 grid gap-1 text-xs">
            {data.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {data.live ? <ProviderBalances live={data.live} /> : null}
    </div>
  );
}

function ProviderBalances({ live }: { live: { elevenlabs: Live<ElevenLabsQuota>; fal: Live<FalBalance> } }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Provider balances</CardTitle>
        <CardDescription>
          What the providers themselves report for this install's accounts, refreshed at most
          once a minute. Only the owner sees this.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <div className="eyebrow">ElevenLabs characters</div>
          {live.elevenlabs.status === "ok" ? (
            <>
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-lg font-semibold">
                  {live.elevenlabs.data.remainingCharacters.toLocaleString()}
                </span>
                <span className="text-xs text-muted-foreground">
                  of {live.elevenlabs.data.limitCharacters.toLocaleString()} left · {live.elevenlabs.data.tier}
                </span>
              </div>
              <Progress
                value={
                  live.elevenlabs.data.limitCharacters > 0
                    ? (live.elevenlabs.data.usedCharacters / live.elevenlabs.data.limitCharacters) * 100
                    : 100
                }
              />
              <p className="text-xs text-muted-foreground">
                {live.elevenlabs.data.resetsAt
                  ? `Resets on ${dateOnly(live.elevenlabs.data.resetsAt)}.`
                  : "This plan has no reset date."}
              </p>
            </>
          ) : live.elevenlabs.status === "not_configured" ? (
            <p className="text-xs text-muted-foreground">No ElevenLabs key is set in .env.</p>
          ) : (
            <p className="text-xs text-destructive">{live.elevenlabs.message}</p>
          )}
        </div>

        <div className="grid gap-1.5">
          <div className="eyebrow">fal credit balance</div>
          {live.fal.status === "ok" ? (
            <>
              <span className="font-mono text-lg font-semibold">
                {formatUsd(live.fal.data.balanceUsd)}{" "}
                <span className="text-xs font-normal text-muted-foreground">{live.fal.data.currency}</span>
              </span>
              <p className="text-xs text-muted-foreground">
                fal is prepaid and stops requests when this runs out, so top up before a big job.
              </p>
            </>
          ) : live.fal.status === "not_configured" ? (
            <p className="text-xs leading-normal text-muted-foreground">
              Not set up. To show your fal balance, create a second key on fal with the BILLING
              preset and put it in .env as <code className="font-mono">FAL_BILLING_KEY</code>. The
              key you generate pictures with cannot read the balance.
            </p>
          ) : (
            <p className="text-xs text-destructive">{live.fal.message}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
