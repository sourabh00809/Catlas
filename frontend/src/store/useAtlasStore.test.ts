import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    getHealth: vi.fn(),
    listProjects: vi.fn(),
    getGraph: vi.fn(),
    getNodeChildren: vi.fn(),
    getNodeDetail: vi.fn(),
    getEdgeDetail: vi.fn(),
    listWorkflows: vi.fn(),
    getJob: vi.fn(),
    setWatch: vi.fn(),
    searchNodes: vi.fn(),
    analyzeProject: vi.fn(),
    browseFs: vi.fn(),
    createProject: vi.fn(),
    getWorkflow: vi.fn(),
    getFile: vi.fn(),
  };
});

import * as api from "../lib/api";
import type {
  EdgeDetail,
  GraphChildrenResponse,
  GraphEdge,
  GraphNode,
  GraphResponse,
  Health,
  Job,
  NodeDetail,
  Project,
  SearchResult,
} from "../lib/types";
import { useAtlasStore } from "./useAtlasStore";

const project: Project = {
  id: "p1",
  name: "demo",
  root_path: "C:\\demo",
  status: "ready",
  created_at: null,
  updated_at: null,
  last_analyzed_at: null,
  error: null,
  stats: {},
  capabilities: {},
  watcher_enabled: false,
  analysis_version: 8,
};

const health: Health = {
  status: "ok",
  version: "0.1.0",
  analysis_version: 8,
  database: "ok",
  counts: { projects: 1, nodes: 10, edges: 20 },
  active_analyses: 0,
  local_only: true,
};

const graph: GraphResponse = {
  project_id: "p1",
  view: "architecture",
  focus_id: null,
  nodes: [],
  edges: [],
  breadcrumbs: [],
  capabilities: {},
  meta: {
    total_nodes: 0,
    total_edges: 0,
    shown_nodes: 0,
    shown_edges: 0,
    truncated: false,
    focus: null,
  },
  notes: [],
};

const childNode: GraphNode = {
  id: "n_child",
  project_id: "p1",
  type: "Method",
  name: "create_task",
  qualified_name: "TaskService.create_task",
  parent_id: "n1",
  file_path: "backend/app/services/tasks.py",
  language: "python",
  start_line: 29,
  end_line: 38,
  start_column: 4,
  end_column: 20,
  properties: {},
  metadata: {},
  description: null,
  confidence: 1,
  origin: "static",
  child_count: 0,
};

const runningJob: Job = {
  id: "job-graph-updated",
  project_id: "p1",
  kind: "analysis",
  status: "running",
  progress: 0.5,
  stage: "parse",
  message: "Parsing files",
  error: null,
  stats: {},
};

const nodeDetail: NodeDetail = {
  node: {
    id: "n1",
    project_id: "p1",
    type: "Function",
    name: "list_tasks",
    qualified_name: "app.api.routes.list_tasks",
    parent_id: null,
    file_path: "backend/app/api/routes.py",
    language: "python",
    start_line: 13,
    end_line: 14,
    start_column: 0,
    end_column: 0,
    properties: {},
    metadata: {},
    description: "Lists tasks.",
    confidence: 0.95,
    origin: "static",
  },
  evidence: [],
  incoming: [],
  outgoing: [],
  source: null,
  notes: [],
};

const childDetail: NodeDetail = {
  ...nodeDetail,
  node: childNode,
};

const relatedEdge: GraphEdge = {
  id: "e-rel",
  project_id: "p1",
  source_id: "n1",
  target_id: "n_child",
  type: "CALLS",
  direction: "forward",
  label: null,
  evidence_ids: [],
  confidence: 0.9,
  origin: "static",
  metadata: {},
};

const edgeDetail: EdgeDetail = {
  edge: relatedEdge,
  source: nodeDetail.node,
  target: childNode,
  evidence: [],
  explanation: null,
  notes: [],
};

