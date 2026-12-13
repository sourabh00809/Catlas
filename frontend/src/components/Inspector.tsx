import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Braces,
  Code2,
  Copy,
  Crosshair,
  FileCode2,
  Loader2,
  MessageSquareText,
  Pin,
  ShieldCheck,
  X,
} from "lucide-react";

import * as api from "../lib/api";
import {
  edgeTypeLabel,
  lineLabel,
  shortPath,
  titleCase,
} from "../lib/format";
import { highlightLines, languageFromPath } from "../lib/highlight";
import type {
  AIExplanationResponse,
  EdgeDetail,
  Evidence,
  FileContent,
  GraphNode,
  NodeDetail,
  RelationSummary,
} from "../lib/types";
import { cn } from "../lib/utils";
import { nodeVisual } from "../lib/visuals";
import { useAtlasStore } from "../store/useAtlasStore";
import { HighlightedCode } from "./HighlightedCode";
import { Badge, Button, Divider, SectionLabel, Spinner } from "./ui";

const SKIP_PROPERTIES = new Set([
  "unresolved_calls",
  "member_file_ids",
  "files",
  "dependencies",
  "manifests",
  "frameworks",
  "node_types",
  "edge_types",
  "analysis_errors",
  "warnings",
]);

const EDGE_TONES: Record<string, "default" | "primary" | "success" | "warning" | "accent" | "danger"> = {
  CALLS: "primary",
  IMPORTS: "accent",
  READS_FROM: "success",
  WRITES_TO: "warning",
  REQUESTS: "warning",
  HANDLES: "accent",
  TESTS: "success",
  EXTENDS: "accent",
  IMPLEMENTS: "accent",
  CONTAINS: "default",
  USES: "default",
};

function summarize(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) {
    if (value.length === 0) return "—";
    if (typeof value[0] === "object" && value[0] !== null) return `${value.length} items`;
    const joined = value.slice(0, 6).map(String).join(", ");
    return value.length > 6 ? `${joined}…` : joined;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.name === "string") return record.name;
    const keys = Object.keys(record);
    return keys.length ? keys.slice(0, 4).join(", ") : "—";
  }
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

/**
 * Restores the scroll offset recorded when the user drilled into a related item.
 * A fresh item always starts at the top of its panel.
 */
