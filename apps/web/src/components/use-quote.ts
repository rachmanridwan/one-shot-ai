import { useQuery } from "@tanstack/react-query";
import { api, type QuoteAction } from "@/lib/api";

/**
 * What one click on a paid button would cost, or undefined while loading. The same
 * number the job is held to when it runs, so the price on the button is the cap.
 */
export function useQuote(projectId: string, action: QuoteAction, variants?: number): number | undefined {
  const { data } = useQuery({
    queryKey: ["quote", projectId, action, variants ?? null],
    queryFn: () => api.quote(projectId, action, variants),
    staleTime: 3_000,
  });
  return data?.quoteUsd;
}
