import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import type { GraphNode, NodeDetail } from "../lib/types";
import { useAtlasStore } from "../store/useAtlasStore";
import { Inspector } from "./Inspector";

function makeNode(overrides: Partial<GraphNode> = {}): GraphNode {
  return {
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
    ...overrides,
  };
}

function makeDetail(node: GraphNode): NodeDetail {
  return {
    node,
    evidence: [
      {
        id: "ev1",
        kind: "declaration",
        file_path: node.file_path,
        start_line: node.start_line,
        end_line: node.end_line,
        start_column: 0,
        end_column: 0,
        snippet: "def list_tasks():",
        origin: "static",
        verified: true,
      },
    ],
    incoming: [],
    outgoing: [],
    source: null,
    notes: [],
    ai_available: false,
    explanation_cached: false,
  };
}

beforeEach(() => {
  useAtlasStore.setState({
    selectedProjectId: "p1",
    selectedNodeId: null,
    selectedEdgeId: null,
    nodeDetail: null,
    edgeDetail: null,
    detailLoading: false,
    aiSettings: null,
  });
});

describe("Inspector", () => {
  it("shows the evidence empty state when nothing is selected", () => {
    render(<Inspector />);
    expect(screen.getByText("Evidence inspector")).toBeInTheDocument();
  });

  it("renders node facts, evidence and source actions", () => {
    const node = makeNode();
    useAtlasStore.setState({ selectedNodeId: node.id, nodeDetail: makeDetail(node) });

    const { container } = render(<Inspector />);

    expect(container.querySelector('[title="list_tasks"]')?.textContent).toBe("list_tasks");
    // No `verified`/`inferred` badge, no confidence bar or `verified · 100%`.
    expect(screen.queryByText("verified")).not.toBeInTheDocument();
    expect(screen.queryByText(/verified ·/i)).not.toBeInTheDocument();
    // The snippet is syntax-highlighted into token spans, so assert on the
    // rendered text content and the detected language rather than one node.
    const snippet = container.querySelector('[data-language="python"]');
    expect(snippet).not.toBeNull();
    expect(snippet?.textContent).toContain("def list_tasks():");
    expect(screen.getByRole("button", { name: /open source/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /focus in graph/i })).toBeInTheDocument();
  });

  it("does not offer source files for inferred container nodes", () => {
    const node = makeNode({
      id: "n2",
      type: "Module",
      name: "Backend",
      qualified_name: "system:Backend",
      file_path: "backend",
      origin: "heuristic:system-grouping",
      confidence: 0.7,
    });
    useAtlasStore.setState({ selectedNodeId: node.id, nodeDetail: makeDetail(node) });

    render(<Inspector />);

    expect(screen.getByText("Backend")).toBeInTheDocument();
    expect(screen.queryByText("inferred")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /open source/i })).not.toBeInTheDocument();
  });
});
