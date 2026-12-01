import type {
  CreateProjectInput,
  Job,
  JobType,
  ListJobsResponse,
  ListProjectsResponse,
  LlmTask,
  Project,
  ProjectResponse,
  Scene,
  Session,
  UpdatePackagingInput,
  UpdateSceneInput,
  VideoProps,
  Workspace,
} from "@cg/shared";

/** Thin typed client. Every response is asserted against the shared contract. */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { error?: string; detail?: unknown }
      | null;
    throw new ApiError(
      response.status,
      body?.error ?? `request failed (${response.status})`,
      body?.detail,
    );
  }

  return (await response.json()) as T;
}

export const api = {
  session: () => request<Session>("/api/auth/session"),

  login: (password: string) =>
    request<Session>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),

  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  listProjects: () => request<ListProjectsResponse>("/api/projects"),

  createProject: (input: CreateProjectInput) =>
    request<ProjectResponse>("/api/projects", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  getProject: (id: string) => request<ProjectResponse>(`/api/projects/${id}`),

  /** Everything step 2–6 needs, in one call. */
  workspace: (id: string) => request<Workspace>(`/api/projects/${id}/workspace`),

  /** Enqueues a step generation and returns the job to stream. */
  generate: (id: string, task: LlmTask) =>
    request<{ job: Job }>(`/api/projects/${id}/${task}/generate`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  selectAngle: (projectId: string, angleId: string) =>
    request<Workspace>(`/api/projects/${projectId}/angles/${angleId}/select`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  selectHook: (projectId: string, hookId: string) =>
    request<Workspace>(`/api/projects/${projectId}/hooks/${hookId}/select`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  updateScene: (projectId: string, sceneId: string, patch: UpdateSceneInput) =>
    request<{ scene: Scene; workspace: Workspace }>(
      `/api/projects/${projectId}/scenes/${sceneId}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    ),

  updatePackaging: (projectId: string, patch: UpdatePackagingInput) =>
    request<{ workspace: Workspace }>(`/api/projects/${projectId}/packaging`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  // --- Media (steps 7–11) -------------------------------------------------

  generateVoice: (id: string, body: { sceneIds?: string[] } = {}) =>
    request<{ job: Job }>(`/api/projects/${id}/voice/generate`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  generateVisuals: (id: string, body: { sceneIds?: string[]; variants?: number } = {}) =>
    request<{ job: Job }>(`/api/projects/${id}/visuals/generate`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  /** Optional: animates each scene's chosen still. Requires VIDEO_MOTION=higgsfield. */
  generateMotion: (id: string, body: { sceneIds?: string[]; seconds?: number } = {}) =>
    request<{ job: Job }>(`/api/projects/${id}/motion/generate`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  generateMusic: (id: string, body: { mood?: string } = {}) =>
    request<{ job: Job }>(`/api/projects/${id}/music/generate`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  selectAsset: (projectId: string, assetId: string) =>
    request<Workspace>(`/api/projects/${projectId}/assets/${assetId}/select`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  applyPreset: (projectId: string, presetId: string) =>
    request<Workspace>(`/api/projects/${projectId}/preset`, {
      method: "POST",
      body: JSON.stringify({ presetId }),
    }),

  setMusicVolume: (projectId: string, volume: number) =>
    request<Workspace>(`/api/projects/${projectId}/music`, {
      method: "PATCH",
      body: JSON.stringify({ volume }),
    }),

  videoProps: (id: string) =>
    request<{ videoProps: VideoProps }>(`/api/projects/${id}/video-props`),

  renderProject: (id: string) =>
    request<{ job: Job }>(`/api/projects/${id}/render`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${id}`, { method: "DELETE" }),

  listJobs: (limit = 25) => request<ListJobsResponse>(`/api/jobs?limit=${limit}`),

  getJob: (id: string) => request<{ job: Job }>(`/api/jobs/${id}`),

  createJob: (input: { type: JobType; projectId?: string; input?: unknown }) =>
    request<{ job: Job }>("/api/jobs", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  smoke: (note: string) =>
    request<{ job: Job }>("/api/system/smoke", {
      method: "POST",
      body: JSON.stringify({ note }),
    }),

  systemInfo: () =>
    request<{
      node: string;
      platform: string;
      pid: number;
      uptimeSeconds: number;
      storageDriver: string;
      nodeEnv: string;
      chromiumMode: string;
      webDistPresent: boolean;
      queues: { name: string; concurrency: number; hasWorker: boolean }[];
    }>("/api/system/info"),
};

export type { Project };
