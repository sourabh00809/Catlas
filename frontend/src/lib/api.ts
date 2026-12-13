import type {
  AIExplanationResponse,
  AIContextPreview,
  AISettings,
  AISettingsUpdate,
  AnalysisEvent,
  EdgeDetail,
  FileContent,
  FsListing,
  GraphChildrenResponse,
  GraphResponse,
  GraphView,
  Health,
  Job,
  NodeDetail,
  Project,
  SearchResult,
  Suggestion,
  TreeNode,
  Workflow,
  WorkflowSummary,
} from "./types";

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch (error) {
    throw new ApiError(0, error instanceof Error ? error.message : "Could not reach Code Atlas");
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    let detail = `Request failed with status ${response.status}`;
    const maybe = payload as { detail?: unknown } | null;
    if (maybe && typeof maybe.detail === "string") {
      detail = maybe.detail;
    } else if (Array.isArray((maybe as { detail?: unknown })?.detail)) {
      detail = ((maybe as { detail: Array<{ msg?: string }> }).detail ?? [])
        .map((item) => item.msg ?? "")
        .filter(Boolean)
        .join(", ");
    } else if (typeof payload === "string" && payload.trim()) {
      detail = payload;
    }
    throw new ApiError(response.status, detail);
  }

  return payload as T;
}

export interface ProjectCreateResult {
  project: Project;
  job: { job_id: string; status: string } | null;
  analyzed: boolean;
}

export interface AnalyzeResult {
  accepted: boolean;
  reason: string | null;
  job: Job | null;
}

export function getHealth(): Promise<Health> {
  return request<Health>("/api/health");
}

export function listProjects(): Promise<Project[]> {
  return request<Project[]>("/api/projects");
}

export function getProject(projectId: string): Promise<Project> {
  return request<Project>(`/api/projects/${encodeURIComponent(projectId)}`);
}

export function createProject(payload: { path: string; name?: string; watch?: boolean }): Promise<ProjectCreateResult> {
  return request<ProjectCreateResult>("/api/projects", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteProject(projectId: string): Promise<void> {
  return request<void>(`/api/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" });
}

export function analyzeProject(projectId: string, full = false): Promise<AnalyzeResult> {
  return request<AnalyzeResult>(
    `/api/projects/${encodeURIComponent(projectId)}/analyze?full=${full ? "true" : "false"}`,
    { method: "POST" },
  );
}

export function getJob(projectId: string): Promise<Job & { running?: boolean }> {
  return request<Job & { running?: boolean }>(`/api/projects/${encodeURIComponent(projectId)}/job`);
}

export function setWatch(
  projectId: string,
  enabled: boolean,
): Promise<{ enabled: boolean; project_id: string }> {
  return request<{ enabled: boolean; project_id: string }>(
    `/api/projects/${encodeURIComponent(projectId)}/watch`,
    { method: "POST", body: JSON.stringify({ enabled }) },
  );
}

export interface GraphParams {
  view: GraphView;
  focus?: string | null;
  depth?: number;
  nodeLimit?: number;
  edgeLimit?: number;
}

export function getGraph(projectId: string, params: GraphParams): Promise<GraphResponse> {
  const query = new URLSearchParams({ view: params.view });
  if (params.focus) query.set("focus", params.focus);
  if (params.depth) query.set("depth", String(params.depth));
  if (params.nodeLimit) query.set("node_limit", String(params.nodeLimit));
  if (params.edgeLimit) query.set("edge_limit", String(params.edgeLimit));
  return request<GraphResponse>(`/api/projects/${encodeURIComponent(projectId)}/graph?${query.toString()}`);
}

export function getNodeChildren(
  projectId: string,
  parentId: string,
  limit = 400,
): Promise<GraphChildrenResponse> {
  const params = new URLSearchParams({
    parent_id: parentId,
    limit: String(limit),
  });
  return request<GraphChildrenResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/graph/children?${params.toString()}`,
  );
}

export function getNodeDetail(projectId: string, nodeId: string): Promise<NodeDetail> {
  return request<NodeDetail>(
    `/api/projects/${encodeURIComponent(projectId)}/nodes/${encodeURIComponent(nodeId)}`,
  );
}

export function getEdgeDetail(projectId: string, edgeId: string): Promise<EdgeDetail> {
  return request<EdgeDetail>(
    `/api/projects/${encodeURIComponent(projectId)}/edges/${encodeURIComponent(edgeId)}`,
  );
}

export function searchNodes(
  projectId: string,
  query: string,
  options: { limit?: number; type?: string } = {},
): Promise<SearchResult[]> {
  const params = new URLSearchParams({ q: query, limit: String(options.limit ?? 30) });
  if (options.type) params.set("type", options.type);
  return request<SearchResult[]>(
    `/api/projects/${encodeURIComponent(projectId)}/search?${params.toString()}`,
  );
}

export function getSuggestions(projectId: string): Promise<Suggestion[]> {
  return request<Suggestion[]>(`/api/projects/${encodeURIComponent(projectId)}/suggestions`);
}

export function listWorkflows(projectId: string): Promise<WorkflowSummary[]> {
  return request<WorkflowSummary[]>(`/api/projects/${encodeURIComponent(projectId)}/workflows`);
}

export function getWorkflow(projectId: string, workflowId: string): Promise<Workflow> {
  return request<Workflow>(
    `/api/projects/${encodeURIComponent(projectId)}/workflows/${encodeURIComponent(workflowId)}`,
  );
}

export function getTree(projectId: string, path = ""): Promise<TreeNode[]> {
  const params = new URLSearchParams();
  if (path) params.set("path", path);
  return request<TreeNode[]>(
    `/api/projects/${encodeURIComponent(projectId)}/tree?${params.toString()}`,
  );
}

export function getFile(
  projectId: string,
  path: string,
  range: { start?: number; end?: number } = {},
): Promise<FileContent> {
  const params = new URLSearchParams({ path });
  if (range.start) params.set("start_line", String(range.start));
  if (range.end) params.set("end_line", String(range.end));
  return request<FileContent>(
    `/api/projects/${encodeURIComponent(projectId)}/file?${params.toString()}`,
  );
}

export function browseFs(path = "", showHidden = false): Promise<FsListing> {
  const params = new URLSearchParams();
  if (path) params.set("path", path);
  if (showHidden) params.set("show_hidden", "true");
  return request<FsListing>(`/api/fs?${params.toString()}`);
}

export function getAiSettings(): Promise<AISettings> {
  return request<AISettings>("/api/ai/settings");
}

export function updateAiSettings(payload: AISettingsUpdate): Promise<AISettings> {
  return request<AISettings>("/api/ai/settings", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function testAiProvider(): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>("/api/ai/test", { method: "POST" });
}

export function previewAiContext(
  projectId: string,
  subjectType: string,
  subjectId: string,
): Promise<AIContextPreview> {
  const params = new URLSearchParams({ subject_type: subjectType, subject_id: subjectId });
  return request<AIContextPreview>(
    `/api/projects/${encodeURIComponent(projectId)}/ai/preview?${params.toString()}`,
  );
}

export function explainSubject(
  projectId: string,
  payload: { subject_type: string; subject_id: string; force?: boolean },
): Promise<AIExplanationResponse> {
  return request<AIExplanationResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/ai/explain`,
    { method: "POST", body: JSON.stringify(payload) },
  );
}

export function eventsUrl(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/events`;
}

export function parseEvent(raw: string): AnalysisEvent | null {
  try {
    return JSON.parse(raw) as AnalysisEvent;
  } catch {
    return null;
  }
}
