import { Component, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";

import { GraphCanvas } from "./components/GraphCanvas";
import { Inspector } from "./components/Inspector";
import { ProjectPicker } from "./components/ProjectPicker";
import { SearchPalette } from "./components/SearchPalette";
import { Sidebar } from "./components/Sidebar";
import { JobStrip, Toasts } from "./components/Toasts";
import { TitleBar } from "./components/TitleBar";
import { TopBar } from "./components/TopBar";
import { WorkflowPanel } from "./components/WorkflowPanel";
import { Button } from "./components/ui";
import { createProject as apiCreateProject, eventsUrl, parseEvent } from "./lib/api";
import { parseCatlasLink, type CatlasLink } from "./lib/deepLink";
import { openSourceInEditor } from "./lib/host";
import {
  clampInspectorWidth,
  clampSidebarWidth,
  readWorkspaceLayout,
  workspaceLayoutStorageKey,
  writeWorkspaceLayout,
  type WorkspaceLayoutPrefs,
} from "./lib/workspaceLayout";
import { useAtlasStore } from "./store/useAtlasStore";

interface BoundaryState {
  error: Error | null;
}

class ErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Code Atlas UI error", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-screen items-center justify-center bg-background p-6 text-foreground">
          <div className="panel max-w-md p-6 text-center">
            <TriangleAlert size={22} className="mx-auto text-destructive" />
            <h1 className="mt-3 text-base font-semibold">The interface hit an error</h1>
            <p className="mt-1.5 break-words text-xs text-muted-foreground">
              {this.state.error.message}
            </p>
            <div className="mt-4 flex justify-center gap-2">
              <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
                Reload
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => this.setState({ error: null })}
              >
                Try again
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Per-project remembered panel widths/collapsed state. */
function useWorkspaceLayout(projectId: string | null) {
  const key = workspaceLayoutStorageKey(projectId);
  const [layout, setLayoutState] = useState<WorkspaceLayoutPrefs>(() => readWorkspaceLayout(key));
  const keyRef = useRef(key);

  useEffect(() => {
    if (keyRef.current === key) return;
    keyRef.current = key;
    setLayoutState(readWorkspaceLayout(key));
  }, [key]);

  useEffect(() => {
    if (keyRef.current !== key) return;
    writeWorkspaceLayout(key, layout);
  }, [key, layout]);

  return [layout, setLayoutState] as const;
}

function CollapsedSidebarRail() {
  return <aside className="w-[40px] shrink-0 border-r border-border bg-card/40" aria-hidden="true" />;
}

function CollapsedInspectorRail() {
  return <aside className="w-[40px] shrink-0 border-l border-border bg-card/40" aria-hidden="true" />;
}

function PaneSplitter({
  side,
  currentWidth,
  onWidth,
}: {
  side: "left" | "right";
  currentWidth: number;
  onWidth: (width: number) => void;
}) {
  const updateFromClientX = (clientX: number) => {
    if (side === "left") onWidth(clientX);
    else onWidth(window.innerWidth - clientX);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "left" ? "Resize sidebar" : "Resize inspector"}
      aria-valuenow={currentWidth}
      tabIndex={0}
      className="group relative z-20 -mx-px w-1 shrink-0 cursor-col-resize bg-border/30 transition-colors hover:bg-accent/50 focus-visible:bg-accent/50"
      onPointerDown={(event) => {
        event.preventDefault();
        const target = event.currentTarget;
        target.setPointerCapture(event.pointerId);
        const move = (moveEvent: PointerEvent) => updateFromClientX(moveEvent.clientX);
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const direction = event.key === "ArrowLeft" ? -1 : 1;
        onWidth(currentWidth + direction * (side === "left" ? 16 : -16));
      }}
    >
      <span className="absolute inset-y-0 -left-1 -right-1" />
    </div>
  );
}

