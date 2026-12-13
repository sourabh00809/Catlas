import type { GraphEdge, GraphNode } from "./types";

const HEAD_NAME = /^(head|main)$/i;
const MAIN_NAME =
  /(^|[/_.\s-])(main|head|app|start|run|server|bootstrap|init|entry|__main__|index)(?=$|[./_\s-])/i;

function hasMainName(node: GraphNode): boolean {
  return (
    HEAD_NAME.test(node.name) ||
    MAIN_NAME.test(node.name) ||
    MAIN_NAME.test(node.qualified_name ?? "") ||
    MAIN_NAME.test(node.file_path ?? "")
  );
}

/**
 * Deterministic default focus for a graph.
 *
 * Prefer the structural root / project, then an explicitly named main/head
 * node, then a root container, then a call-graph head, and finally the highest
 * importance. Tie-breaks are name then id, never insertion order or randomness.
 */
export function pickMainNode(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  focusId?: string | null,
): string | null {
  if (nodes.length === 0) return null;

  const ids = new Set(nodes.map((node) => node.id));
  if (focusId && ids.has(focusId)) return focusId;

  const incoming = new Map<string, number>();
  const outgoing = new Map<string, number>();
  const incomingCalls = new Set<string>();
  const outgoingCalls = new Set<string>();
  const containedChildren = new Map<string, string[]>();
  const parentByChild = new Map<string, string>();

  for (const edge of edges) {
    incoming.set(edge.target_id, (incoming.get(edge.target_id) ?? 0) + 1);
    outgoing.set(edge.source_id, (outgoing.get(edge.source_id) ?? 0) + 1);

    if (edge.type === "CONTAINS" && ids.has(edge.source_id) && ids.has(edge.target_id)) {
      parentByChild.set(edge.target_id, edge.source_id);
      const children = containedChildren.get(edge.source_id) ?? [];
      children.push(edge.target_id);
      containedChildren.set(edge.source_id, children);
    }

    if (
      edge.type === "CALLS" ||
      edge.type === "HANDLES" ||
      edge.type === "REQUESTS" ||
      edge.type === "TESTS"
    ) {
      incomingCalls.add(edge.target_id);
      outgoingCalls.add(edge.source_id);
    }
  }

  const roots = new Set<string>();
  for (const node of nodes) {
    const parent = node.parent_id ?? parentByChild.get(node.id);
    if (!parent || !ids.has(parent)) roots.add(node.id);
  }

  const score = (node: GraphNode): number => {
    let value = 0;
    if (node.type === "Project") value += 10000;
    if (node.type === "Module") value += 800;
    if (node.type === "Route") value += 400;
    if (node.type === "Directory") value += 250;
    if (node.type === "File") value += 100;
    if (HEAD_NAME.test(node.name)) value += 3000;
    if (MAIN_NAME.test(node.name)) value += 1500;
    if (hasMainName(node)) value += 500;
    if (roots.has(node.id)) value += 400;
    if (!incomingCalls.has(node.id) && outgoingCalls.has(node.id)) value += 300;
    value += (containedChildren.get(node.id)?.length ?? 0) * 3;
    value += (incoming.get(node.id) ?? 0) * 2;
    value += outgoing.get(node.id) ?? 0;
    return value;
  };

  return [...nodes].sort(
    (a, b) =>
      score(b) - score(a) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  )[0]!.id;
}
