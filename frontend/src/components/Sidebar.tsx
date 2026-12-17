import {
  ArrowLeftRight,
  Boxes,
  Compass,
  Eye,
  EyeOff,
  FolderTree,
  GitBranch,
  Package,
  Route,
  Workflow as WorkflowIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { GraphView } from "../lib/types";
import { cn } from "../lib/utils";
import { VIEW_OPTIONS } from "../lib/visuals";
import { selectSelectedProject, useAtlasStore } from "../store/useAtlasStore";
import { Button, SectionLabel, Spinner } from "./ui";

const VIEW_ICONS: Record<string, LucideIcon> = {
  architecture: Boxes,
  files: FolderTree,
  callgraph: GitBranch,
  dataflow: ArrowLeftRight,
  dependencies: Package,
  execution: Route,
};

export function Sidebar({ width = 278 }: { width?: number }) {
  const project = useAtlasStore(selectSelectedProject);
  const view = useAtlasStore((state) => state.view);
  const setView = useAtlasStore((state) => state.setView);
  const workflows = useAtlasStore((state) => state.workflows);
  const openWorkflow = useAtlasStore((state) => state.openWorkflow);
  const analyze = useAtlasStore((state) => state.analyze);
  const setWatcher = useAtlasStore((state) => state.setWatcher);
  const analyzing = useAtlasStore((state) => state.analyzing);

  const views = (project?.capabilities?.views ?? {}) as Record<string, boolean>;

  return (
    <aside
      className="relative flex shrink-0 flex-col border-r border-border bg-card/40"
      style={{ width }}
    >
      <div className="subtle-scroll flex-1 overflow-y-auto px-3 py-3">
        {/* Views */}
        <div>
          <SectionLabel className="mb-1.5">Views</SectionLabel>
          <div className="flex flex-col gap-0.5">
            {VIEW_OPTIONS.map((option) => {
              const Icon = VIEW_ICONS[option.id] ?? Compass;
              const active = view === option.id;
              const available = views[option.id] !== false;
              return (
                <button
                  key={option.id}
                  type="button"
                  disabled={!available}
                  onClick={() => void setView(option.id as GraphView)}
                  className={cn(
                    "group flex items-center gap-2.5 rounded-sm px-2 py-1.5 text-left transition-colors",
                    active
                      ? "bg-accent/10 text-foreground ring-1 ring-inset ring-accent/25"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    !available && "cursor-not-allowed opacity-40",
                  )}
                  title={available ? option.hint : "Not available for this project"}
                >
                  <Icon
                    size={14}
                    className={cn("shrink-0", active ? "text-accent" : "opacity-70")}
                  />
                  <span className="block truncate text-[0.75rem] font-medium leading-tight">
                    {option.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Workflows */}
        <div className="mt-4">
          <SectionLabel className="mb-1.5">Walkthroughs</SectionLabel>
          {workflows.length === 0 ? (
            <div className="rounded-sm border border-dashed border-border px-2.5 py-2 text-[0.6563rem] text-muted-foreground">
              Walkthroughs appear after analysis.
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {workflows.slice(0, 6).map((workflow) => (
                <button
                  key={workflow.id}
                  type="button"
                  onClick={() => void openWorkflow(workflow.id)}
                  className="flex items-start gap-2 rounded-sm px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                >
                  <WorkflowIcon size={12} className="mt-0.5 shrink-0 text-accent/80" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.7188rem] font-medium text-foreground/90">
                      {workflow.title}
                    </span>
                    <span className="block text-[0.5938rem] uppercase tracking-wide opacity-70">
                      {workflow.step_count} steps
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="shrink-0 border-t border-border px-3 py-2.5">
        {project ? (
          <>
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              disabled={analyzing}
              onClick={() => void analyze(false)}
            >
              {analyzing ? <Spinner /> : <WorkflowIcon size={12} />}
              {analyzing ? "Re-analyzing…" : "Re-analyze project"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className={cn("mt-1 w-full", project.watcher_enabled && "text-primary")}
              onClick={() => void setWatcher(!project.watcher_enabled)}
            >
              {project.watcher_enabled ? <Eye size={12} /> : <EyeOff size={12} />}
              {project.watcher_enabled ? "Watching files" : "Watch for changes"}
            </Button>
          </>
        ) : null}
      </div>
    </aside>
  );
}
