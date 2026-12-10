import type {
  AcceptInviteInput,
  BudgetSettings,
  CostAccuracyResponse,
  CostEstimate,
  BudgetSettingsResponse,
  CreateInviteResponse,
  CreateProjectInput,
  CreateStyleInput,
  CreateWorkflowInput,
  ClipSettings,
  ClipSettingsResponse,
  EditAnswer,
  EditDoc,
  ReferenceRole,
  RenderEntry,
  RenderOptions,
  ProjectCostHistory,
  ImageSettings,
  ImageSettingsResponse,
  InviteInfo,
  Job,
  JobType,
  ListJobsResponse,
  ListProjectsResponse,
  ListStylesResponse,
  ListUsersResponse,
  LlmSettings,
  LlmSettingsResponse,
  LlmTask,
  ModelOption,
  Project,
  ProjectResponse,
  ProjectStylesInput,
  Scene,
  Session,
  SpendResponse,
  StyleKind,
  StyleOption,
  UpdatePackagingInput,
  UpdateProjectInput,
  UpdateSceneInput,
  UpdateStyleInput,
  UpdateWorkflowInput,
  ListWorkflowsResponse,
  ParsedWorkflow,
  Workflow,
  UpdateUserInput,
  UserRole,
  VideoProps,
  VoiceListResponse,
  VoiceModelOption,
  VoiceSettings,
  VoiceSettingsResponse,
  Workspace,
} from "@cg/shared";

/** Thin typed client. Every response is asserted against the shared contract. */

/** Answers to the "this will cost" question, sent back with the repeated request. */
export interface ConfirmOptions {
  confirm?: boolean;
  /** Also stop asking for this video. */
  dontAskAgain?: boolean;
}

const confirmQuery = (confirm?: ConfirmOptions) =>
  confirm?.confirm ? `?confirm=1${confirm.dontAskAgain ? "&dontAskAgain=1" : ""}` : "";

export type QuoteAction =
  | "voice"
  | "visuals"
  | "music"
  | "motion"
  | "clips"
  | "reference"
  | "clip_plan"
  | "angles"
  | "hooks"
  | "script"
  | "review"
  | "packaging";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly detail?: unknown,
    /** The server's short error code, such as "confirm" or "email_taken". */
    readonly code?: string,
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
      ...(init?.body && !(init.body instanceof FormData) ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { error?: string; message?: string; detail?: unknown }
      | null;

    // A session that ended (or a disabled account) sends everyone back to the
    // sign-in page, except on the auth calls themselves, which handle their own 401.
    const onAuthPage = window.location.pathname.startsWith("/login") ||
      window.location.pathname.startsWith("/invite");
    if (response.status === 401 && !path.startsWith("/api/auth/") && !onAuthPage) {
      window.location.assign("/login");
    }

    throw new ApiError(
      response.status,
      body?.message ?? body?.error ?? `request failed (${response.status})`,
      body?.detail,
      body?.error,
    );
  }

  return (await response.json()) as T;
}

