export type GraphView =
  | "overview"
  | "architecture"
  | "files"
  | "callgraph"
  | "dataflow"
  | "dependencies"
  | "execution"
  | "impact";

export type NodeType =
  | "Project"
  | "Directory"
  | "File"
  | "Module"
  | "Function"
  | "Method"
  | "Class"
  | "Interface"
  | "Variable"
  | "Input"
  | "Output"
  | "API"
  | "Database"
  | "Library"
  | "ExternalService"
  | "Component"
  | "Route"
  | "Event"
  | "Condition"
  | "Loop"
  | "Error"
  | "Test";

export interface GraphNode {
  id: string;
  project_id: string;
  type: NodeType | string;
  name: string;
  qualified_name: string;
  parent_id: string | null;
  file_path: string | null;
  language: string | null;
  start_line: number | null;
  end_line: number | null;
  start_column: number | null;
  end_column: number | null;
  properties: Record<string, unknown>;
  metadata: Record<string, unknown>;
  description: string | null;
  confidence: number;
  origin: string;
  child_count?: number;
}

export interface GraphEdge {
  id: string;
  project_id: string;
  source_id: string;
  target_id: string;
  type: string;
  direction: string;
  label: string | null;
  evidence_ids: string[];
  confidence: number;
  origin: string;
  metadata: Record<string, unknown>;
}

export interface Breadcrumb {
  id: string;
  name: string;
  type: string;
}

export interface ViewMeta {
  total_nodes?: number;
  total_edges?: number;
  shown_nodes?: number;
  shown_edges?: number;
  truncated?: boolean;
  focus?: string | null;
  view_meta?: Record<string, unknown>;
}

export interface GraphResponse {
  project_id: string;
  view: string;
  focus_id: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  breadcrumbs: Breadcrumb[];
  capabilities: Record<string, unknown>;
  meta: ViewMeta;
  notes: string[];
}

export interface GraphChildrenResponse {
  project_id: string;
  parent_id: string;
  parent: GraphNode | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  child_count: number;
  total_children: number;
  truncated: boolean;
  notes: string[];
}

export interface Project {
  id: string;
  name: string;
  root_path: string;
  status: "created" | "scanning" | "ready" | "error" | string;
  created_at: string | null;
  updated_at: string | null;
  last_analyzed_at: string | null;
  error: string | null;
  stats: Record<string, unknown>;
  capabilities: Record<string, unknown>;
  watcher_enabled: boolean;
  analysis_version: number;
}

export interface Job {
  id: string;
  project_id: string;
  kind: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | string;
  progress: number;
  stage: string;
  message: string | null;
  error: string | null;
  stats: Record<string, unknown>;
  created_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  running?: boolean;
}

export interface Evidence {
  id: string;
  kind: string;
  file_path: string | null;
  start_line: number | null;
  end_line: number | null;
  start_column: number | null;
  end_column: number | null;
  snippet: string | null;
  origin: string;
  verified: boolean;
}

export interface RelationSummary {
  edge: GraphEdge;
  node: GraphNode | null;
}

export interface NodeDetail {
  node: GraphNode;
  evidence: Evidence[];
  incoming: RelationSummary[];
  outgoing: RelationSummary[];
  source: Evidence | null;
  notes: string[];
  ai_available: boolean;
  explanation_cached: boolean;
}

export interface EdgeDetail {
  edge: GraphEdge;
  source: GraphNode | null;
  target: GraphNode | null;
  evidence: Evidence[];
  explanation: string | null;
  notes: string[];
  ai_available: boolean;
}

export interface SearchResult {
  id: string;
  type: string;
  name: string;
  qualified_name: string;
  file_path: string | null;
  line: number | null;
  description: string | null;
  score: number;
  snippet: string | null;
}

export interface Suggestion {
  id: string;
  title: string;
  question: string;
  description: string;
  focus_ids: string[];
  suggested_view: string;
  evidence: string[];
  available: boolean;
  reason: string | null;
}

export interface WorkflowSummary {
  id: string;
  title: string;
  summary: string;
  step_count: number;
}

export interface WorkflowStep {
  title: string;
  description: string;
  node_ids: string[];
  edge_ids: string[];
  evidence_ids: string[];
  kind: string;
}

export interface Workflow {
  id: string;
  title: string;
  summary: string;
  steps: WorkflowStep[];
  node_ids: string[];
  edge_ids: string[];
  origin: string;
  notes: string[];
}

export interface FsEntry {
  name: string;
  path: string;
  type: "directory";
  is_project_hint: boolean;
}

export interface FsListing {
  path: string;
  parent: string | null;
  entries: FsEntry[];
  roots: string[];
}

export interface TreeNode {
  name: string;
  path: string;
  type: "directory" | "file";
  children: TreeNode[];
  language: string | null;
  is_source: boolean;
  analyzed: boolean;
  size: number | null;
  symbol_count: number;
  node_id: string | null;
  parse_status: string | null;
  has_children: boolean;
}

export interface FileContent {
  path: string;
  language: string;
  content: string;
  start_line: number;
  end_line: number;
  total_lines: number;
  truncated: boolean;
  redactions: number;
}

export interface AISettings {
  enabled: boolean;
  provider: "ollama" | "openai";
  model: string;
  base_url: string;
  external_consent: boolean;
  api_key_set: boolean;
  max_context_chars: number;
  external: boolean;
  default_models: Record<string, string>;
  default_base_urls: Record<string, string>;
}

export interface AISettingsUpdate {
  enabled?: boolean;
  provider?: "ollama" | "openai";
  model?: string;
  base_url?: string;
  external_consent?: boolean;
  api_key?: string;
  max_context_chars?: number;
}

export interface AIContextPreview {
  provider: string;
  model: string;
  external: boolean;
  consent_required: boolean;
  consent_given: boolean;
  payload_chars: number;
  redactions: number;
  context: string;
}

export interface AIExplanation {
  title: string;
  summary: string;
  how_it_works: string[];
  key_concepts: string[];
  beginner_analogy: string;
  confidence_note: string;
  limitations: string[];
  suggested_next: string[];
  grounding?: Record<string, unknown>;
}

export interface AIExplanationResponse {
  subject_type: string;
  subject_id: string;
  provider: string;
  model: string;
  cached: boolean;
  explanation: AIExplanation;
  created_at: string | null;
}

export interface Health {
  status: string;
  version: string;
  analysis_version: number;
  database: string;
  counts: { projects: number; nodes: number; edges: number };
  active_analyses: number;
  ai: { enabled: boolean; provider: string; model: string; external: boolean };
  local_only: boolean;
}

export interface AnalysisEvent {
  type: string;
  project_id?: string;
  job_id?: string;
  stage?: string;
  progress?: number;
  message?: string;
  error?: string;
  stats?: Record<string, unknown>;
  node_count?: number;
  edge_count?: number;
  changed_files?: string[];
}
