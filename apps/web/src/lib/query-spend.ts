import { api } from "./api";

export const spendQuery = {
  queryKey: ["spend"] as const,
  queryFn: () => api.spend(),
  // The server caches the provider calls for a minute; there is no point asking faster.
  staleTime: 20_000,
};
