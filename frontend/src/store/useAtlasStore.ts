import { create } from "zustand";
import { persist } from "zustand/middleware";

import * as api from "../lib/api";
import { edgeTypeLabel } from "../lib/format";
import type {
  AnalysisEvent,
  EdgeDetail,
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
  Workflow,
  WorkflowSummary,
} from "../lib/types";

export type Theme = "light" | "dark";

export type ToastVariant = "info" | "success" | "error";

export interface Toast {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
}

export interface GraphOverrides {
  view?: GraphView;
  depth?: number;
  focus?: string | null;
  /** Focus should not auto-expand containment children; hidden contents remain explicit. */
  includeChildren?: boolean;
}

export interface InspectorHistoryEntry {
  kind: "node" | "edge";
  id: string;
  label: string;
  /** Scroll offset of the parent panel when the child was opened. */
  scrollTop: number;
}

export interface InspectorScrollRestore {
  kind: "node" | "edge";
  id: string;
  scrollTop: number;
}

/** An item kept side-by-side while the user inspects something else. */
export interface InspectorPin {
  kind: "node" | "edge";
  id: string;
  label: string;
}

/**
 * Graph state captured before a focus jump. Clearing focus restores this
 * snapshot instead of re-projecting the graph, so a focused detour is fully
 * reversible (same view, depth, expansions and inspector trail).
 */
export interface FocusSnapshot {
  graph: GraphResponse | null;
  view: GraphView;
  depth: number;
  focusId: string | null;
  expansions: Record<string, GraphChildrenResponse>;
  expandedNodeIds: string[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  nodeDetail: NodeDetail | null;
  edgeDetail: EdgeDetail | null;
  inspectorHistory: InspectorHistoryEntry[];
  inspectorScrollRestore: InspectorScrollRestore | null;
}

/** Per-session snapshot for an in-app tab; switching restores everything. */
export interface SessionSnapshot {
  selectedProjectId: string | null;
  graph: GraphResponse | null;
  loadingGraph: boolean;
  graphError: string | null;
  view: GraphView;
  depth: number;
  focusId: string | null;
  expansions: Record<string, GraphChildrenResponse>;
  expandedNodeIds: string[];
  expandingNodeIds: string[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  nodeDetail: NodeDetail | null;
  edgeDetail: EdgeDetail | null;
  detailLoading: boolean;
  inspectorHistory: InspectorHistoryEntry[];
  inspectorScrollRestore: InspectorScrollRestore | null;
  pinnedInspector: InspectorPin | null;
  focusSnapshot: FocusSnapshot | null;
  job: Job | null;
  analyzing: boolean;
  suggestions: Suggestion[];
  workflows: WorkflowSummary[];
}

export interface WorkspaceTab {
  id: string;
  snapshot: SessionSnapshot;
  /** Optional user-chosen label; defaults to the active project name. */
  title?: string;
}

export const EMPTY_SESSION_SNAPSHOT: SessionSnapshot = {
  selectedProjectId: null,
  graph: null,
  loadingGraph: false,
  graphError: null,
  view: "architecture",
  depth: 2,
  focusId: null,
  expansions: {},
  expandedNodeIds: [],
  expandingNodeIds: [],
  selectedNodeId: null,
  selectedEdgeId: null,
  nodeDetail: null,
  edgeDetail: null,
  detailLoading: false,
  inspectorHistory: [],
  inspectorScrollRestore: null,
  pinnedInspector: null,
  focusSnapshot: null,
  job: null,
  analyzing: false,
  suggestions: [],
  workflows: [],
};

function captureSession(state: AtlasState): SessionSnapshot {
  return {
    selectedProjectId: state.selectedProjectId,
    graph: state.graph,
    loadingGraph: state.loadingGraph,
    graphError: state.graphError,
    view: state.view,
    depth: state.depth,
    focusId: state.focusId,
    expansions: state.expansions,
    expandedNodeIds: state.expandedNodeIds,
    expandingNodeIds: state.expandingNodeIds,
    selectedNodeId: state.selectedNodeId,
    selectedEdgeId: state.selectedEdgeId,
    nodeDetail: state.nodeDetail,
    edgeDetail: state.edgeDetail,
    detailLoading: state.detailLoading,
    inspectorHistory: state.inspectorHistory,
    inspectorScrollRestore: state.inspectorScrollRestore,
    pinnedInspector: state.pinnedInspector,
    focusSnapshot: state.focusSnapshot,
    job: state.job,
    analyzing: state.analyzing,
    suggestions: state.suggestions,
    workflows: state.workflows,
  };
}

function applySession(snapshot: SessionSnapshot): Partial<AtlasState> {
  return { ...snapshot };
}

export interface InspectorSelectOptions {
  /** Keep the current item in the back trail (used for inspector relations). */
  keepHistory?: boolean;
  /** Current scroll offset, restored when the user navigates back. */
  scrollTop?: number;
  /** Internal: replaying the trail must not append or reset it. */
  fromHistory?: boolean;
}

interface AtlasState {
  // Bootstrap ------------------------------------------------------------
  booted: boolean;
  loadingProjects: boolean;
  backendError: string | null;
  health: Health | null;
  projects: Project[];
  selectedProjectId: string | null;

  // Graph ----------------------------------------------------------------
  graph: GraphResponse | null;
  loadingGraph: boolean;
  graphError: string | null;
  view: GraphView;
  depth: number;
  focusId: string | null;
  /** One-level child payloads fetched on demand, keyed by parent node id. */
  expansions: Record<string, GraphChildrenResponse>;
  expandedNodeIds: string[];
  expandingNodeIds: string[];