const children: GraphChildrenResponse = {
  project_id: "p1",
  parent_id: "n1",
  parent: { ...nodeDetail.node, id: "n1" },
  nodes: [childNode],
  edges: [
    {
      id: "e1",
      project_id: "p1",
      source_id: "n1",
      target_id: "n_child",
      type: "CONTAINS",
      direction: "forward",
      label: null,
      evidence_ids: [],
      confidence: 1,
      origin: "static",
      metadata: {},
    },
  ],
  child_count: 1,
  total_children: 1,
  truncated: false,
  notes: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();

  vi.mocked(api.getHealth).mockResolvedValue(health);
  vi.mocked(api.listProjects).mockResolvedValue([project]);
  vi.mocked(api.getGraph).mockResolvedValue(graph);
  vi.mocked(api.listWorkflows).mockResolvedValue([]);

  useAtlasStore.setState({
    selectedProjectId: "p1",
    projects: [project],
    graph: null,
    loadingGraph: false,
    analyzing: false,
    job: null,
    toasts: [],
    theme: "dark",
    view: "architecture",
    depth: 2,
    focusId: null,
    searchQuery: "",
    searchResults: [],
    searchLoading: false,
    selectedNodeId: null,
    selectedEdgeId: null,
    nodeDetail: null,
    edgeDetail: null,
    detailLoading: false,
    inspectorHistory: [],
    inspectorScrollRestore: null,
    pinnedInspector: null,
    focusSnapshot: null,
    backendError: null,
  });
});