function useInspectorScrollRestore(kind: "node" | "edge", id: string) {
  const restore = useAtlasStore((state) => state.inspectorScrollRestore);
  const consume = useAtlasStore((state) => state.consumeInspectorScrollRestore);
  const ref = useRef<HTMLDivElement>(null);

  // A newly opened item always starts at the top; only an explicit back
  // navigation restores a recorded offset.
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [id]);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (restore && restore.kind === kind && restore.id === id) {
      const frame = requestAnimationFrame(() => {
        element.scrollTop = restore.scrollTop;
        consume();
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [restore, kind, id, consume]);

  return ref;
}


function absoluteEditorPath(root: string | null, sourcePath: string): string {
  if (
    /^[a-zA-Z]:[\\/]/.test(sourcePath) ||
    sourcePath.startsWith("/") ||
    sourcePath.startsWith("\\\\")
  ) {
    return sourcePath;
  }
  if (!root) return sourcePath;
  const separator = root.includes("\\") ? "\\" : "/";
  return `${root.replace(/[\\/]+$/, "")}${separator}${sourcePath.replace(/^[\\/]+/, "")}`;
}

function SourceDialog({
  target,
  onClose,
}: {
  target: { path: string; start?: number | null; end?: number | null };
  onClose: () => void;
}) {
  const projectId = useAtlasStore((state) => state.selectedProjectId);
  const projectRoot = useAtlasStore(
    (state) => state.projects.find((project) => project.id === state.selectedProjectId)?.root_path ?? null,
  );
  const [content, setContent] = useState<FileContent | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) return;
    let active = true;
    setContent(null);
    setError(null);
    api
      .getFile(projectId, target.path, {
        start: target.start ?? undefined,
        end: target.end ?? undefined,
      })
      .then((result) => {
        if (active) setContent(result);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [projectId, target.path, target.start, target.end]);

  const lines = content ? content.content.split("\n") : [];
  const language = content ? languageFromPath(content.path, content.language) : null;
  const highlighted = useMemo(
    () => (content ? highlightLines(content.content, language) : []),
    [content, language],
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-6 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="panel flex max-h-[80vh] w-full max-w-3xl flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
          <FileCode2 size={14} className="text-primary" />
          <span className="truncate font-mono text-[0.7188rem]">{target.path}</span>
          {content ? (
            <span className="ml-auto shrink-0 text-[0.625rem] text-muted-foreground">
              lines {content.start_line}–{content.end_line} of {content.total_lines}
            </span>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            disabled={!content}
            aria-label="Copy source snippet"
            title="Copy source snippet"
            onClick={() => void navigator.clipboard?.writeText(content?.content ?? "").catch(() => undefined)}
          >
            <Copy size={14} />
          </Button>
          {window.codeAtlasDesktop?.openInEditor ? (
            <Button
              variant="ghost"
              size="icon"
              disabled={!content}
              aria-label="Open source in editor"
              title="Open in editor"
              onClick={() => {
                const line = content?.start_line ?? target.start ?? 1;
                void window.codeAtlasDesktop?.openInEditor?.(absoluteEditorPath(projectRoot, target.path), line);
              }}
            >
              <Code2 size={14} />
            </Button>
          ) : null}
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close source">
            <X size={15} />
          </Button>
        </div>
        <div className="subtle-scroll flex-1 overflow-auto bg-background/60">
          {error ? (
            <div className="p-4 text-xs text-destructive">{error}</div>
          ) : !content ? (
            <div className="flex items-center gap-2 p-4 text-xs text-muted-foreground">
              <Loader2 size={13} className="animate-spin" /> Loading source…
            </div>
          ) : (
            <pre className="min-w-full p-3 font-mono text-[0.6875rem] leading-relaxed">
              {lines.map((_line, index) => (
                <div key={index} className="flex">
                  <span className="w-10 shrink-0 select-none pr-3 text-right text-muted-foreground/50">
                    {content.start_line + index}
                  </span>
                  <code
                    className="hljs whitespace-pre-wrap break-words"
                    dangerouslySetInnerHTML={{ __html: highlighted[index] ?? " " }}
                  />
                </div>
              ))}
            </pre>
          )}
        </div>
        {content && (content.truncated || content.redactions > 0) ? (
          <div className="flex items-center gap-2 border-t border-border px-4 py-1.5 text-[0.625rem] text-muted-foreground">
            {content.truncated ? <Badge tone="warning">truncated</Badge> : null}
            {content.redactions > 0 ? <Badge tone="accent">{content.redactions} redacted</Badge> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function EvidenceList({
  evidence,
  onOpenSource,
  allowSource = true,
}: {
  evidence: Evidence[];
  onOpenSource: (target: { path: string; start?: number | null; end?: number | null }) => void;
  allowSource?: boolean;
}) {
  if (evidence.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border px-2.5 py-2 text-[0.6563rem] text-muted-foreground">
        No evidence snippet stored for this item.
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      {evidence.map((item) => (
        <div key={item.id} className="rounded-md border border-border/80 bg-background/40 p-2">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[0.625rem] text-muted-foreground">{titleCase(item.kind)}</span>
            {item.file_path && allowSource ? (
              <button
                type="button"
                onClick={() =>
                  onOpenSource({ path: item.file_path!, start: item.start_line, end: item.end_line })
                }
                className="ml-auto shrink-0 font-mono text-[0.5938rem] text-primary hover:underline"
                title="Open source"
              >
                {lineLabel(item.file_path, item.start_line)}
              </button>
            ) : null}
          </div>
          {item.snippet ? (
            <HighlightedCode
              code={item.snippet}
              path={item.file_path}
              className="mt-1.5 max-h-32 !p-2 !text-[0.6563rem]"
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}

function RelationGroup({
  title,
  direction,
  relations,
  onSelect,
}: {
  title: string;
  direction: "in" | "out";
  relations: RelationSummary[];
  onSelect: (nodeId: string) => void;
}) {
  const Icon = direction === "in" ? ArrowDownLeft : ArrowUpRight;
  return (
    <div>
      <div className="mb-1 flex items-center gap-1.5">
        <Icon size={11} className="text-muted-foreground" />
        <SectionLabel>
          {title} ({relations.length})
        </SectionLabel>
      </div>
      {relations.length === 0 ? (
        <div className="rounded-md border border-dashed border-border px-2.5 py-1.5 text-[0.625rem] text-muted-foreground">
          None
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {relations.map((relation) => {
            const other = relation.node;
            const visual = other ? nodeVisual(other.type) : null;
            return (
              <button
                key={relation.edge.id}
                type="button"
                onClick={() => (other ? onSelect(other.id) : undefined)}
                className="flex items-center gap-1.5 rounded-md border border-border/70 bg-background/30 px-2 py-1 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
              >
                <Badge tone={EDGE_TONES[relation.edge.type] ?? "default"}>
                  {edgeTypeLabel(relation.edge.type)}
                </Badge>
                <span
                  className="truncate text-[0.6875rem] font-medium"
                  style={visual ? { color: visual.color } : undefined}
                >
                  {other?.name ?? relation.edge.source_id}
                </span>
                <span className="ml-auto shrink-0 text-[0.5625rem] uppercase tracking-wide text-muted-foreground">
                  {other?.type ?? "node"}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PropertyFacts({ node }: { node: GraphNode }) {
  const entries = useMemo(
    () =>
      Object.entries(node.properties ?? {}).filter(
        ([key, value]) =>
          !SKIP_PROPERTIES.has(key) &&
          value !== null &&
          value !== undefined &&
          value !== "" &&
          !(Array.isArray(value) && value.length === 0),
      ),
    [node.properties],
  );

  const params = Array.isArray(node.properties?.params)
    ? (node.properties.params as Array<Record<string, unknown>>)
    : [];

  if (entries.length === 0) return null;

  return (
    <div>
      <SectionLabel className="mb-1">Facts</SectionLabel>
      <div className="flex flex-col gap-0.5">
        {params.length > 0 ? (
          <div className="rounded-md border border-border/70 bg-background/30 px-2 py-1.5">
            <div className="text-[0.5625rem] uppercase tracking-wide text-muted-foreground">parameters</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {params.map((param, index) => (
                <code
                  key={index}
                  className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[0.625rem] text-foreground/90"
                  title={String(param.default ?? "")}
                >
                  {String(param.name ?? "arg")}
                  {param.annotation ? `: ${String(param.annotation)}` : ""}
                </code>
              ))}
            </div>
          </div>
        ) : null}
        {entries
          .filter(([key]) => key !== "params")
          .slice(0, 10)
          .map(([key, value]) => (
            <div key={key} className="flex items-start justify-between gap-2 px-1 py-0.5 text-[0.6563rem]">
              <span className="shrink-0 text-muted-foreground">{titleCase(key)}</span>
              <span className="truncate text-right font-mono text-foreground/85" title={summarize(value)}>
                {summarize(value)}
              </span>
            </div>
          ))}
      </div>
    </div>
  );
}

function NodePanel({
  detail,
  onClose,
}: {
  detail: NodeDetail;
  onClose: () => void;
}) {
  const projectId = useAtlasStore((state) => state.selectedProjectId);
  const aiSettings = useAtlasStore((state) => state.aiSettings);
  const focusOn = useAtlasStore((state) => state.focusOn);
  const selectNode = useAtlasStore((state) => state.selectNode);
  const pinnedInspector = useAtlasStore((state) => state.pinnedInspector);
  const pinInspector = useAtlasStore((state) => state.pinInspector);
  const unpinInspector = useAtlasStore((state) => state.unpinInspector);
  const pushToast = useAtlasStore((state) => state.pushToast);
  const [source, setSource] = useState<{ path: string; start?: number | null; end?: number | null } | null>(
    null,
  );
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<AIExplanationResponse | null>(null);

  const node = detail.node;
  const visual = nodeVisual(node.type);
  const Icon = visual.icon;
  const isContainer = node.type === "Project" || node.type === "Directory" || node.type === "Module";
  const canOpenSource = Boolean(node.file_path) && !isContainer;
  const isPinned = pinnedInspector?.kind === "node" && pinnedInspector.id === node.id;
  const scrollRef = useInspectorScrollRestore("node", node.id);
  const openRelated = (id: string) =>
    void selectNode(id, { keepHistory: true, scrollTop: scrollRef.current?.scrollTop ?? 0 });

  const runExplain = async () => {
    if (!projectId) return;
    setAiBusy(true);
    try {
      const result = await api.explainSubject(projectId, {
        subject_type: "node",
        subject_id: node.id,
      });
      setAiResult(result);
    } catch (error) {
      pushToast({
        title: "AI explanation unavailable",
        description: error instanceof Error ? error.message : String(error),
        variant: "error",
      });
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <>
      <div className="border-b border-border px-3 py-2.5">
        <div className="flex items-start gap-2">
          <span
            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
            style={{ backgroundColor: `${visual.color}1f`, color: visual.color }}
          >
            <Icon size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[0.8438rem] font-semibold" title={node.name}>
                {node.name}
              </span>
            </div>
            <div className="mt-0.5 truncate font-mono text-[0.625rem] text-muted-foreground" title={node.qualified_name}>
              {node.qualified_name || node.type}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => (isPinned ? unpinInspector() : pinInspector())}
            aria-label={isPinned ? "Unpin this item" : "Pin this item"}
            title={
              isPinned
                ? "Unpin: stop keeping this item beside the inspector"
                : "Pin: keep this item beside the inspector while you open others"
            }
          >
            <Pin size={15} className={isPinned ? "text-accent" : undefined} />
          </Button>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close inspector">
            <X size={15} />
          </Button>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Badge tone="primary">{node.type}</Badge>
        </div>
      </div>

      <div ref={scrollRef} className="subtle-scroll flex-1 overflow-y-auto px-3 py-3">
        <div className="flex flex-col gap-4">
          {node.description ? (
            <p className="text-[0.7188rem] leading-relaxed text-muted-foreground">{node.description}</p>
          ) : null}

          <div className="flex flex-wrap gap-1.5">
            {canOpenSource ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setSource({ path: node.file_path!, start: node.start_line, end: node.end_line })
                }
              >
                <Code2 size={12} />
                Open source
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => void focusOn(node.id)}>
              <Crosshair size={12} />
              Focus in graph
            </Button>
          </div>

          {node.file_path ? (
            <div className="rounded-md border border-border/70 bg-background/30 px-2 py-1.5">
              <div className="flex items-center gap-1.5 text-[0.625rem] text-muted-foreground">
                <FileCode2 size={11} />
                <span className="truncate font-mono" title={node.file_path}>
                  {shortPath(node.file_path, 4)}
                </span>
                {node.start_line ? (
                  <span className="ml-auto shrink-0 font-mono">:{node.start_line}</span>
                ) : null}
              </div>
            </div>
          ) : null}

          <PropertyFacts node={node} />

          {detail.source?.snippet ? (
            <div>
              <SectionLabel className="mb-1">Source snippet</SectionLabel>
              <HighlightedCode
                code={detail.source.snippet}
                path={detail.source.file_path}
                className="max-h-40"
              />
            </div>
          ) : null}

          <div>
            <SectionLabel className="mb-1">Evidence</SectionLabel>
            <EvidenceList
              evidence={detail.evidence}
              onOpenSource={setSource}
              allowSource={!isContainer}
            />
          </div>

          <Divider />

          <RelationGroup
            title="Incoming"
            direction="in"
            relations={detail.incoming}
            onSelect={openRelated}
          />
          <RelationGroup
            title="Outgoing"
            direction="out"
            relations={detail.outgoing}
            onSelect={openRelated}
          />

          {detail.notes.length > 0 ? (
            <div>
              <SectionLabel className="mb-1">Notes</SectionLabel>
              <ul className="flex flex-col gap-1 text-[0.6563rem] leading-snug text-muted-foreground">
                {detail.notes.map((note, index) => (
                  <li key={index} className="flex gap-1.5">
                    <span className="text-primary">•</span>
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <Divider />

          <div>
            <div className="mb-1 flex items-center gap-1.5">
              <MessageSquareText size={11} className="text-accent" />
              <SectionLabel>AI explanation</SectionLabel>
            </div>
            {aiResult ? (
              <div className="rounded-md border border-accent/25 bg-accent/5 p-2.5 text-[0.6875rem] leading-relaxed">
                <p className="font-medium">{aiResult.explanation.title}</p>
                <p className="mt-1 text-muted-foreground">{aiResult.explanation.summary}</p>
                {aiResult.explanation.how_it_works.length > 0 ? (
                  <ul className="mt-2 flex flex-col gap-1 text-muted-foreground">
                    {aiResult.explanation.how_it_works.map((step, index) => (
                      <li key={index} className="flex gap-1.5">
                        <span className="text-accent">→</span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-2 flex items-center gap-1 text-[0.5938rem] uppercase tracking-wide text-muted-foreground/70">
                  <Bot size={9} />
                  {aiResult.provider}/{aiResult.model} {aiResult.cached ? "· cached" : ""}
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-border/70 bg-background/30 p-2.5">
                <p className="text-[0.6563rem] leading-snug text-muted-foreground">
                  Optional. Sends a redacted, size-limited evidence bundle to the configured
                  provider. Disabled by default.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  disabled={!aiSettings?.enabled || aiBusy}
                  onClick={() => void runExplain()}
                  title={
                    aiSettings?.enabled
                      ? "Generate a grounded explanation"
                      : "Enable AI in the backend settings first"
                  }
                >
                  {aiBusy ? <Spinner /> : <Bot size={12} />}
                  {aiSettings?.enabled ? "Explain this node" : "AI disabled"}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      {source ? <SourceDialog target={source} onClose={() => setSource(null)} /> : null}
    </>
  );
}

function EdgePanel({ detail, onClose }: { detail: EdgeDetail; onClose: () => void }) {
  const selectNode = useAtlasStore((state) => state.selectNode);
  const focusOn = useAtlasStore((state) => state.focusOn);
  const pinnedInspector = useAtlasStore((state) => state.pinnedInspector);
  const pinInspector = useAtlasStore((state) => state.pinInspector);
  const unpinInspector = useAtlasStore((state) => state.unpinInspector);
  const [source, setSource] = useState<{ path: string; start?: number | null; end?: number | null } | null>(
    null,
  );
  const edge = detail.edge;
  const sourceNode = detail.source;
  const targetNode = detail.target;
  const sourceVisual = sourceNode ? nodeVisual(sourceNode.type) : null;
  const targetVisual = targetNode ? nodeVisual(targetNode.type) : null;
  const isPinned = pinnedInspector?.kind === "edge" && pinnedInspector.id === edge.id;
  const scrollRef = useInspectorScrollRestore("edge", edge.id);
  const openRelated = (id: string) =>
    void selectNode(id, { keepHistory: true, scrollTop: scrollRef.current?.scrollTop ?? 0 });

  return (
    <>
      <div className="border-b border-border px-3 py-2.5">
        <div className="flex items-start gap-2">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
            <Braces size={15} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[0.8125rem] font-semibold">
                {edgeTypeLabel(edge.type)} relationship
              </span>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => (isPinned ? unpinInspector() : pinInspector())}
            aria-label={isPinned ? "Unpin this relationship" : "Pin this relationship"}
            title={
              isPinned
                ? "Unpin: stop keeping this relationship beside the inspector"
                : "Pin: keep this relationship beside the inspector while you open others"
            }
          >
            <Pin size={15} className={isPinned ? "text-accent" : undefined} />
          </Button>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close inspector">
            <X size={15} />
          </Button>
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          <Badge tone={EDGE_TONES[edge.type] ?? "default"}>{edgeTypeLabel(edge.type)}</Badge>
          {edge.label ? <span className="truncate text-[0.625rem] text-muted-foreground">{edge.label}</span> : null}
        </div>
      </div>

      <div ref={scrollRef} className="subtle-scroll flex-1 overflow-y-auto px-3 py-3">
        <div className="flex flex-col gap-4">
          {/* Endpoints */}
          <div className="flex flex-col gap-1">
            <SectionLabel className="mb-1">Connects</SectionLabel>
            <button
              type="button"
              onClick={() => (sourceNode ? openRelated(sourceNode.id) : undefined)}
              className="flex items-center gap-2 rounded-md border border-border/70 bg-background/30 px-2 py-1.5 text-left hover:border-primary/40"
            >
              <span className="text-[0.5625rem] uppercase tracking-wide text-muted-foreground">from</span>
              <span
                className="truncate text-[0.7188rem] font-medium"
                style={sourceVisual ? { color: sourceVisual.color } : undefined}
              >
                {sourceNode?.name ?? edge.source_id}
              </span>
              <span className="ml-auto shrink-0 text-[0.5625rem] uppercase text-muted-foreground">
                {sourceNode?.type ?? ""}
              </span>
            </button>
            <button
              type="button"
              onClick={() => (targetNode ? openRelated(targetNode.id) : undefined)}
              className="flex items-center gap-2 rounded-md border border-border/70 bg-background/30 px-2 py-1.5 text-left hover:border-primary/40"
            >
              <span className="text-[0.5625rem] uppercase tracking-wide text-muted-foreground">to</span>
              <span
                className="truncate text-[0.7188rem] font-medium"
                style={targetVisual ? { color: targetVisual.color } : undefined}
              >
                {targetNode?.name ?? edge.target_id}
              </span>
              <span className="ml-auto shrink-0 text-[0.5625rem] uppercase text-muted-foreground">
                {targetNode?.type ?? ""}
              </span>
            </button>
          </div>

          {detail.explanation ? (
            <div className="rounded-md border border-border/70 bg-background/30 p-2.5 text-[0.6875rem] leading-relaxed text-muted-foreground">
              {detail.explanation}
            </div>
          ) : null}

          <div>
            <SectionLabel className="mb-1">Evidence</SectionLabel>
            <EvidenceList evidence={detail.evidence} onOpenSource={setSource} />
          </div>

          {detail.notes.length > 0 ? (
            <div>
              <SectionLabel className="mb-1">Notes</SectionLabel>
              <ul className="flex flex-col gap-1 text-[0.6563rem] leading-snug text-muted-foreground">
                {detail.notes.map((note, index) => (
                  <li key={index} className="flex gap-1.5">
                    <span className="text-primary">•</span>
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-1.5">
            {sourceNode ? (
              <Button variant="outline" size="sm" onClick={() => void focusOn(sourceNode.id)}>
                <Crosshair size={12} /> Focus {sourceNode.name}
              </Button>
            ) : null}
            {targetNode ? (
              <Button variant="outline" size="sm" onClick={() => void focusOn(targetNode.id)}>
                <Crosshair size={12} /> Focus {targetNode.name}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {source ? <SourceDialog target={source} onClose={() => setSource(null)} /> : null}
    </>
  );
}

export function Inspector({
  overlay = false,
  width = 340,
}: {
  overlay?: boolean;
  width?: number;
}) {
  const selectedNodeId = useAtlasStore((state) => state.selectedNodeId);
  const selectedEdgeId = useAtlasStore((state) => state.selectedEdgeId);
  const nodeDetail = useAtlasStore((state) => state.nodeDetail);
  const edgeDetail = useAtlasStore((state) => state.edgeDetail);
  const detailLoading = useAtlasStore((state) => state.detailLoading);
  const clearSelection = useAtlasStore((state) => state.clearSelection);
  const inspectorHistory = useAtlasStore((state) => state.inspectorHistory);
  const goBackInspector = useAtlasStore((state) => state.goBackInspector);
  const pinnedInspector = useAtlasStore((state) => state.pinnedInspector);
  const selectPinned = useAtlasStore((state) => state.selectPinned);
  const unpinInspector = useAtlasStore((state) => state.unpinInspector);

  const previous = inspectorHistory[inspectorHistory.length - 1] ?? null;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && event.key === "ArrowLeft" && inspectorHistory.length > 0) {
        event.preventDefault();
        void goBackInspector();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectorHistory.length, goBackInspector]);

  const open = Boolean(selectedNodeId || selectedEdgeId);

  if (!open) {
    if (overlay) return null;
    return (
      <aside
        className="flex shrink-0 flex-col border-l border-border bg-card/40"
        style={{ width }}
      >
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <ShieldCheck size={18} />
          </div>
          <p className="mt-3 text-[0.75rem] font-medium">Evidence inspector</p>
          <p className="mt-1 text-[0.6563rem] leading-snug text-muted-foreground">
            Select any node or edge to see the file, line and snippet that proves it exists.
          </p>
        </div>
      </aside>
    );
  }

  return (
    <aside
      className={cn(
        "flex flex-col border-l border-border bg-card shadow-2xl",
        overlay
          ? "fixed bottom-0 right-0 top-11 z-40 max-w-[92vw]"
          : "fixed bottom-0 right-0 top-14 z-30 max-w-[92vw] lg:static lg:inset-auto lg:z-auto lg:max-w-none lg:shadow-none",
      )}
      style={{ width }}
    >
      {pinnedInspector ? (
        <div className="flex items-center gap-1.5 border-b border-border bg-accent/5 px-2 py-1.5 text-[0.6563rem]">
          <Pin size={12} className="shrink-0 text-accent" />
          <button
            type="button"
            onClick={() => void selectPinned()}
            className="flex min-w-0 flex-1 items-center gap-1.5 truncate rounded-md px-1 py-0.5 text-left transition-colors hover:bg-accent/10"
            title={`Return to pinned ${pinnedInspector.kind}: ${pinnedInspector.label}`}
          >
            <span className="shrink-0 text-muted-foreground">Pinned</span>
            <span className="truncate font-medium text-foreground">{pinnedInspector.label}</span>
            <span className="ml-auto shrink-0 text-[0.5625rem] uppercase tracking-wide text-accent">
              return
            </span>
          </button>
          <button
            type="button"
            onClick={unpinInspector}
            aria-label="Unpin item"
            className="shrink-0 rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X size={11} />
          </button>
        </div>
      ) : null}
      {previous ? (
        <div className="flex items-center gap-1.5 border-b border-border bg-muted/40 px-2 py-1.5">
          <button
            type="button"
            onClick={() => void goBackInspector()}
            className="group flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[0.6563rem] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title={`Back to ${previous.label} (Alt+Left)`}
          >
            <ArrowLeft size={12} className="shrink-0 transition-transform group-hover:-translate-x-0.5" />
            <span className="shrink-0">Back to</span>
            <span className="truncate font-medium text-foreground">{previous.label}</span>
          </button>
          <span
            className="shrink-0 rounded-sm border border-border/70 px-1 py-px font-mono text-[0.5625rem] text-muted-foreground"
            aria-hidden="true"
          >
            Alt+←
          </span>
        </div>
      ) : null}
      {detailLoading && !nodeDetail && !edgeDetail ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 size={14} className="animate-spin text-primary" /> Loading evidence…
        </div>
      ) : selectedEdgeId && edgeDetail ? (
        <EdgePanel detail={edgeDetail} onClose={clearSelection} />
      ) : selectedNodeId && nodeDetail ? (
        <NodePanel detail={nodeDetail} onClose={clearSelection} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-xs text-muted-foreground">
          <span>Could not load this item.</span>
          <Button variant="outline" size="sm" onClick={clearSelection}>
            Close
          </Button>
        </div>
      )}
    </aside>
  );
}