  // Inspector ------------------------------------------------------------
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  nodeDetail: NodeDetail | null;
  edgeDetail: EdgeDetail | null;
  detailLoading: boolean;
  /** Inspector drill-down trail; relation clicks append, graph selection resets. */
  inspectorHistory: InspectorHistoryEntry[];
  inspectorScrollRestore: InspectorScrollRestore | null;
  /** Item pinned beside the current inspection, independent of graph focus. */
  pinnedInspector: InspectorPin | null;
  /** Snapshot restored by `clearFocus`; null when the graph is not focused. */
  focusSnapshot: FocusSnapshot | null;

  // Window chrome ---------------------------------------------------------
  /** Graph-only mode: hide sidebar/top bar/panels so the graph fills the window. */
  graphFullscreen: boolean;
  toggleGraphFullscreen: () => void;

  // Multiple in-app sessions (project windows inside one app window) --------
  tabs: WorkspaceTab[];
  activeTabId: string;
  newTab: () => void;
  closeTab: (id: string) => void;
  switchTab: (id: string) => void;
  renameTab: (id: string, title: string) => void;

  // Guidance -------------------------------------------------------------
  suggestions: Suggestion[];
  workflows: WorkflowSummary[];
  activeWorkflow: Workflow | null;
  workflowOpen: boolean;
  workflowLoading: boolean;

  // Search ---------------------------------------------------------------
  searchOpen: boolean;
  searchQuery: string;
  searchResults: SearchResult[];
  searchLoading: boolean;

  // Project picker -------------------------------------------------------
  pickerOpen: boolean;
  fsListing: FsListing | null;
  fsLoading: boolean;
  fsError: string | null;
  creatingProject: boolean;

  // Jobs -----------------------------------------------------------------
  job: Job | null;
  analyzing: boolean;

  // Chrome ---------------------------------------------------------------
  theme: Theme;
  toasts: Toast[];

  // Actions --------------------------------------------------------------
  bootstrap: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  selectProject: (projectId: string) => Promise<void>;
  clearProject: () => void;
  loadGraph: (overrides?: GraphOverrides) => Promise<void>;
  setView: (view: GraphView) => Promise<void>;
  setDepth: (depth: number) => Promise<void>;
  focusOn: (nodeId: string) => Promise<void>;
  clearFocus: () => Promise<void>;
  expandNode: (nodeId: string) => Promise<void>;
  collapseNode: (nodeId: string) => void;
  toggleExpand: (nodeId: string) => Promise<void>;
  selectNode: (nodeId: string, options?: InspectorSelectOptions) => Promise<void>;
  selectEdge: (edgeId: string, options?: InspectorSelectOptions) => Promise<void>;
  goBackInspector: () => Promise<void>;
  consumeInspectorScrollRestore: () => void;
  /** Pin the currently inspected item so it can be returned to later. */
  pinInspector: () => void;
  unpinInspector: () => void;
  selectPinned: () => Promise<void>;
  clearSelection: () => void;
  loadGuidance: () => Promise<void>;
  runSuggestion: (suggestion: Suggestion) => Promise<void>;
  openWorkflow: (workflowId: string) => Promise<void>;
  closeWorkflow: () => void;
  analyze: (full?: boolean) => Promise<void>;
  setWatcher: (enabled: boolean) => Promise<void>;
  refreshJob: () => Promise<void>;
  applyEvent: (event: AnalysisEvent) => void;
  openSearch: () => void;
  closeSearch: () => void;
  setSearchQuery: (query: string) => void;
  openPicker: () => Promise<void>;
  closePicker: () => void;
  browseFs: (path: string) => Promise<void>;
  createProjectFromPath: (path: string, name?: string) => Promise<void>;
  toggleTheme: () => void;
  pushToast: (toast: Omit<Toast, "id">) => void;
  dismissToast: (id: string) => void;
}

const DEFAULT_DEPTH = 2;

function currentInspectorEntry(state: AtlasState, scrollTop = 0): InspectorHistoryEntry | null {
  if (state.selectedNodeId) {
    const fromGraph = state.graph?.nodes.find((node) => node.id === state.selectedNodeId);
    return {
      kind: "node",
      id: state.selectedNodeId,
      label: state.nodeDetail?.node.name ?? fromGraph?.name ?? "selected node",
      scrollTop,
    };
  }
  if (state.selectedEdgeId) {
    return {
      kind: "edge",
      id: state.selectedEdgeId,
      label: `${edgeTypeLabel(state.edgeDetail?.edge.type ?? "edge")} relationship`,
      scrollTop,
    };
  }
  return null;
}

/**
 * Backend focus views may include containment children; focusing itself must not
 * auto-expand hidden contents. Remove only descendants reachable through
 * CONTAINS from the focused node, preserving ancestors, siblings already in the
 * response and all non-containment relationships that remain valid.
 */
function pruneFocusExpansion(payload: GraphResponse, focusId: string): GraphResponse {
  if (!focusId) return payload;
  const containsEdges = payload.edges.filter((edge) => edge.type === "CONTAINS");
  const expandedChildren = new Set<string>();
  let frontier = [focusId];
  while (frontier.length > 0) {
    const nextFrontier: string[] = [];
    for (const edge of containsEdges) {
      if (!frontier.includes(edge.source_id)) continue;
      if (edge.target_id === focusId || expandedChildren.has(edge.target_id)) continue;
      expandedChildren.add(edge.target_id);
      nextFrontier.push(edge.target_id);
    }
    frontier = nextFrontier;
  }
  if (expandedChildren.size === 0) return payload;
  const nodes = payload.nodes.filter((node) => node.id === focusId || !expandedChildren.has(node.id));
  const edges = payload.edges.filter((edge) => {
    if (edge.source_id !== focusId && expandedChildren.has(edge.source_id)) return false;
    if (expandedChildren.has(edge.target_id)) return false;
    return true;
  });
  return {
    ...payload,
    nodes,
    edges,
    meta: {
      ...payload.meta,
      shown_nodes: nodes.length,
      shown_edges: edges.length,
    },
  };
}

/** The parts of the session a focus jump replaces, kept for a lossless return. */
function captureFocusSnapshot(state: AtlasState): FocusSnapshot {
  return {
    graph: state.graph,
    view: state.view,
    depth: state.depth,
    focusId: state.focusId,
    expansions: state.expansions,
    expandedNodeIds: state.expandedNodeIds,
    selectedNodeId: state.selectedNodeId,
    selectedEdgeId: state.selectedEdgeId,
    nodeDetail: state.nodeDetail,
    edgeDetail: state.edgeDetail,
    inspectorHistory: state.inspectorHistory,
    inspectorScrollRestore: state.inspectorScrollRestore,
  };
}

let toastSeq = 0;
let tabSeq = 1;

/** Guards React StrictMode double-invocation of the bootstrap effect. */
let bootstrapStarted = false;
/** Job ids that already produced a completion toast, so SSE + polling never duplicate it. */
let notifiedJobId: string | null = null;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Collapsing a node also drops expansions of anything it revealed. */
function expansionIdsToDrop(
  expansions: Record<string, GraphChildrenResponse>,
  rootId: string,
): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const [parentId, expansion] of Object.entries(expansions)) {
    childrenByParent.set(parentId, expansion.nodes.map((node) => node.id));
  }
  const drop = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const child of childrenByParent.get(current) ?? []) {
      if (expansions[child] && !drop.has(child)) {
        drop.add(child);
        queue.push(child);
      }
    }
  }
  return [...drop];
}