export const api = {
  session: () => request<Session>("/api/auth/session"),

  login: (email: string, password: string) =>
    request<Session>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  inviteInfo: (token: string) =>
    request<InviteInfo>(`/api/auth/invite/${encodeURIComponent(token)}`),

  acceptInvite: (token: string, input: AcceptInviteInput) =>
    request<Session>(`/api/auth/invite/${encodeURIComponent(token)}/accept`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  listUsers: () => request<ListUsersResponse>("/api/users"),
  createInvite: (role: UserRole) =>
    request<CreateInviteResponse>("/api/users/invites", {
      method: "POST",
      body: JSON.stringify({ role }),
    }),
  revokeInvite: (id: string) =>
    request<{ ok: boolean }>(`/api/users/invites/${id}`, { method: "DELETE" }),
  updateUser: (id: string, patch: UpdateUserInput) =>
    request<{ ok: boolean }>(`/api/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  listProjects: () => request<ListProjectsResponse>("/api/projects"),

  createProject: (input: CreateProjectInput) =>
    request<ProjectResponse>("/api/projects", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  getProject: (id: string) => request<ProjectResponse>(`/api/projects/${id}`),

  updateProject: (id: string, patch: UpdateProjectInput) =>
    request<ProjectResponse>(`/api/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  /** Everything step 2–6 needs, in one call. */
  workspace: (id: string) => request<Workspace>(`/api/projects/${id}/workspace`),

  /** Enqueues a step generation and returns the job to stream. */
  generate: (id: string, task: LlmTask, confirm?: ConfirmOptions) =>
    request<{ job: Job }>(`/api/projects/${id}/${task === "clip_plan" ? "clip-plan" : task}/generate${confirmQuery(confirm)}`, {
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

  generateVoice: (id: string, body: { sceneIds?: string[] } = {}, confirm?: ConfirmOptions) =>
    request<{ job: Job }>(`/api/projects/${id}/voice/generate${confirmQuery(confirm)}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  generateVisuals: (
    id: string,
    body: { sceneIds?: string[]; variants?: number } = {},
    confirm?: ConfirmOptions,
  ) =>
    request<{ job: Job }>(`/api/projects/${id}/visuals/generate${confirmQuery(confirm)}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  /** Optional: animates each scene's chosen still. Requires VIDEO_MOTION=higgsfield. */
  generateMotion: (
    id: string,
    body: { sceneIds?: string[]; seconds?: number } = {},
    confirm?: ConfirmOptions,
  ) =>
    request<{ job: Job }>(`/api/projects/${id}/motion/generate${confirmQuery(confirm)}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  generateMusic: (id: string, body: { mood?: string } = {}, confirm?: ConfirmOptions) =>
    request<{ job: Job }>(`/api/projects/${id}/music/generate${confirmQuery(confirm)}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  selectAsset: (projectId: string, assetId: string) =>
    request<Workspace>(`/api/projects/${projectId}/assets/${assetId}/select`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  /** The timeline edit of the active script version, with the video as built and the edit's revision. */
  edit: (projectId: string) => request<EditAnswer>(`/api/projects/${projectId}/edit`),
  /** Saves the whole edit; answers 409 when it was saved from somewhere else since `revision`. */
  saveEdit: (projectId: string, revision: number, edit: EditDoc) =>
    request<{ revision: number; edit: EditDoc }>(`/api/projects/${projectId}/edit`, {
      method: "PUT",
      body: JSON.stringify({ revision, edit }),
    }),

  /** Script versions: switch to one, rename the active one, or copy it. Each answers with the workspace. */
  activateVersion: (projectId: string, versionId: string) =>
    request<Workspace>(`/api/projects/${projectId}/versions/${versionId}/activate`, { method: "POST", body: JSON.stringify({}) }),
  renameVersion: (projectId: string, versionId: string, label: string) =>
    request<Workspace>(`/api/projects/${projectId}/versions/${versionId}`, { method: "PATCH", body: JSON.stringify({ label }) }),
  duplicateVersion: (projectId: string, versionId: string) =>
    request<Workspace>(`/api/projects/${projectId}/versions/${versionId}/duplicate`, { method: "POST", body: JSON.stringify({}) }),

  /** Changes a project's style choices (and the values for its content type's details). */
  setProjectStyles: (projectId: string, input: ProjectStylesInput) =>
    request<Workspace>(`/api/projects/${projectId}/styles`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  // --- Style choices ------------------------------------------------------

  styles: (kind?: StyleKind) =>
    request<ListStylesResponse>(`/api/styles${kind ? `?kind=${kind}` : ""}`),
  createStyle: (input: CreateStyleInput) =>
    request<{ option: StyleOption }>("/api/styles", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateStyle: (id: string, patch: UpdateStyleInput) =>
    request<{ option: StyleOption }>(`/api/styles/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  duplicateStyle: (id: string) =>
    request<{ option: StyleOption }>(`/api/styles/${id}/duplicate`, { method: "POST" }),
  /** What sample pictures for visual styles would cost: the ones with none, or exactly the ids given. */
  stylePreviewQuote: (ids?: string[]) =>
    request<{ count: number; quoteUsd: number }>(`/api/styles/previews/quote${ids && ids.length > 0 ? `?ids=${ids.join(",")}` : ""}`),
  generateStylePreviews: (styleIds?: string[], confirm?: ConfirmOptions) =>
    request<{ job: Job }>(`/api/styles/previews/generate${confirmQuery(confirm)}`, {
      method: "POST",
      body: JSON.stringify(styleIds ? { styleIds } : {}),
    }),
  archiveStyle: (id: string) => request<{ ok: boolean }>(`/api/styles/${id}`, { method: "DELETE" }),

  // --- Workflows (written methods people upload) ---------------------------

  workflows: () => request<ListWorkflowsResponse>("/api/workflows"),
  parseWorkflow: (text: string, filename?: string) =>
    request<ParsedWorkflow>("/api/workflows/parse", {
      method: "POST",
      body: JSON.stringify({ text, filename }),
    }),
  createWorkflow: (input: CreateWorkflowInput) =>
    request<{ workflow: Workflow }>("/api/workflows", { method: "POST", body: JSON.stringify(input) }),
  updateWorkflow: (id: string, patch: UpdateWorkflowInput) =>
    request<{ workflow: Workflow }>(`/api/workflows/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  duplicateWorkflow: (id: string) =>
    request<{ workflow: Workflow }>(`/api/workflows/${id}/duplicate`, { method: "POST" }),
  archiveWorkflow: (id: string) => request<{ ok: boolean }>(`/api/workflows/${id}`, { method: "DELETE" }),
  setProjectWorkflow: (projectId: string, workflowId: string | null) =>
    request<Workspace>(`/api/projects/${projectId}/workflow`, {
      method: "PATCH",
      body: JSON.stringify({ workflowId }),
    }),

  setMusicVolume: (projectId: string, volume: number) =>
    request<Workspace>(`/api/projects/${projectId}/music`, {
      method: "PATCH",
      body: JSON.stringify({ volume }),
    }),

  // --- Generated clips ------------------------------------------------------

  generateClips: (id: string, input: { sceneIds?: string[] }, confirm?: ConfirmOptions) =>
    request<{ job: Job }>(`/api/projects/${id}/clips/generate${confirmQuery(confirm)}`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  generateReference: (id: string, input: { role: ReferenceRole; prompt: string }, confirm?: ConfirmOptions) =>
    request<{ job: Job }>(`/api/projects/${id}/references/generate${confirmQuery(confirm)}`, {
      method: "POST",
      body: JSON.stringify({ reference: input }),
    }),
  uploadReference: (id: string, file: File, role: ReferenceRole) => {
    const form = new FormData();
    form.append("file", file);
    form.append("role", role);
    return request<Workspace>(`/api/projects/${id}/references/upload`, { method: "POST", body: form });
  },
  deleteReference: (id: string, assetId: string) =>
    request<Workspace>(`/api/projects/${id}/references/${assetId}`, { method: "DELETE" }),
  clipSettings: () => request<ClipSettingsResponse>("/api/settings/clips"),
  saveClipSettings: (settings: ClipSettings) =>
    request<{ ok: boolean }>("/api/settings/clips", { method: "PUT", body: JSON.stringify(settings) }),

  videoProps: (id: string) =>
    request<{ videoProps: VideoProps }>(`/api/projects/${id}/video-props`),

  renderProject: (id: string, options: RenderOptions = { quality: "standard", music: true }) =>
    request<{ job: Job }>(`/api/projects/${id}/render`, {
      method: "POST",
      body: JSON.stringify(options),
    }),

  renders: (id: string) => request<{ renders: RenderEntry[] }>(`/api/projects/${id}/renders`),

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

  // --- Settings -----------------------------------------------------------

  llmSettings: () => request<LlmSettingsResponse>("/api/settings/llm"),
  saveLlmSettings: (settings: LlmSettings) =>
    request<{ ok: boolean }>("/api/settings/llm", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  llmModels: () => request<{ models: ModelOption[] }>("/api/settings/llm/models"),

  imageSettings: () => request<ImageSettingsResponse>("/api/settings/images"),
  saveImageSettings: (settings: ImageSettings) =>
    request<{ ok: boolean }>("/api/settings/images", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),

  costEstimate: (projectId: string) =>
    request<CostEstimate>(`/api/projects/${projectId}/cost-estimate`),
  /** What one click would cost, for the price on a button. */
  quote: (projectId: string, action: QuoteAction, variants?: number, sceneId?: string) =>
    request<{ quoteUsd: number; monthRemainingUsd: number }>(
      `/api/projects/${projectId}/quote?action=${action}${variants ? `&variants=${variants}` : ""}${sceneId ? `&sceneId=${sceneId}` : ""}`,
    ),
  spend: () => request<SpendResponse>("/api/spend"),
  /** What a video has actually cost so far, one line per job. */
  costHistory: (projectId: string) =>
    request<ProjectCostHistory>(`/api/projects/${projectId}/cost-history`),
  costAccuracy: () => request<CostAccuracyResponse>("/api/settings/cost-accuracy"),

  budgetSettings: () => request<BudgetSettingsResponse>("/api/settings/budget"),
  saveBudgetSettings: (settings: BudgetSettings) =>
    request<{ ok: boolean }>("/api/settings/budget", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),

  voiceSettings: () => request<VoiceSettingsResponse>("/api/settings/voice"),
  saveVoiceSettings: (settings: VoiceSettings) =>
    request<{ ok: boolean }>("/api/settings/voice", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  voiceModels: () => request<{ models: VoiceModelOption[] }>("/api/settings/voice/models"),
  voices: (query: { scope: "account" | "library"; q?: string; page?: number }) => {
    const params = new URLSearchParams({ scope: query.scope });
    if (query.q?.trim()) params.set("q", query.q.trim());
    if (query.page) params.set("page", String(query.page));
    return request<VoiceListResponse>(`/api/settings/voices?${params}`);
  },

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
