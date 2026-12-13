import {
  AlertTriangle,
  FolderOpen,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
} from "lucide-react";

import { formatNumber, shortPath } from "../lib/format";
import { selectSelectedProject, useAtlasStore } from "../store/useAtlasStore";
import { Badge, Button, Kbd, Spinner } from "./ui";

export function TopBar({
  sidebarCollapsed,
  inspectorExpanded,
  onToggleSidebar,
  onToggleInspector,
}: {
  /** Both toggles live beside Analyze and never move with pane state. */
  sidebarCollapsed: boolean;
  inspectorExpanded: boolean;
  onToggleSidebar: () => void;
  onToggleInspector: () => void;
}) {
  const project = useAtlasStore(selectSelectedProject);
  const analyzing = useAtlasStore((state) => state.analyzing);
  const theme = useAtlasStore((state) => state.theme);
  const toggleTheme = useAtlasStore((state) => state.toggleTheme);
  const openSearch = useAtlasStore((state) => state.openSearch);
  const openPicker = useAtlasStore((state) => state.openPicker);
  const analyze = useAtlasStore((state) => state.analyze);
  const backendError = useAtlasStore((state) => state.backendError);
  const isDesktop = Boolean(window.codeAtlasDesktop?.isDesktop);

  const stats = (project?.stats ?? {}) as Record<string, unknown>;
  const statNumber = (key: string): number | null => {
    const raw = stats[key];
    if (raw === null || raw === undefined || raw === "") return null;
    const value = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(value) ? value : null;
  };
  const files = statNumber("files_analyzed");
  const symbols = statNumber("symbols");
  const nodeCount = statNumber("node_count");
  const unresolved = statNumber("unresolved_calls");
  const projectStats: Array<{ label: string; value: number; warn?: boolean; title: string }> = [];
  if (files !== null) {
    projectStats.push({ label: "files", value: files, title: "Source files analyzed" });
  }
  if (symbols !== null) {
    projectStats.push({
      label: "symbols",
      value: symbols,
      title: "Functions, classes, and components found",
    });
  }
  if (nodeCount !== null) {
    projectStats.push({ label: "nodes", value: nodeCount, title: "Graph nodes" });
  }
  if (unresolved) {
    projectStats.push({
      label: "unresolved",
      value: unresolved,
      warn: true,
      title: "Dynamic calls that static analysis could not resolve",
    });
  }

  return (
    <header className="flex h-14 shrink-0 items-center gap-2.5 overflow-hidden border-b border-border bg-card/80 px-3 backdrop-blur">
      {!isDesktop ? (
        <>
          <div className="flex shrink-0 items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 ring-1 ring-primary/25">
              <img
                src="/brand/catlas-mark-dark.svg"
                alt=""
                className="hidden h-5 w-5 dark:block"
              />
              <img
                src="/brand/catlas-mark-light.svg"
                alt=""
                className="h-5 w-5 dark:hidden"
              />
            </span>
            <div className="whitespace-nowrap leading-tight">
              <div className="text-[0.875rem] font-semibold tracking-tight">Catlas</div>
              <div className="text-[0.5938rem] uppercase tracking-[0.18em] text-muted-foreground">
                static code map
              </div>
            </div>
          </div>

          <div className="mx-1 h-6 w-px shrink-0 bg-border" />
        </>
      ) : null}

      {project ? (
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => void openPicker()}
            className="group flex min-w-0 shrink-0 items-center gap-2 rounded-md border border-border bg-background/50 px-2.5 py-1 text-left transition-colors hover:border-primary/40 hover:bg-muted/60"
            title={`${project.root_path}\nClick to switch project`}
          >
            <span className="max-w-[220px] truncate text-[0.8125rem] font-medium">{project.name}</span>
            <FolderOpen
              size={12}
              className="shrink-0 text-muted-foreground opacity-60 group-hover:opacity-100"
            />
          </button>
          <div
            className="hidden min-w-0 items-center gap-2.5 whitespace-nowrap text-[0.6875rem] text-muted-foreground xl:flex"
            title={project.root_path}
          >
            <span className="min-w-0 max-w-[260px] truncate opacity-80">
              {shortPath(project.root_path, 3)}
            </span>
            {projectStats.length > 0 ? <span className="h-3 w-px shrink-0 bg-border" /> : null}
            {projectStats.map((stat) => (
              <span
                key={stat.label}
                className={stat.warn ? "inline-flex items-center gap-1 text-amber-500" : undefined}
                title={stat.title}
              >
                {stat.warn ? <AlertTriangle size={10} className="shrink-0" /> : null}
                <strong className="font-semibold text-foreground/90">{formatNumber(stat.value)}</strong>{" "}
                {stat.label}
              </span>
            ))}
          </div>
        </div>
      ) : !project ? (
        <div className="truncate text-[0.75rem] text-muted-foreground">No project selected</div>
      ) : null}

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {backendError ? (
          <Badge tone="danger" className="hidden sm:inline-flex">
            backend offline
          </Badge>
        ) : null}

        <Button
          variant="outline"
          size="icon"
          onClick={onToggleSidebar}
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!sidebarCollapsed}
          aria-keyshortcuts="Control+B"
          title={sidebarCollapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
        >
          {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </Button>
        <Button
          variant="outline"
          size="icon"
          onClick={onToggleInspector}
          aria-label={inspectorExpanded ? "Collapse inspector" : "Expand inspector"}
          aria-expanded={inspectorExpanded}
          aria-keyshortcuts="Control+Shift+B"
          title={
            inspectorExpanded ? "Collapse inspector (Ctrl+Shift+B)" : "Expand inspector (Ctrl+Shift+B)"
          }
        >
          {inspectorExpanded ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
        </Button>

        {project ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={analyzing}
            onClick={(event) => void analyze(event.shiftKey)}
            title="Incremental re-analysis. Shift-click for a full rebuild."
          >
            {analyzing ? <Spinner className="text-primary" /> : <RefreshCw size={13} />}
            {analyzing ? "Analyzing" : "Analyze"}
          </Button>
        ) : null}

        <Button
          variant="outline"
          size="sm"
          onClick={openSearch}
          disabled={!project}
          title="Search symbols"
          className="gap-2"
        >
          <Search size={13} />
          <span className="hidden lg:inline">Search</span>
          <span className="hidden md:inline-flex">
            <Kbd>Ctrl K</Kbd>
          </span>
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          aria-label="Toggle theme"
        >
          {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
        </Button>
      </div>

      {backendError ? (
        <div className="pointer-events-none absolute left-1/2 top-16 z-20 -translate-x-1/2">
          <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-card px-3 py-1.5 text-[0.6875rem] text-destructive shadow-lg">
            <ShieldCheck size={12} />
            {backendError}
          </div>
        </div>
      ) : null}
    </header>
  );
}