function jobFromEvent(projectId: string, event: AnalysisEvent, previous: Job | null): Job {
  return {
    id: event.job_id ?? previous?.id ?? `job_${projectId}`,
    project_id: projectId,
    kind: previous?.kind ?? "analysis",
    status: "running",
    progress: event.progress ?? previous?.progress ?? 0,
    stage: event.stage ?? previous?.stage ?? "",
    message: event.message ?? previous?.message ?? null,
    error: null,
    stats: previous?.stats ?? {},
    running: true,
  };
}

const SESSION_RECOVERY_KEY = "code-atlas-session-recovery";

interface SessionRecoveryState {
  tabs: WorkspaceTab[];
  activeTabId: string;
}

function recoverableSnapshot(snapshot: SessionSnapshot): SessionSnapshot {
  return {
    ...EMPTY_SESSION_SNAPSHOT,
    selectedProjectId: snapshot.selectedProjectId,
    view: snapshot.view,
    depth: snapshot.depth,
    focusId: snapshot.focusId,
    selectedNodeId: snapshot.selectedNodeId,
    selectedEdgeId: snapshot.selectedEdgeId,
    expandedNodeIds: snapshot.expandedNodeIds.slice(0, 100),
  };
}

function sessionRecoverySnapshot(state: AtlasState): SessionRecoveryState {
  const tabs = state.tabs.map((tab) =>
    tab.id === state.activeTabId
      ? { ...tab, snapshot: recoverableSnapshot(captureSession(state)) }
      : { ...tab, snapshot: recoverableSnapshot(tab.snapshot) },
  );
  return { tabs, activeTabId: state.activeTabId };
}

function writeSessionRecovery(state: AtlasState): void {
  try {
    localStorage.setItem(SESSION_RECOVERY_KEY, JSON.stringify(sessionRecoverySnapshot(state)));
  } catch {
    // Recovery is best-effort; storage can be unavailable in private mode.
  }
}

