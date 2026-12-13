import { Crosshair, Loader2, X } from "lucide-react";

import type { GraphNode } from "../lib/types";
import { cn } from "../lib/utils";
import { nodeVisual } from "../lib/visuals";
import { useAtlasStore } from "../store/useAtlasStore";
import { Badge, Button, Divider } from "./ui";

export function WorkflowPanel() {
  const open = useAtlasStore((state) => state.workflowOpen);
  const workflow = useAtlasStore((state) => state.activeWorkflow);
  const loading = useAtlasStore((state) => state.workflowLoading);
  const closeWorkflow = useAtlasStore((state) => state.closeWorkflow);
  const graph = useAtlasStore((state) => state.graph);
  const selectNode = useAtlasStore((state) => state.selectNode);
  const focusOn = useAtlasStore((state) => state.focusOn);

  if (!open) return null;

  const nodeMap = new Map<string, GraphNode>((graph?.nodes ?? []).map((node) => [node.id, node]));

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-background/50 backdrop-blur-[1px]" onClick={closeWorkflow}>
      <div
        className="flex h-full w-full max-w-[440px] flex-col border-l border-border bg-card shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-[0.8125rem] font-semibold">
                {workflow?.title ?? "Walkthrough"}
              </span>
              {workflow ? <Badge tone="accent">{workflow.steps.length} steps</Badge> : null}
            </div>
            <p className="mt-0.5 text-[0.6563rem] leading-snug text-muted-foreground">
              {workflow?.summary ?? "Loading a guided, evidence-backed path…"}
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={closeWorkflow} aria-label="Close walkthrough">
            <X size={16} />
          </Button>
        </div>

        <div className="subtle-scroll flex-1 overflow-y-auto px-4 py-3">
          {loading || !workflow ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
              <Loader2 size={14} className="animate-spin text-primary" /> Building walkthrough…
            </div>
          ) : (
            <ol className="flex flex-col gap-3">
              {workflow.steps.map((step, index) => {
                const limitation = step.kind === "limitation";
                const firstNode = step.node_ids[0];
                return (
                  <li
                    key={`${step.title}-${index}`}
                    className={cn(
                      "relative rounded-md border p-2.5",
                      limitation
                        ? "border-warning/30 bg-warning/5"
                        : "border-border/80 bg-background/30",
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[0.625rem] font-semibold",
                          limitation
                            ? "bg-warning/15 text-warning"
                            : "bg-primary/15 text-primary",
                        )}
                      >
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[0.7188rem] font-medium">
                        {step.title}
                      </span>
                      {limitation ? <Badge tone="warning">limit</Badge> : null}
                      {firstNode ? (
                        <button
                          type="button"
                          onClick={() => {
                            void selectNode(firstNode);
                            void focusOn(firstNode);
                          }}
                          className="shrink-0 rounded-sm p-1 text-muted-foreground hover:bg-primary/10 hover:text-primary"
                          title="Focus this step in the graph"
                        >
                          <Crosshair size={12} />
                        </button>
                      ) : null}
                    </div>
                    <p className="mt-1.5 pl-7 text-[0.6563rem] leading-relaxed text-muted-foreground">
                      {step.description}
                    </p>
                    {step.node_ids.length > 0 ? (
                      <div className="mt-1.5 flex flex-wrap gap-1 pl-7">
                        {step.node_ids.map((nodeId) => {
                          const node = nodeMap.get(nodeId);
                          const visual = node ? nodeVisual(node.type) : null;
                          return (
                            <button
                              key={nodeId}
                              type="button"
                              onClick={() => void selectNode(nodeId)}
                              className="inline-flex items-center gap-1 rounded-sm border border-border bg-card px-1.5 py-0.5 text-[0.5938rem] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                              title={node?.qualified_name ?? nodeId}
                            >
                              {visual ? (
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: visual.color }}
                                />
                              ) : null}
                              {node?.name ?? nodeId.slice(2, 8)}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <div className="shrink-0 border-t border-border px-4 py-3">
          <Divider className="mb-2" />
          {workflow?.notes.map((note, index) => (
            <p key={index} className="text-[0.625rem] leading-snug text-muted-foreground">
              {note}
            </p>
          ))}
          {!workflow?.notes.length ? (
            <p className="text-[0.625rem] leading-snug text-muted-foreground">
              Derived from verified static edges. Execution order is not guaranteed.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