describe("useAtlasStore", () => {
  it("merges job_progress events into the active job", () => {
    useAtlasStore.getState().applyEvent({
      type: "job_progress",
      project_id: "p1",
      job_id: "job-progress",
      stage: "scan",
      progress: 0.42,
      message: "Scanning files",
    });

    const state = useAtlasStore.getState();
    expect(state.analyzing).toBe(true);
    expect(state.job?.id).toBe("job-progress");
    expect(state.job?.stage).toBe("scan");
    expect(state.job?.progress).toBe(0.42);
  });

  it("reloads the graph when a graph_updated event arrives", async () => {
    useAtlasStore.setState({ analyzing: true, job: runningJob });

    useAtlasStore.getState().applyEvent({ type: "graph_updated", project_id: "p1" });

    await waitFor(() => expect(api.getGraph).toHaveBeenCalled());
    await waitFor(() => expect(useAtlasStore.getState().graph).toEqual(graph));
    expect(useAtlasStore.getState().analyzing).toBe(false);
  });

  it("records analysis failures without leaving the UI analysing", () => {
    useAtlasStore.setState({ analyzing: true, job: runningJob });

    useAtlasStore.getState().applyEvent({
      type: "analysis_failed",
      project_id: "p1",
      job_id: "job-failed",
      error: "tree-sitter crashed",
    });

    const state = useAtlasStore.getState();
    expect(state.analyzing).toBe(false);
    expect(state.job?.status).toBe("failed");
    expect(state.job?.error).toBe("tree-sitter crashed");
  });

  it("ignores events for a different project", () => {
    useAtlasStore.getState().applyEvent({
      type: "job_progress",
      project_id: "other",
      job_id: "job-other",
      progress: 0.9,
    });

    expect(useAtlasStore.getState().analyzing).toBe(false);
    expect(useAtlasStore.getState().job).toBeNull();
  });

  it("searches the selected project and stores results", async () => {
    const result: SearchResult = {
      id: "n1",
      type: "Function",
      name: "list_tasks",
      qualified_name: "app.api.routes.list_tasks",
      file_path: "backend/app/api/routes.py",
      line: 13,
      description: "Lists tasks.",
      score: 1,
      snippet: null,
    };
    vi.mocked(api.searchNodes).mockResolvedValue([result]);

    useAtlasStore.getState().setSearchQuery("task");

    await waitFor(() => expect(useAtlasStore.getState().searchResults).toHaveLength(1));
    expect(api.searchNodes).toHaveBeenCalledWith("p1", "task", { limit: 24 });
    expect(useAtlasStore.getState().searchResults[0].name).toBe("list_tasks");
  });

  it("keeps multiple in-app project sessions inside one app window", async () => {
    useAtlasStore.setState({
      selectedProjectId: "p1",
      view: "callgraph",
      depth: 3,
      graph,
    });
    const originalTabId = useAtlasStore.getState().activeTabId;

    useAtlasStore.getState().newTab();

    let state = useAtlasStore.getState();
    expect(state.tabs).toHaveLength(2);
    expect(state.selectedProjectId).toBeNull(); // new empty session
    expect(state.pickerOpen).toBe(true); // picker opens inside the same window
    const original = state.tabs.find((tab) => tab.id === originalTabId);
    expect(original?.snapshot.selectedProjectId).toBe("p1");
    expect(original?.snapshot.view).toBe("callgraph");
    expect(original?.snapshot.depth).toBe(3);
    const newTabId = state.activeTabId;

    // Work inside the new session.
    useAtlasStore.setState({ selectedProjectId: "p1", view: "dataflow", depth: 1 });

    // Switch back to the original session; everything restores.
    useAtlasStore.getState().switchTab(originalTabId);
    state = useAtlasStore.getState();
    expect(state.activeTabId).toBe(originalTabId);
    expect(state.selectedProjectId).toBe("p1");
    expect(state.view).toBe("callgraph");
    expect(state.depth).toBe(3);

    // Close the other session; at least one tab always remains.
    useAtlasStore.getState().closeTab(newTabId);
    expect(useAtlasStore.getState().tabs).toHaveLength(1);
    useAtlasStore.getState().closeTab(originalTabId);
    expect(useAtlasStore.getState().tabs).toHaveLength(1);
  });

  it("loads node detail for the inspector", async () => {
    vi.mocked(api.getNodeDetail).mockResolvedValue(nodeDetail);

    await useAtlasStore.getState().selectNode("n1");

    const state = useAtlasStore.getState();
    expect(state.selectedNodeId).toBe("n1");
    expect(state.nodeDetail?.node.name).toBe("list_tasks");
    expect(state.detailLoading).toBe(false);
  });

  it("keeps a back trail for inspector relation clicks and restores scroll", async () => {
    vi.mocked(api.getNodeDetail).mockImplementation(async (_projectId, nodeId) =>
      nodeId === "n1" ? nodeDetail : childDetail,
    );

    await useAtlasStore.getState().selectNode("n1");
    await useAtlasStore.getState().selectNode("n_child", { keepHistory: true, scrollTop: 180 });
    await useAtlasStore.getState().selectNode("n1", { keepHistory: true, scrollTop: 90 });

    let state = useAtlasStore.getState();
    expect(state.inspectorHistory).toEqual([
      { kind: "node", id: "n1", label: "list_tasks", scrollTop: 180 },
      { kind: "node", id: "n_child", label: "create_task", scrollTop: 90 },
    ]);

    await useAtlasStore.getState().goBackInspector();
    state = useAtlasStore.getState();
    expect(state.selectedNodeId).toBe("n_child");
    expect(state.inspectorHistory.map((entry) => entry.id)).toEqual(["n1"]);
    expect(state.inspectorScrollRestore).toEqual({
      kind: "node",
      id: "n_child",
      scrollTop: 90,
    });

    useAtlasStore.getState().consumeInspectorScrollRestore();
    expect(useAtlasStore.getState().inspectorScrollRestore).toBeNull();

    await useAtlasStore.getState().goBackInspector();
    state = useAtlasStore.getState();
    expect(state.selectedNodeId).toBe("n1");
    expect(state.nodeDetail?.node.id).toBe("n1");
    expect(state.inspectorHistory).toEqual([]);
    expect(state.inspectorScrollRestore).toEqual({
      kind: "node",
      id: "n1",
      scrollTop: 180,
    });
  });

  it("resets the inspector trail when an item is selected directly", async () => {
    vi.mocked(api.getNodeDetail).mockImplementation(async (_projectId, nodeId) =>
      nodeId === "n1" ? nodeDetail : childDetail,
    );

    await useAtlasStore.getState().selectNode("n1");
    await useAtlasStore.getState().selectNode("n_child", { keepHistory: true, scrollTop: 180 });
    expect(useAtlasStore.getState().inspectorHistory).toHaveLength(1);

    await useAtlasStore.getState().selectNode("n1");

    expect(useAtlasStore.getState().inspectorHistory).toEqual([]);
    expect(useAtlasStore.getState().inspectorScrollRestore).toBeNull();
  });

  it("keeps the parent item when an edge endpoint is opened", async () => {
    vi.mocked(api.getNodeDetail).mockResolvedValue(nodeDetail);
    vi.mocked(api.getEdgeDetail).mockResolvedValue(edgeDetail);

    await useAtlasStore.getState().selectNode("n1");
    await useAtlasStore.getState().selectEdge("e-rel", { keepHistory: true, scrollTop: 120 });

    let state = useAtlasStore.getState();
    expect(state.selectedEdgeId).toBe("e-rel");
    expect(state.inspectorHistory).toEqual([
      { kind: "node", id: "n1", label: "list_tasks", scrollTop: 120 },
    ]);

    await useAtlasStore.getState().selectNode("n_child", { keepHistory: true, scrollTop: 60 });
    state = useAtlasStore.getState();
    expect(state.inspectorHistory.map((entry) => entry.label)).toEqual([
      "list_tasks",
      "calls relationship",
    ]);

    await useAtlasStore.getState().goBackInspector();
    state = useAtlasStore.getState();
    expect(state.selectedEdgeId).toBe("e-rel");
    expect(state.inspectorScrollRestore).toEqual({ kind: "edge", id: "e-rel", scrollTop: 60 });
  });

  it("keeps the selected edge reachable after focusing its visible endpoint", async () => {
    vi.mocked(api.getNodeDetail).mockResolvedValue(nodeDetail);
    vi.mocked(api.getEdgeDetail).mockResolvedValue(edgeDetail);
    useAtlasStore.setState({
      graph: { ...graph, nodes: [childNode] },
      selectedEdgeId: "e-rel",
      selectedNodeId: null,
      edgeDetail,
      nodeDetail: null,
      inspectorHistory: [],
    });

    await useAtlasStore.getState().focusOn("n_child");

    let state = useAtlasStore.getState();
    expect(state.focusId).toBe("n_child");
    expect(state.selectedNodeId).toBe("n_child");
    expect(state.inspectorHistory.map((entry) => `${entry.kind}:${entry.id}`)).toEqual([
      "edge:e-rel",
    ]);

    // Back returns to the arrow that started the focus, not to a dead end.
    await useAtlasStore.getState().goBackInspector();
    state = useAtlasStore.getState();
    expect(state.selectedEdgeId).toBe("e-rel");
    expect(state.selectedNodeId).toBeNull();
  });

  it("keeps the selected edge reachable after focusing a hidden endpoint", async () => {
    vi.mocked(api.getNodeDetail).mockResolvedValue(nodeDetail);
    vi.mocked(api.getEdgeDetail).mockResolvedValue(edgeDetail);
    vi.mocked(api.getGraph).mockResolvedValue({ ...graph, nodes: [childNode] });
    useAtlasStore.setState({
      graph: { ...graph, nodes: [] },
      selectedEdgeId: "e-rel",
      selectedNodeId: null,
      edgeDetail,
      nodeDetail: null,
      inspectorHistory: [],
      focusSnapshot: null,
    });

    await useAtlasStore.getState().focusOn("n_child");

    const state = useAtlasStore.getState();
    expect(api.getGraph).toHaveBeenCalled();
    expect(state.selectedNodeId).toBe("n_child");
    expect(state.inspectorHistory.map((entry) => `${entry.kind}:${entry.id}`)).toEqual([
      "edge:e-rel",
    ]);
  });

  it("toggles file watching for the selected project", async () => {
    vi.mocked(api.setWatch).mockResolvedValue({ enabled: true, project_id: "p1" });

    await useAtlasStore.getState().setWatcher(true);

    expect(api.setWatch).toHaveBeenCalledWith("p1", true);
    await waitFor(() => expect(api.listProjects).toHaveBeenCalled());
  });

  it("toggles and persists the theme", () => {
    useAtlasStore.getState().toggleTheme();

    expect(useAtlasStore.getState().theme).toBe("light");
    expect(localStorage.getItem("code-atlas-theme")).toBe("light");
  });

  it("expands one level of children and collapses them", async () => {
    useAtlasStore.setState({ graph });
    vi.mocked(api.getNodeChildren).mockResolvedValue(children);

    await useAtlasStore.getState().expandNode("n1");

    expect(api.getNodeChildren).toHaveBeenCalledWith("p1", "n1");
    expect(useAtlasStore.getState().expandedNodeIds).toContain("n1");
    expect(useAtlasStore.getState().expansions.n1.nodes[0].name).toBe("create_task");

    useAtlasStore.getState().collapseNode("n1");

    expect(useAtlasStore.getState().expandedNodeIds).not.toContain("n1");
    expect(useAtlasStore.getState().expansions.n1).toBeUndefined();
  });

  it("clears expansions when the graph reloads", async () => {
    useAtlasStore.setState({ expansions: { n1: children }, expandedNodeIds: ["n1"] });

    await useAtlasStore.getState().loadGraph();

    expect(useAtlasStore.getState().expansions).toEqual({});
    expect(useAtlasStore.getState().expandedNodeIds).toEqual([]);
  });

  it("ignores a stale graph load that resolves after a newer one", async () => {
    const graphFiles: GraphResponse = { ...graph, view: "files" };
    let resolveSlow!: (value: GraphResponse) => void;
    const slow = new Promise<GraphResponse>((resolve) => {
      resolveSlow = resolve;
    });
    vi.mocked(api.getGraph)
      .mockImplementationOnce(() => slow)
      .mockResolvedValueOnce(graphFiles);

    const stale = useAtlasStore.getState().loadGraph({ view: "architecture" });
    await useAtlasStore.getState().loadGraph({ view: "files" });
    expect(useAtlasStore.getState().graph).toBe(graphFiles);

    resolveSlow(graph);
    await stale;

    expect(useAtlasStore.getState().graph).toBe(graphFiles);
    expect(useAtlasStore.getState().view).toBe("files");
  });

  it("focuses a visible node without expanding or clearing currently rendered items", async () => {
    useAtlasStore.setState({ graph, expansions: { n1: children }, expandedNodeIds: ["n1"] });
    const currentlyRendered = useAtlasStore.getState().graph;

    await useAtlasStore.getState().focusOn("n_child");

    expect(api.getGraph).not.toHaveBeenCalled();
    expect(useAtlasStore.getState().focusId).toBe("n_child");
    expect(useAtlasStore.getState().graph).toBe(currentlyRendered);
    expect(useAtlasStore.getState().expansions).toEqual({ n1: children });
    expect(useAtlasStore.getState().expandedNodeIds).toEqual(["n1"]);
  });

  it("focuses a hidden node without auto-expanding containment children", async () => {
    const targetNode: GraphNode = { ...childNode, id: "n1", name: "parent", type: "Directory", parent_id: null };
    const containsEdge: GraphEdge = {
      ...children.edges[0],
      id: "e1",
      source_id: "n1",
      target_id: "n_child",
      type: "CONTAINS",
    };
    vi.mocked(api.getGraph).mockResolvedValue({
      ...graph,
      nodes: [targetNode, childNode],
      edges: [containsEdge],
    });

    await useAtlasStore.getState().focusOn("n1");

    expect(api.getGraph).toHaveBeenCalledWith("p1", {
      view: "architecture",
      depth: 2,
      focus: "n1",
    });
    const state = useAtlasStore.getState();
    expect(state.focusId).toBe("n1");
    expect(state.graph?.nodes.map((node) => node.id)).toEqual(["n1"]);
    expect(state.graph?.nodes.map((node) => node.id)).not.toContain("n_child");
    expect(state.graph?.edges).toEqual([]);
  });

  it("restores the pre-focus graph when focus is cleared", async () => {
    const before = { ...graph, view: "callgraph" as const, focusId: "n1" };
    useAtlasStore.setState({
      graph: before,
      view: "callgraph",
      depth: 3,
      focusId: "n1",
      expansions: { n1: children },
      expandedNodeIds: ["n1"],
      selectedNodeId: "n1",
    });
    vi.mocked(api.getGraph).mockClear();

    await useAtlasStore.getState().focusOn("n_child");
    expect(useAtlasStore.getState().focusId).toBe("n_child");
    expect(useAtlasStore.getState().expansions).toEqual({ n1: children });

    await useAtlasStore.getState().clearFocus();

    const state = useAtlasStore.getState();
    // No second projection: the exact prior graph, view, depth, expansions and
    // selection come back from the snapshot.
    expect(api.getGraph).not.toHaveBeenCalled();
    expect(state.graph).toBe(before);
    expect(state.view).toBe("callgraph");
    expect(state.depth).toBe(3);
    expect(state.focusId).toBe("n1");
    expect(state.expansions).toEqual({ n1: children });
    expect(state.expandedNodeIds).toEqual(["n1"]);
    expect(state.selectedNodeId).toBe("n1");
    expect(state.focusSnapshot).toBeNull();
  });

  it("pins an inspected item so another item can be opened and returned to", async () => {
    vi.mocked(api.getNodeDetail).mockImplementation(async (_projectId, nodeId) =>
      nodeId === "n1" ? nodeDetail : childDetail,
    );

    await useAtlasStore.getState().selectNode("n1");
    useAtlasStore.getState().pinInspector();
    expect(useAtlasStore.getState().pinnedInspector).toEqual({
      kind: "node",
      id: "n1",
      label: "list_tasks",
    });

    await useAtlasStore.getState().selectNode("n_child");
    expect(useAtlasStore.getState().selectedNodeId).toBe("n_child");
    expect(useAtlasStore.getState().pinnedInspector?.id).toBe("n1");

    await useAtlasStore.getState().selectPinned();
    const state = useAtlasStore.getState();
    expect(state.selectedNodeId).toBe("n1");
    expect(state.nodeDetail?.node.name).toBe("list_tasks");
    // Returning via the pin keeps a back trail to the item just inspected.
    expect(state.inspectorHistory.at(-1)?.id).toBe("n_child");

    useAtlasStore.getState().unpinInspector();
    expect(useAtlasStore.getState().pinnedInspector).toBeNull();
  });
});