function AtlasShell() {
  const booted = useAtlasStore((state) => state.booted);
  const loadingProjects = useAtlasStore((state) => state.loadingProjects);
  const backendError = useAtlasStore((state) => state.backendError);
  const theme = useAtlasStore((state) => state.theme);
  const selectedProjectId = useAtlasStore((state) => state.selectedProjectId);
  const analyzing = useAtlasStore((state) => state.analyzing);
  const graphFullscreen = useAtlasStore((state) => state.graphFullscreen);
  const selectedNodeId = useAtlasStore((state) => state.selectedNodeId);
  const selectedEdgeId = useAtlasStore((state) => state.selectedEdgeId);
  const [layout, setLayout] = useWorkspaceLayout(selectedProjectId);
  const [inspectorAutoExpanded, setInspectorAutoExpanded] = useState(false);

  const setSidebarWidth = (width: number) =>
    setLayout((current) => ({ ...current, sidebarWidth: clampSidebarWidth(width) }));
  const setInspectorWidth = (width: number) =>
    setLayout((current) => ({ ...current, inspectorWidth: clampInspectorWidth(width) }));

  useEffect(() => {
    void useAtlasStore.getState().bootstrap();
  }, []);

  // Keep the document class in sync with the persisted theme.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("theme-light", theme === "light");
    root.style.colorScheme = theme;
    void window.codeAtlasDesktop?.applyTheme?.(theme);
  }, [theme]);

  // Live analysis events for the active project.
  useEffect(() => {
    if (!selectedProjectId) return;
    const source = new EventSource(eventsUrl(selectedProjectId));
    source.onmessage = (message) => {
      const event = parseEvent(message.data);
      if (event) useAtlasStore.getState().applyEvent(event);
    };
    source.onerror = () => {
      // EventSource reconnects automatically; polling is the fallback.
    };
    return () => source.close();
  }, [selectedProjectId]);

  // Deep links (desktop catlas://): validated navigation only. Applying a
  // link may attach a new folder (analyze:false) and select/focus nodes, but
  // analysis itself always asks first.
  useEffect(() => {
    const bridge = window.codeAtlasDesktop;
    if (!bridge?.onDeepLink || !booted) return;
    const normalizeRoot = (value: string) =>
      value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const applyLink = async (raw: string) => {
      const link: CatlasLink | null = parseCatlasLink(raw);
      if (!link) return;
      const state = useAtlasStore.getState();
      let project =
        state.projects.find((candidate) => link.projectId && candidate.id === link.projectId) ??
        (link.project
          ? state.projects.find((candidate) => normalizeRoot(candidate.root_path) === normalizeRoot(link.project!))
          : undefined);
      try {
        if (!project && link.project) {
          const created = await apiCreateProject({ path: link.project, analyze: false });
          await state.refreshProjects();
          project = created.project;
        }
      } catch (error) {
        state.pushToast({
          title: "Could not open linked project",
          description: error instanceof Error ? error.message : String(error),
          variant: "error",
        });
        return;
      }
      if (!project) {
        state.pushToast({
          title: "Linked project not found",
          description: "This Catlas link does not match a known project on this machine.",
          variant: "info",
        });
        return;
      }
      if (state.selectedProjectId !== project.id) await state.selectProject(project.id);
      const fresh = useAtlasStore.getState();
      if (link.view) await fresh.setView(link.view);
      if (link.nodeId) {
        await fresh.focusOn(link.nodeId);
      } else if (link.file && link.line) {
        // No node target: open the linked source line in the user's editor.
        const separator = project.root_path.includes("\\") ? "\\" : "/";
        const absolute = `${project.root_path.replace(/[\\/]+$/, "")}${separator}${link.file}`;
        await openSourceInEditor(absolute, link.line);
      }
      if (link.action === "analyze") {
        const confirmed = window.confirm(
          `Start Catlas analysis for “${project.name}”? Files are read locally; nothing is uploaded or executed.`,
        );
        if (confirmed) void fresh.analyze();
      }
    };
    void bridge.takePendingDeepLink?.().then((pending) => {
      if (pending) void applyLink(pending);
    });
    return bridge.onDeepLink((url) => void applyLink(url));
  }, [booted]);

  // Poll the job endpoint while an analysis is in flight.
  useEffect(() => {
    if (!analyzing) return;
    const timer = window.setInterval(() => {
      void useAtlasStore.getState().refreshJob();
    }, 1400);
    return () => window.clearInterval(timer);
  }, [analyzing]);

  // Pick up an analysis that was already running when a project is opened.
  useEffect(() => {
    if (!booted || !selectedProjectId) return;
    void useAtlasStore.getState().refreshJob();
  }, [booted, selectedProjectId]);

  const inspectorOpen = Boolean(selectedNodeId || selectedEdgeId);
  // Fixed-edge toggles: rendered by the shell at the viewport edges in every
  // state, so their screen coordinates never move when a pane opens/closes.
  const inspectorExpanded =
    !layout.inspectorCollapsed && (inspectorOpen || inspectorAutoExpanded);
  const toggleSidebar = () =>
    setLayout((current) => ({ ...current, sidebarCollapsed: !current.sidebarCollapsed }));
  const toggleInspector = () => {
    if (inspectorExpanded) {
      if (inspectorOpen) {
        setLayout((current) => ({ ...current, inspectorCollapsed: true }));
      } else {
        setInspectorAutoExpanded(false);
      }
      return;
    }
    if (layout.inspectorCollapsed) {
      setLayout((current) => ({ ...current, inspectorCollapsed: false }));
    }
    setInspectorAutoExpanded(true);
  };
  useEffect(() => {
    if (inspectorOpen) setInspectorAutoExpanded(false);
  }, [inspectorOpen]);

  // Global shortcuts: Ctrl/Cmd+K search, Escape closes the topmost surface.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const state = useAtlasStore.getState();
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (state.searchOpen) state.closeSearch();
        else state.openSearch();
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing =
        target?.isContentEditable ||
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT";
      // Panel collapse/resizing helpers share one remembered layout per project.
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "b") {
        if (typing) return;
        event.preventDefault();
        setLayout((current) => ({ ...current, sidebarCollapsed: !current.sidebarCollapsed }));
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "b") {
        if (typing) return;
        event.preventDefault();
        setLayout((current) => ({ ...current, inspectorCollapsed: !current.inspectorCollapsed }));
        return;
      }
      if (event.key === "Escape") {
        if (state.searchOpen) state.closeSearch();
        else if (state.workflowOpen) state.closeWorkflow();
        else if (state.pickerOpen) state.closePicker();
        else if (state.selectedNodeId || state.selectedEdgeId) state.clearSelection();
        else if (state.graphFullscreen) state.toggleGraphFullscreen();
        return;
      }
      // Full-window graph: Ctrl/Cmd+Shift+F, ignored while typing in a field.
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "f") {
        if (!typing) {
          event.preventDefault();
          state.toggleGraphFullscreen();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!booted && (loadingProjects || !backendError)) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-background text-foreground">
        <div className="catlas-splash-ring">
          <img
            src="/brand/catlas-mark-responsive.svg"
            alt=""
            className="catlas-splash-logo h-16 w-16 object-contain"
            draggable={false}
          />
        </div>
        <div className="text-center">
          <p className="text-sm font-semibold tracking-tight">Catlas</p>
          <p className="mt-1 text-xs text-muted-foreground">Starting local analysis engine…</p>
        </div>
        <div className="catlas-splash-bar" aria-hidden="true">
          <span />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
      <TitleBar />
      {!graphFullscreen ? (
        <TopBar
          sidebarCollapsed={layout.sidebarCollapsed}
          inspectorExpanded={inspectorExpanded}
          onToggleSidebar={toggleSidebar}
          onToggleInspector={toggleInspector}
        />
      ) : null}
      <JobStrip />
      <div className="flex min-h-0 flex-1">
        {!graphFullscreen ? (
          layout.sidebarCollapsed ? (
            <CollapsedSidebarRail />
          ) : (
            <>
              <Sidebar width={layout.sidebarWidth} />
              <PaneSplitter
                side="left"
                currentWidth={layout.sidebarWidth}
                onWidth={setSidebarWidth}
              />
            </>
          )
        ) : null}
        <main className="relative min-w-0 flex-1">
          <GraphCanvas />
          {graphFullscreen ? <Inspector overlay /> : null}
        </main>
        {!graphFullscreen ? (
          inspectorOpen && !layout.inspectorCollapsed ? (
            <>
              <PaneSplitter
                side="right"
                currentWidth={layout.inspectorWidth}
                onWidth={setInspectorWidth}
              />
              <Inspector width={layout.inspectorWidth} />
            </>
          ) : layout.inspectorCollapsed ? (
            <CollapsedInspectorRail />
          ) : inspectorAutoExpanded ? (
            <>
              <PaneSplitter
                side="right"
                currentWidth={layout.inspectorWidth}
                onWidth={setInspectorWidth}
              />
              <Inspector width={layout.inspectorWidth} />
            </>
          ) : (
            <CollapsedInspectorRail />
          )
        ) : null}
      </div>
      <ProjectPicker />
      <SearchPalette />
      <WorkflowPanel />
      <Toasts />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AtlasShell />
    </ErrorBoundary>
  );
}
