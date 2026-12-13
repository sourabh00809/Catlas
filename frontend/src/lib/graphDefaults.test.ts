import { describe, expect, it } from "vitest";

import { pickMainNode } from "./graphDefaults";
import type { GraphEdge, GraphNode } from "./types";

function node(
  id: string,
  name: string,
  type = "Function",
  parentId: string | null = null,
): GraphNode {
  return {
    id,
    project_id: "p",
    type,
    name,
    qualified_name: name,
    parent_id: parentId,
    file_path: null,
    language: null,
    start_line: null,
    end_line: null,
    start_column: null,
    end_column: null,
    properties: {},
    metadata: {},
    description: null,
    confidence: 1,
    origin: "static",
    child_count: 0,
  };
}

function edge(
  id: string,
  sourceId: string,
  targetId: string,
  type = "CONTAINS",
): GraphEdge {
  return {
    id,
    project_id: "p",
    source_id: sourceId,
    target_id: targetId,
    type,
    direction: "forward",
    label: null,
    evidence_ids: [],
    confidence: 1,
    origin: "static",
    metadata: {},
  };
}

describe("pickMainNode", () => {
  it("returns null for an empty graph", () => {
    expect(pickMainNode([], [])).toBeNull();
  });

  it("prefers an explicitly focused node when it is present", () => {
    const nodes = [node("a", "main"), node("b", "helper")];
    expect(pickMainNode(nodes, [], "b")).toBe("b");
  });

  it("prefers the project root", () => {
    const nodes = [
      node("sys", "Backend", "Module", "project"),
      node("project", "app", "Project"),
      node("file", "main.py", "File", "project"),
    ];
    expect(pickMainNode(nodes, [edge("e1", "project", "sys"), edge("e2", "project", "file")])).toBe(
      "project",
    );
  });

  it("prefers an explicitly named main/head node when there is no project root", () => {
    const nodes = [
      node("a", "calculate", "Function"),
      node("b", "main", "Function"),
      node("c", "zebra", "Function"),
    ];
    expect(pickMainNode(nodes, [edge("e1", "a", "b", "CALLS")])).toBe("b");
  });

  it("prefers a containment root when there is no single head name", () => {
    const nodes = [
      node("root", "Backend", "Module"),
      node("child", "calculate", "Function", "root"),
      node("other", "format", "Function"),
    ];
    expect(pickMainNode(nodes, [edge("e1", "root", "child")])).toBe("root");
  });

  it("uses deterministic tie-breaking instead of insertion order or randomness", () => {
    const nodes = [node("z", "same"), node("a", "same"), node("m", "other")];
    expect(pickMainNode(nodes, [])).toBe("m"); // deterministic name sort, not insertion order
    const onlyTies = [node("z", "same"), node("a", "same")];
    expect(pickMainNode(onlyTies, [])).toBe("a");
  });
});
