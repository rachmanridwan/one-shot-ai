import { QueryClient } from "@tanstack/react-query";
import { api } from "./api";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

/** Session is the app's auth gate; one query, cached, invalidated on login. */
export const sessionQuery = {
  queryKey: ["session"] as const,
  queryFn: () => api.session(),
  staleTime: 30_000,
};

export const usersQuery = {
  queryKey: ["users"] as const,
  queryFn: () => api.listUsers(),
};

/** Every style choice this person can use (their own and the shared ones). */
export const stylesQuery = {
  queryKey: ["styles"] as const,
  queryFn: () => api.styles(),
  staleTime: 10_000,
};

/** Every workflow this person can use (their own and the shared ones). */
export const workflowsQuery = {
  queryKey: ["workflows"] as const,
  queryFn: () => api.workflows(),
  staleTime: 10_000,
};

export const projectsQuery = {
  queryKey: ["projects"] as const,
  queryFn: () => api.listProjects(),
};

export const jobsQuery = {
  queryKey: ["jobs"] as const,
  queryFn: () => api.listJobs(20),
};

export const systemInfoQuery = {
  queryKey: ["system-info"] as const,
  queryFn: () => api.systemInfo(),
  staleTime: 10_000,
};
