import { correctedPrice, type CostAccuracyRow, type ImageSettings, type LlmSettings, type VoiceSettings } from "@cg/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/field";
import { api, ApiError } from "@/lib/api";
import { formatUsd } from "@/lib/utils";

/** Which Settings price to scale, by what was bought. */
const PRICE_HINT: Record<string, string> = {
  llm: "the input and output prices on the AI writing card",
  tts: "“Value of 1,000 credits” on the Voice card",
  image: "the matching draft or final price per megapixel on the Pictures card",
};

/**
 * Estimate vs recorded cost, and a price check against the vendor's own number.
 *
 * "Recorded" is units x the price entered in Settings, not an invoice, so a wrong
 * price is invisible until it is compared with what the vendor says it charged.
 */
export function CostAccuracyCard() {
  const { data, isPending } = useQuery({
    queryKey: ["cost-accuracy"],
    queryFn: () => api.costAccuracy(),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Cost accuracy</CardTitle>
        <CardDescription>
          Compare what the app recorded with what each provider says it charged. Open the
          provider's usage page, read the total for the same model, and type it in. If it
          is not about the same, the price you entered is off by that factor.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {isPending ? (
          <p className="text-muted-foreground">Loading…</p>
        ) : !data || data.rows.length === 0 ? (
          <p className="text-muted-foreground">
            Nothing paid yet. This fills in after the first real voice, picture or writing
            call.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="text-muted-foreground">
                  <th className="pb-2 pr-3 font-medium">What was bought</th>
                  <th className="pb-2 pr-3 text-right font-medium">Calls</th>
                  <th className="pb-2 pr-3 text-right font-medium">Estimated</th>
                  <th className="pb-2 pr-3 text-right font-medium">Recorded</th>
                  <th className="pb-2 font-medium">Provider shows (USD)</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <AccuracyRow key={`${row.capability}:${row.provider}:${row.model}`} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[11px] leading-normal text-muted-foreground">
          Writing is estimated at the longest possible reply, so its estimate is expected to
          be well above what is recorded. Voice and pictures are estimated with the same
          arithmetic that records them, so those should match.
        </p>
      </CardContent>
    </Card>
  );
}

function AccuracyRow({ row }: { row: CostAccuracyRow }) {
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState("");
  const [applied, setApplied] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const real = Number(typed);
  const hasReal = typed.trim() !== "" && Number.isFinite(real) && real >= 0;
  const factor = hasReal && row.recordedUsd > 0 ? real / row.recordedUsd : null;
  const off = factor !== null && Math.abs(factor - 1) > 0.05;

  // Reads the current prices, scales the one that produced this row, and saves it through
  // the same Settings endpoints as the Settings cards. Only costs recorded from now on
  // use the new price; the existing ledger is not rewritten.
  const apply = useMutation({
    mutationFn: async () => {
      if (factor === null) return null;
      const [llm, voice, images] = await Promise.all([api.llmSettings(), api.voiceSettings(), api.imageSettings()]);
      const fix = correctedPrice(row, factor, { llm: llm.settings, voice: voice.settings, images: images.settings });
      if (!fix.ok) throw new Error(fix.reason);
      if (fix.section === "llm") await api.saveLlmSettings(fix.settings as LlmSettings);
      else if (fix.section === "voice") await api.saveVoiceSettings(fix.settings as VoiceSettings);
      else await api.saveImageSettings(fix.settings as ImageSettings);
      return fix.summary;
    },
    onMutate: () => {
      setProblem(null);
      setApplied(null);
    },
    onSuccess: async (summary) => {
      setApplied(summary);
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      await queryClient.invalidateQueries({ queryKey: ["cost-accuracy"] });
    },
    onError: (cause) => setProblem(cause instanceof ApiError || cause instanceof Error ? cause.message : "Could not apply."),
  });

  return (
    <tr className="border-t border-border/60 align-top">
      <td className="py-2 pr-3">
        <div className="font-medium">{row.provider}</div>
        <div className="font-mono text-[11px] text-muted-foreground">{row.model}</div>
      </td>
      <td className="py-2 pr-3 text-right font-mono">{row.calls}</td>
      <td className="py-2 pr-3 text-right font-mono">{formatUsd(row.estimatedUsd)}</td>
      <td className="py-2 pr-3 text-right font-mono">{formatUsd(row.recordedUsd)}</td>
      <td className="py-2">
        <Input
          type="number"
          step="0.0001"
          min="0"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          placeholder="from the usage page"
          className="h-7 max-w-44"
          aria-label={`What ${row.provider} shows for ${row.model}`}
        />
        {factor !== null ? (
          <p className={off ? "mt-1 text-warning" : "mt-1 text-success"}>
            {off
              ? `Off by ×${factor.toFixed(2)}. Multiply ${PRICE_HINT[row.capability] ?? "the matching price"} by ${factor.toFixed(2)}.`
              : "Matches (within 5%)."}
          </p>
        ) : hasReal ? (
          <p className="mt-1 text-muted-foreground">Nothing recorded to compare with.</p>
        ) : null}
        {off && !applied ? (
          <Button
            size="sm"
            variant="outline"
            className="mt-1.5"
            disabled={apply.isPending}
            onClick={() => apply.mutate()}
          >
            Apply ×{factor?.toFixed(2)} to the price
          </Button>
        ) : null}
        {applied ? (
          <p className="mt-1 text-success">
            Saved. {applied} Costs recorded from now on use it; what is already recorded stays as it was.
          </p>
        ) : null}
        {problem ? <p className="mt-1 text-destructive">{problem}</p> : null}
      </td>
    </tr>
  );
}
