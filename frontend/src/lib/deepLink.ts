/**
 * Catlas deep links (desktop app protocol registration).
 *
 *   catlas://open?v=1&project=<abs>&projectId=<id>&view=architecture&node=<id>&file=<rel>&line=42
 *   catlas://analyze?v=1&project=<abs>
 *
 * Links are navigation hints only: receivers must validate everything,
 * never auto-analyze, and never trust a link to widen scope beyond a
 * user-confirmed project root. Note a link can reveal local paths — the
 * copy-link UI says so.
 */

export const GRAPH_VIEWS = [
  "architecture",
  "files",
  "callgraph",
  "dataflow",
  "dependencies",
  "execution",
] as const;
export type GraphViewName = (typeof GRAPH_VIEWS)[number];

export interface CatlasLink {
  action: "open" | "analyze";
  version: number;
  project?: string;
  projectId?: string;
  view?: GraphViewName;
  nodeId?: string;
  file?: string;
  line?: number;
}

export interface BuildLinkParams {
  action?: "open" | "analyze";
  project?: string;
  projectId?: string;
  view?: string;
  nodeId?: string;
  file?: string;
  line?: number;
}

const NODE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function buildCatlasLink(params: BuildLinkParams): string {
  const query = new URLSearchParams();
  query.set("v", "1");
  if (params.project) query.set("project", params.project);
  if (params.projectId) query.set("projectId", params.projectId);
  if (params.view && (GRAPH_VIEWS as readonly string[]).includes(params.view)) {
    query.set("view", params.view);
  }
  if (params.nodeId) query.set("node", params.nodeId);
  if (params.file) query.set("file", params.file.replace(/\\/g, "/").replace(/^\/+/, ""));
  if (params.line && Number.isFinite(params.line) && params.line >= 1) {
    query.set("line", String(Math.floor(params.line)));
  }
  return `catlas://${params.action ?? "open"}?${query.toString()}`;
}

function safeFile(value: string | null): string | undefined {
  if (!value) return undefined;
  const normalized = value.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0")) return undefined;
  if (/^[a-zA-Z]:\//.test(normalized)) return undefined;
  if (normalized.split("/").some((segment) => segment === "..")) return undefined;
  return normalized;
}

export function parseCatlasLink(raw: string): CatlasLink | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "catlas:") return null;

  const actionSegment = url.host.toLowerCase();
  const action: CatlasLink["action"] = actionSegment === "analyze" ? "analyze" : "open";
  if (actionSegment !== "open" && actionSegment !== "analyze") return null;

  const params = url.searchParams;
  const versionRaw = params.get("v");
  const version = versionRaw === null ? 1 : Number(versionRaw);
  if (version !== 1) return null;

  const project = params.get("project")?.slice(0, 4096) || undefined;
  if (project && project.includes("\0")) return null;
  const projectId = params.get("projectId")?.slice(0, 64) || undefined;
  const viewRaw = params.get("view");
  const view =
    viewRaw && (GRAPH_VIEWS as readonly string[]).includes(viewRaw)
      ? (viewRaw as GraphViewName)
      : undefined;
  const nodeRaw = params.get("node");
  const nodeId = nodeRaw && NODE_ID_PATTERN.test(nodeRaw) ? nodeRaw : undefined;
  const file = safeFile(params.get("file"));
  const lineRaw = params.get("line");
  const lineNumber = lineRaw === null ? NaN : Number(lineRaw);
  const line =
    Number.isInteger(lineNumber) && lineNumber >= 1 && lineNumber <= 1_000_000
      ? lineNumber
      : undefined;

  return { action, version, project, projectId, view, nodeId, file, line };
}