function readSessionRecovery(): SessionRecoveryState | null {
  try {
    const raw = localStorage.getItem(SESSION_RECOVERY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SessionRecoveryState>;
    if (!Array.isArray(parsed.tabs)) return null;
    const tabs = parsed.tabs
      .filter((tab): tab is WorkspaceTab => Boolean(tab && typeof tab.id === "string"))
      .map((tab) => ({
        id: tab.id,
        title: typeof tab.title === "string" ? tab.title.slice(0, 80) : undefined,
        snapshot: recoverableSnapshot({ ...EMPTY_SESSION_SNAPSHOT, ...(tab.snapshot ?? {}) }),
      }));
    if (tabs.length === 0) return null;
    const activeTabId =
      typeof parsed.activeTabId === "string" && tabs.some((tab) => tab.id === parsed.activeTabId)
        ? parsed.activeTabId
        : tabs[0].id;
    return { tabs, activeTabId };
  } catch {
    return null;
  }
}

export const useAtlasStore = create<AtlasState>()(
  persist(
    (set, get) => ({
      booted: false,
      loadingProjects: false,
      backendError: null,
      health: null,
      projects: [],
      selectedProjectId: null,

      graph: null,
      loadingGraph: false,
      graphError: null,
      view: "architecture",
      depth: DEFAULT_DEPTH,
      focusId: null,
      expansions: {},
      expandedNodeIds: [],
      expandingNodeIds: [],

      selectedNodeId: null,
      selectedEdgeId: null,
      nodeDetail: null,
      edgeDetail: null,
      detailLoading: false,
      inspectorHistory: [],
      inspectorScrollRestore: null,
      pinnedInspector: null,
      focusSnapshot: null,

      graphFullscreen: false,

      tabs: [{ id: "tab-1", snapshot: EMPTY_SESSION_SNAPSHOT }],
      activeTabId: "tab-1",

      suggestions: [],
      workflows: [],
      activeWorkflow: null,
      workflowOpen: false,
      workflowLoading: false,

      searchOpen: false,
      searchQuery: "",
      searchResults: [],
      searchLoading: false,

      pickerOpen: false,
      fsListing: null,
      fsLoading: false,
      fsError: null,
      creatingProject: false,

      job: null,
      analyzing: false,

      theme: "dark",
      toasts: [],

      bootstrap: async () => {
        if (bootstrapStarted || get().booted) return;
        bootstrapStarted = true;
        // Read recovery before any set() triggers the recovery writer.
        const recovery = readSessionRecovery();
        // Overview/Impact were removed from the Views list; migrate any
        // persisted or recovered snapshot that still points at them.
        const persistedView = get().view;
        const recoveredView = recovery?.tabs.find((tab) => tab.id === recovery.activeTabId)?.snapshot.view;
        if (
          persistedView === "overview" ||
          persistedView === "impact" ||
          recoveredView === "overview" ||
          recoveredView === "impact"
        ) {
          set({ view: "architecture" });
          if (recovery) {
            for (const tab of recovery.tabs) {
              if (tab.snapshot.view === "overview" || tab.snapshot.view === "impact") {
                tab.snapshot.view = "architecture";
              }
            }
          }
        }
        set({ loadingProjects: true, backendError: null });
        try {
          const [health, projects] = await Promise.all([api.getHealth(), api.listProjects()]);
          const recoveredTabs =
            recovery?.tabs.filter(
              (tab) =>
                tab.snapshot.selectedProjectId === null ||
                projects.some((project) => project.id === tab.snapshot.selectedProjectId),
            ) ?? [];
          const recoveredActive =
            (recovery && recoveredTabs.find((tab) => tab.id === recovery.activeTabId)) ||
            recoveredTabs[0] ||
            null;
          const preferred = recoveredActive
            ? recoveredActive.snapshot.selectedProjectId
            : get().selectedProjectId;
          const selected = recoveredActive
            ? preferred
              ? (projects.find((project) => project.id === preferred) ?? null)
              : null
            : (projects.find((project) => project.id === preferred) ?? projects[0] ?? null);
          set({
            health,
            projects,
            ...(recoveredActive
              ? {
                  tabs: recoveredTabs,
                  activeTabId: recoveredActive.id,
                  ...applySession(recoveredActive.snapshot),
                }
              : {}),
            selectedProjectId: selected?.id ?? null,
            booted: true,
            loadingProjects: false,
          });
          if (selected) {
            await get().loadGraph();
            // Re-fetch lightweight saved expansions in order; payloads are not
            // serialized. Re-open inspection only if its item still exists.
            for (const nodeId of recoveredActive?.snapshot.expandedNodeIds ?? []) {
              if (!get().expandedNodeIds.includes(nodeId)) await get().toggleExpand(nodeId);
            }
            const recoveredNodeId = recoveredActive?.snapshot.selectedNodeId;
            const recoveredEdgeId = recoveredActive?.snapshot.selectedEdgeId;
            if (recoveredNodeId) await get().selectNode(recoveredNodeId);
            else if (recoveredEdgeId) await get().selectEdge(recoveredEdgeId);
            void get().loadGuidance();
          }
        } catch (error) {
          set({
            booted: true,
            loadingProjects: false,
            backendError: errorMessage(error),
          });
        }
      },

      refreshProjects: async () => {
        try {
          const [health, projects] = await Promise.all([api.getHealth(), api.listProjects()]);
          set({ health, projects });
        } catch (error) {
          set({ backendError: errorMessage(error) });
        }
      },

      selectProject: async (projectId) => {
        if (get().selectedProjectId === projectId && get().graph) return;
        set({
          selectedProjectId: projectId,
          selectedNodeId: null,
          selectedEdgeId: null,
          nodeDetail: null,
          edgeDetail: null,
          inspectorHistory: [],
          inspectorScrollRestore: null,
          pinnedInspector: null,
          focusSnapshot: null,
          focusId: null,
          graph: null,
          view: "architecture",
          expansions: {},
          expandedNodeIds: [],
          expandingNodeIds: [],
        });
        await get().loadGraph({ view: "architecture", focus: null });
        void get().loadGuidance();
      },

      clearProject: () =>
        set({
          selectedProjectId: null,
          graph: null,
          selectedNodeId: null,
          selectedEdgeId: null,
          nodeDetail: null,
          edgeDetail: null,
          inspectorHistory: [],
          inspectorScrollRestore: null,
          pinnedInspector: null,
          focusSnapshot: null,
          focusId: null,
          expansions: {},
          expandedNodeIds: [],
          expandingNodeIds: [],
          suggestions: [],
          workflows: [],
          graphFullscreen: false,
        }),

      toggleGraphFullscreen: () => set((state) => ({ graphFullscreen: !state.graphFullscreen })),

      newTab: () => {
        const tabId = `tab-${++tabSeq}`;
        set((state) => {
          const saved = state.tabs.map((tab) =>
            tab.id === state.activeTabId ? { ...tab, snapshot: captureSession(state) } : tab,
          );
          return {
            tabs: [...saved, { id: tabId, snapshot: { ...EMPTY_SESSION_SNAPSHOT } }],
            activeTabId: tabId,
            ...applySession({ ...EMPTY_SESSION_SNAPSHOT }),
          };
        });
        // Brand-new session: start at the project picker inside the same app window.
        void get().openPicker();
      },

      switchTab: (id) => {
        const state = get();
        if (id === state.activeTabId) return;
        const target = state.tabs.find((tab) => tab.id === id);
        if (!target) return;
        const current = captureSession(state);
        set((currentState) => ({
          tabs: currentState.tabs.map((tab) =>
            tab.id === currentState.activeTabId ? { ...tab, snapshot: current } : tab,
          ),
          activeTabId: id,
          ...applySession(target.snapshot),
        }));
      },

      renameTab: (id, title) => {
        const clean = title.trim().slice(0, 80);
        set((state) => ({
          tabs: state.tabs.map((tab) =>
            tab.id === id ? { ...tab, title: clean || undefined } : tab,
          ),
        }));
      },

      closeTab: (id) => {
        const state = get();
        if (state.tabs.length <= 1) return; // keep at least one session
        const index = state.tabs.findIndex((tab) => tab.id === id);
        if (index < 0) return;
        const remaining = state.tabs.filter((tab) => tab.id !== id);
        if (state.activeTabId === id) {
          const neighbor = remaining[Math.max(0, index - 1)] ?? remaining[0];
          set({
            tabs: remaining,
            activeTabId: neighbor.id,
            ...applySession(neighbor.snapshot),
          });
        } else {
          set({ tabs: remaining });
        }
      },

      loadGraph: async (overrides) => {
        const projectId = get().selectedProjectId;
        if (!projectId) return;
        const view = overrides?.view ?? get().view;
        const depth = overrides?.depth ?? get().depth;
        const focus = overrides && "focus" in overrides ? overrides.focus ?? null : get().focusId;
        // A view/depth change invalidates a remembered pre-focus projection.
        const focusSnapshot =
          overrides?.view !== undefined || overrides?.depth !== undefined
            ? null
            : get().focusSnapshot;

        set({
          loadingGraph: true,
          graphError: null,
          view,
          depth,
          focusId: focus,
          focusSnapshot,
          // Drop stale selection before a new projection arrives. Otherwise a
          // selected node from the previous graph can dim or centre the wrong
          // arbitrary node; the canvas picks the deterministic main/head node.
          selectedNodeId: null,
          selectedEdgeId: null,
          nodeDetail: null,
          edgeDetail: null,
          inspectorHistory: [],
          inspectorScrollRestore: null,
          expansions: {},
          expandedNodeIds: [],
          expandingNodeIds: [],
        });
        try {
          const rawGraph = await api.getGraph(projectId, { view, depth, focus });
          if (get().selectedProjectId !== projectId) return;
          const graph =
            overrides?.includeChildren === false && focus
              ? pruneFocusExpansion(rawGraph, focus)
              : rawGraph;
          set({ graph, loadingGraph: false });
        } catch (error) {
          set({ loadingGraph: false, graphError: errorMessage(error) });
          get().pushToast({
            title: "Could not load graph",
            description: errorMessage(error),
            variant: "error",
          });
        }
      },

      setView: async (view) => {
        set({ view });
        await get().loadGraph({ view });
      },

      setDepth: async (depth) => {
        set({ depth });
        await get().loadGraph({ depth });
      },

      focusOn: async (nodeId) => {
        const state = get();
        // Keep the first pre-focus projection. Clearing focus returns exactly
        // there, even after drilling through several focused nodes.
        const focusSnapshot = !state.focusSnapshot && state.graph ? captureFocusSnapshot(state) : undefined;
        // Remember what was being inspected (usually the edge that prompted the
        // focus) so the Back control can return to it after the projection swaps.
        const entry = currentInspectorEntry(state);
        // Focusing an item that is already on screen must not reload a wider
        // projection or expand its children. Keep the currently rendered graph
        // (including expansions) and just narrow attention to the chosen node.
        const alreadyVisible =
          state.graph?.nodes.some((node) => node.id === nodeId) ||
          Object.values(state.expansions).some((payload) => payload.nodes.some((node) => node.id === nodeId));
        if (alreadyVisible) {
          if (focusSnapshot) set({ focusSnapshot });
          set({ focusId: nodeId });
          // keepHistory captures the previous inspector item and appends it to
          // the trail instead of discarding the way back.
          await get().selectNode(nodeId, { keepHistory: true });
          return;
        }
        if (focusSnapshot) set({ focusSnapshot });
        await get().loadGraph({ focus: nodeId, includeChildren: false });
        // loadGraph clears the inspector for the new projection; restore the
        // pre-focus trail so a focused endpoint can still step back to its edge.
        if (entry) set({ inspectorHistory: [entry] });
        await get().selectNode(nodeId, { keepHistory: true });
      },

      clearFocus: async () => {
        const snapshot = get().focusSnapshot;
        if (snapshot) {
          set({
            ...snapshot,
            focusSnapshot: null,
            loadingGraph: false,
            graphError: null,
            detailLoading: false,
            expandingNodeIds: [],
          });
          return;
        }
        await get().loadGraph({ focus: null });
      },

      expandNode: async (nodeId) => {
        const projectId = get().selectedProjectId;
        const baseGraph = get().graph;
        if (!projectId || !baseGraph) return;
        if (get().expansions[nodeId] || get().expandingNodeIds.includes(nodeId)) return;
        set((state) => ({ expandingNodeIds: [...state.expandingNodeIds, nodeId] }));
        try {
          const children = await api.getNodeChildren(projectId, nodeId);
          // A view, focus or project change replaces the graph; drop stale payloads.
          if (get().selectedProjectId !== projectId || get().graph !== baseGraph) return;
          set((state) => {
            if (state.expansions[nodeId]) return state;
            return {
              expansions: { ...state.expansions, [nodeId]: children },
              expandedNodeIds: state.expandedNodeIds.includes(nodeId)
                ? state.expandedNodeIds
                : [...state.expandedNodeIds, nodeId],
              expandingNodeIds: state.expandingNodeIds.filter((id) => id !== nodeId),
            };
          });
        } catch (error) {
          set((state) => ({
            expandingNodeIds: state.expandingNodeIds.filter((id) => id !== nodeId),
          }));
          get().pushToast({
            title: "Could not expand node",
            description: errorMessage(error),
            variant: "error",
          });
        }
      },

      collapseNode: (nodeId) => {
        set((state) => {
          if (!state.expansions[nodeId]) return state;
          const drop = expansionIdsToDrop(state.expansions, nodeId);
          const expansions = { ...state.expansions };
          for (const id of drop) delete expansions[id];
          return {
            expansions,
            expandedNodeIds: state.expandedNodeIds.filter((id) => !drop.includes(id)),
          };
        });
      },

      toggleExpand: async (nodeId) => {
        if (get().expansions[nodeId]) {
          get().collapseNode(nodeId);
        } else {
          await get().expandNode(nodeId);
        }
      },

      selectNode: async (nodeId, options) => {
        const projectId = get().selectedProjectId;
        if (!projectId) return;
        const state = get();
        const fromHistory = Boolean(options?.fromHistory);
        const keepHistory = Boolean(options?.keepHistory);
        let inspectorHistory = state.inspectorHistory;
        if (fromHistory) {
          // Replaying the trail: keep it exactly as goBackInspector left it.
        } else if (keepHistory) {
          const entry = currentInspectorEntry(state, options?.scrollTop ?? 0);
          const isSameNode = entry?.kind === "node" && entry.id === nodeId;
          if (entry && !isSameNode) {
            inspectorHistory = [...state.inspectorHistory, entry];
          }
        } else {
          inspectorHistory = [];
        }
        set({
          selectedNodeId: nodeId,
          selectedEdgeId: null,
          nodeDetail: null,
          edgeDetail: null,
          detailLoading: true,
          inspectorHistory,
          inspectorScrollRestore: fromHistory ? state.inspectorScrollRestore : null,
        });
        try {
          const detail = await api.getNodeDetail(projectId, nodeId);
          if (get().selectedNodeId === nodeId) {
            set({ nodeDetail: detail, detailLoading: false });
          }
        } catch (error) {
          set({ detailLoading: false });
          get().pushToast({
            title: "Could not inspect node",
            description: errorMessage(error),
            variant: "error",
          });
        }
      },

      selectEdge: async (edgeId, options) => {
        const projectId = get().selectedProjectId;
        if (!projectId) return;
        const state = get();
        const fromHistory = Boolean(options?.fromHistory);
        const keepHistory = Boolean(options?.keepHistory);
        let inspectorHistory = state.inspectorHistory;
        if (fromHistory) {
          // Replaying the trail: keep it exactly as goBackInspector left it.
        } else if (keepHistory) {
          const entry = currentInspectorEntry(state, options?.scrollTop ?? 0);
          const isSameEdge = entry?.kind === "edge" && entry.id === edgeId;
          if (entry && !isSameEdge) {
            inspectorHistory = [...state.inspectorHistory, entry];
          }
        } else {
          inspectorHistory = [];
        }
        set({
          selectedEdgeId: edgeId,
          selectedNodeId: null,
          nodeDetail: null,
          edgeDetail: null,
          detailLoading: true,
          inspectorHistory,
          inspectorScrollRestore: fromHistory ? state.inspectorScrollRestore : null,
        });
        try {
          const detail = await api.getEdgeDetail(projectId, edgeId);
          if (get().selectedEdgeId === edgeId) {
            set({ edgeDetail: detail, detailLoading: false });
          }
        } catch (error) {
          set({ detailLoading: false });
          get().pushToast({
            title: "Could not inspect edge",
            description: errorMessage(error),
            variant: "error",
          });
        }
      },

      goBackInspector: async () => {
        const state = get();
        if (state.inspectorHistory.length === 0) return;
        const entry = state.inspectorHistory[state.inspectorHistory.length - 1];
        set({
          inspectorHistory: state.inspectorHistory.slice(0, -1),
          inspectorScrollRestore: {
            kind: entry.kind,
            id: entry.id,
            scrollTop: entry.scrollTop,
          },
        });
        if (entry.kind === "node") {
          await get().selectNode(entry.id, { fromHistory: true });
        } else {
          await get().selectEdge(entry.id, { fromHistory: true });
        }
      },

      consumeInspectorScrollRestore: () => set({ inspectorScrollRestore: null }),

      pinInspector: () => {
        const state = get();
        if (state.selectedNodeId) {
          const fromGraph = state.graph?.nodes.find((node) => node.id === state.selectedNodeId);
          set({
            pinnedInspector: {
              kind: "node",
              id: state.selectedNodeId,
              label: state.nodeDetail?.node.name ?? fromGraph?.name ?? "pinned node",
            },
          });
          return;
        }
        if (state.selectedEdgeId) {
          set({
            pinnedInspector: {
              kind: "edge",
              id: state.selectedEdgeId,
              label: `${edgeTypeLabel(state.edgeDetail?.edge.type ?? "edge")} relationship`,
            },
          });
        }
      },

      unpinInspector: () => set({ pinnedInspector: null }),

      selectPinned: async () => {
        const pinned = get().pinnedInspector;
        if (!pinned) return;
        if (pinned.kind === "node") {
          await get().selectNode(pinned.id, { keepHistory: true });
        } else {
          await get().selectEdge(pinned.id, { keepHistory: true });
        }
      },

      clearSelection: () =>
        set({
          selectedNodeId: null,
          selectedEdgeId: null,
          nodeDetail: null,
          edgeDetail: null,
          detailLoading: false,
          inspectorHistory: [],
          inspectorScrollRestore: null,
        }),

      loadGuidance: async () => {
        const projectId = get().selectedProjectId;
        if (!projectId) return;
        try {
          const [suggestions, workflows] = await Promise.all([
            api.getSuggestions(projectId),
            api.listWorkflows(projectId),
          ]);
          if (get().selectedProjectId !== projectId) return;
          set({ suggestions, workflows });
        } catch {
          // Guidance is optional; a failure must not break the graph.
        }
      },

      runSuggestion: async (suggestion) => {
        const focus =
          suggestion.focus_ids.length === 1 &&
          suggestion.suggested_view !== "overview" &&
          suggestion.suggested_view !== "architecture"
            ? suggestion.focus_ids[0]
            : null;
        const view = suggestion.suggested_view as GraphView;
        set({ view });
        await get().loadGraph({ view, focus });
        if (suggestion.focus_ids.length > 0) {
          void get().selectNode(suggestion.focus_ids[0]);
        }
      },

      openWorkflow: async (workflowId) => {
        const projectId = get().selectedProjectId;
        if (!projectId) return;
        set({ workflowOpen: true, workflowLoading: true, activeWorkflow: null });
        try {
          const workflow = await api.getWorkflow(projectId, workflowId);
          set({ activeWorkflow: workflow, workflowLoading: false });
        } catch (error) {
          set({ workflowLoading: false, workflowOpen: false });
          get().pushToast({
            title: "Could not open walkthrough",
            description: errorMessage(error),
            variant: "error",
          });
        }
      },

      closeWorkflow: () => set({ workflowOpen: false, activeWorkflow: null }),

      analyze: async (full = false) => {
        const projectId = get().selectedProjectId;
        if (!projectId) return;
        set({ analyzing: true });
        try {
          const result = await api.analyzeProject(projectId, full);
          set({ job: result.job });
          if (!result.accepted) {
            set({ analyzing: false });
            get().pushToast({
              title: "Analysis already running",
              description: result.reason ?? "A job is already in progress for this project.",
              variant: "info",
            });
            return;
          }
          get().pushToast({
            title: full ? "Full analysis started" : "Incremental analysis started",
            description: "Catlas is re-scanning the project.",
            variant: "info",
          });
        } catch (error) {
          set({ analyzing: false });
          get().pushToast({
            title: "Analysis failed to start",
            description: errorMessage(error),
            variant: "error",
          });
        }
      },

      setWatcher: async (enabled) => {
        const projectId = get().selectedProjectId;
        if (!projectId) return;
        try {
          await api.setWatch(projectId, enabled);
          await get().refreshProjects();
          get().pushToast({
            title: enabled ? "Watching for changes" : "Watch mode off",
            description: enabled
              ? "Catlas will re-analyze automatically when files change."
              : "The project is no longer being watched; analysis still runs on demand.",
            variant: "info",
          });
        } catch (error) {
          get().pushToast({
            title: "Could not update watch mode",
            description: errorMessage(error),
            variant: "error",
          });
        }
      },

      refreshJob: async () => {
        const projectId = get().selectedProjectId;
        if (!projectId) return;
        try {
          const job = await api.getJob(projectId);
          if (get().selectedProjectId !== projectId) return;

          const running =
            job.running === true || job.status === "running" || job.status === "queued";
          if (running) {
            set({ job, analyzing: true });
            return;
          }

          set({ job });
          const done = job.status === "completed" || job.status === "failed" || job.status === "idle";
          if (!done) return;

          const wasAnalyzing = get().analyzing;
          set({ analyzing: false });
          if (!wasAnalyzing) return;

          await get().refreshProjects();
          await get().loadGraph();
          void get().loadGuidance();

          const key = job.id || `${projectId}:${job.status}`;
          if (key !== notifiedJobId) {
            notifiedJobId = key;
            get().pushToast({
              title: job.status === "failed" ? "Analysis failed" : "Analysis complete",
              description: job.error ?? job.message ?? "The graph has been refreshed.",
              variant: job.status === "failed" ? "error" : "success",
            });
          }
        } catch {
          // Keep polling failures quiet; the SSE stream is the primary signal.
        }
      },

      applyEvent: (event) => {
        const projectId = get().selectedProjectId;
        if (!projectId) return;
        if (event.project_id && event.project_id !== projectId) return;

        switch (event.type) {
          case "job_progress": {
            set({ job: jobFromEvent(projectId, event, get().job), analyzing: true });
            break;
          }
          case "analysis_complete": {
            const previous = get().job;
            set({
              analyzing: true,
              job: {
                ...jobFromEvent(projectId, event, previous),
                status: "completed",
                progress: 1,
                stage: "complete",
                message: event.message ?? previous?.message ?? null,
                running: false,
              },
            });
            // Refresh project stats now; the graph itself reloads on graph_updated.
            void get().refreshProjects();
            break;
          }
          case "graph_updated": {
            const wasAnalyzing = get().analyzing;
            const jobId = get().job?.id ?? null;
            set({ analyzing: false });
            void (async () => {
              await get().refreshProjects();
              await get().loadGraph();
              void get().loadGuidance();
              const key = jobId ?? `${projectId}:graph_updated`;
              if (wasAnalyzing && key !== notifiedJobId) {
                notifiedJobId = key;
                get().pushToast({
                  title: "Analysis complete",
                  description: "The graph has been refreshed with the latest source.",
                  variant: "success",
                });
              }
            })();
            break;
          }
          case "analysis_failed": {
            const jobId = event.job_id ?? get().job?.id ?? null;
            const message = event.error ?? event.message ?? "The analyzer could not finish.";
            set({
              analyzing: false,
              job: get().job
                ? {
                    ...get().job!,
                    status: "failed",
                    error: message,
                    message,
                    running: false,
                  }
                : null,
            });
            void get().refreshProjects();
            const key = jobId ?? `${projectId}:failed`;
            if (key !== notifiedJobId) {
              notifiedJobId = key;
              get().pushToast({
                title: "Analysis failed",
                description: message,
                variant: "error",
              });
            }
            break;
          }
          default:
            break;
        }
      },

      openSearch: () => set({ searchOpen: true }),
      closeSearch: () => set({ searchOpen: false, searchQuery: "", searchResults: [] }),
      setSearchQuery: (query) => {
        set({ searchQuery: query });
        const projectId = get().selectedProjectId;
        if (!projectId || !query.trim()) {
          set({ searchResults: [], searchLoading: false });
          return;
        }
        set({ searchLoading: true });
        void api
          .searchNodes(projectId, query.trim(), { limit: 24 })
          .then((results) => {
            if (get().searchQuery === query) set({ searchResults: results, searchLoading: false });
          })
          .catch(() => set({ searchLoading: false }));
      },

      openPicker: async () => {
        set({ pickerOpen: true });
        if (!get().fsListing) await get().browseFs("");
      },

      closePicker: () => set({ pickerOpen: false, fsError: null }),

      browseFs: async (path) => {
        set({ fsLoading: true, fsError: null });
        try {
          const listing = await api.browseFs(path);
          set({ fsListing: listing, fsLoading: false });
        } catch (error) {
          set({ fsLoading: false, fsError: errorMessage(error) });
        }
      },

      createProjectFromPath: async (path, name) => {
        set({ creatingProject: true });
        try {
          const result = await api.createProject({ path, name: name?.trim() || undefined });
          await get().refreshProjects();
          set({ pickerOpen: false, creatingProject: false });
          await get().selectProject(result.project.id);
          if (result.job) {
            set({ analyzing: true });
            try {
              const job = await api.getJob(result.project.id);
              if (get().selectedProjectId === result.project.id) set({ job });
            } catch {
              // The SSE stream will fill in progress shortly.
            }
            get().pushToast({
              title: "Analyzing project",
              description: "Catlas is scanning the folder and building the graph.",
              variant: "info",
            });
          } else {
            get().pushToast({
              title: "Project ready",
              description: `${result.project.name} is already analyzed.`,
              variant: "success",
            });
          }
        } catch (error) {
          set({ creatingProject: false, fsError: errorMessage(error) });
          get().pushToast({
            title: "Could not add project",
            description: errorMessage(error),
            variant: "error",
          });
        }
      },

      toggleTheme: () => {
        const theme: Theme = get().theme === "dark" ? "light" : "dark";
        set({ theme });
        try {
          localStorage.setItem("code-atlas-theme", theme);
        } catch {
          // Storage can be unavailable; the in-memory theme still works.
        }
      },

      pushToast: (toast) => {
        const id = `toast_${Date.now()}_${toastSeq++}`;
        set((state) => ({ toasts: [...state.toasts, { ...toast, id }] }));
        window.setTimeout(() => {
          set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) }));
        }, 6000);
      },

      dismissToast: (id) =>
        set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) })),
    }),
    {
      name: "code-atlas-storage",
      partialize: (state) => ({
        theme: state.theme,
        selectedProjectId: state.selectedProjectId,
        view: state.view,
      }),
    },
  ),
);

// Keep a lightweight recovery snapshot. Graph payloads, analysis jobs and
// inspector details are intentionally re-fetched/reset instead of serialized.
useAtlasStore.subscribe((state) => {
  if (state.booted) writeSessionRecovery(state);
});

export function selectSelectedProject(state: AtlasState): Project | null {
  return state.projects.find((project) => project.id === state.selectedProjectId) ?? null;
}
