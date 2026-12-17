import { describe, expect, it } from "vitest";
import { Position, type Edge } from "@xyflow/react";
import type { AtlasFlowNode, GroupFlowNode } from "./AtlasNode";
import type { GraphChildrenResponse, GraphEdge, GraphNode } from "../lib/types";
import { edgeTypeShortcut, edgeVisual } from "../lib/visuals";
import {
  aggregateEdgeLabel,
  bezierLabelAngle,
  clampPositionInsideBox,
  collectDescendantNodeIdsForAtlas,
  collectGroupEntityNodeIds,
  computeLinkRoles,
  enforceBalancedMatrix,
  findNearbyClearRect,
  innermostContainingGroup,
  layoutEdges,
  layoutExpansion,
  matrixColumns,
  matrixDimensions,
  mergeParallelRelations,
  minimumDistanceHandles,
  nodeHandles,
  packContainedMatrix,
  packRootMatrix,
  reanchorRollupEdge,
  recoverRenderedEdgesIfEmpty,
} from "../lib/graphLayout";

function atlasFlowNode(id: string): AtlasFlowNode {
  return {
    id,
    type: "atlas",
    position: { x: 0, y: 0 },
    data: { node: projectionNode(id) },
    width: 100,
    height: 50,
  };
}

function rectNode(id: string, x: number, y: number, width = 100, height = 50): GroupFlowNode {
  return {
    id,
    type: "groupBoundary",
    position: { x, y },
    width,
    height,
    data: {
      label: id,
      parentId: null,
      childCount: 0,
      childIds: [],
      kind: "manual",
    },
  };
}

function routes(sourceX: number, sourceY: number, targetX: number, targetY: number) {
  const renderedById = new Map([
    ["source", rectNode("source", sourceX, sourceY)],
    ["target", rectNode("target", targetX, targetY)],
  ]);
  return minimumDistanceHandles(renderedById, "source", "target");
}

function projectionNode(id: string): GraphNode {
  return {
    id,
    project_id: "p1",
    type: "File",
    name: id,
    qualified_name: id,
    parent_id: null,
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
  };
}

function projectionEdge(source_id: string, target_id: string): GraphEdge {
  return {
    id: `${source_id}-${target_id}`,
    project_id: "p1",
    source_id,
    target_id,
    type: "CONTAINS",
    direction: "forward",
    label: null,
    evidence_ids: [],
    confidence: 1,
    origin: "static",
    metadata: {},
  };
}

describe("minimum-distance edge routing", () => {
  it("chooses right to left when the target is to the right", () => {
    expect(routes(0, 0, 300, 0)).toEqual({
      sourceHandle: "source-right",
      targetHandle: "target-left",
    });
  });

  it("chooses left to right when the target is to the left", () => {
    expect(routes(300, 0, 0, 0)).toEqual({
      sourceHandle: "source-left",
      targetHandle: "target-right",
    });
  });

  it("chooses bottom to top when the target is below", () => {
    expect(routes(0, 0, 0, 300)).toEqual({
      sourceHandle: "source-bottom",
      targetHandle: "target-top",
    });
  });

  it("chooses top to bottom when the target is above", () => {
    expect(routes(0, 300, 0, 0)).toEqual({
      sourceHandle: "source-top",
      targetHandle: "target-bottom",
    });
  });

  it("checks diagonal pairs instead of restricting routing to top and bottom", () => {
    expect(routes(0, 0, 121, 111)).toEqual({
      sourceHandle: "source-right",
      targetHandle: "target-top",
    });
  });

  it("gives parallel relations distinct side pairs so labels do not merge", () => {
    const renderedById = new Map([
      ["source", rectNode("source", 0, 0)],
      ["target", rectNode("target", 300, 0)],
    ]);
    const first = minimumDistanceHandles(renderedById, "source", "target", 0);
    const second = minimumDistanceHandles(renderedById, "source", "target", 1);
    const third = minimumDistanceHandles(renderedById, "source", "target", 2);
    const pairs = [first, second, third].map(
      (pair) => `${pair.sourceHandle}|${pair.targetHandle}`,
    );
    expect(new Set(pairs).size).toBe(3);
  });
});

function rectsOverlapRects(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function placedRects(nodes: AtlasFlowNode[], size: { width: number; height: number }) {
  return nodes.map((node) => ({ x: node.position.x, y: node.position.y, ...size }));
}

function noPairwiseOverlap(rects: { x: number; y: number; width: number; height: number }[]): boolean {
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      if (rectsOverlapRects(rects[i], rects[j])) return false;
    }
  }
  return true;
}

describe("matrix packing for expansion and contained clusters", () => {
  it("balances rows and columns around the square root", () => {
    expect(matrixDimensions(1)).toEqual({ columns: 1, rows: 1 });
    expect(matrixDimensions(2)).toEqual({ columns: 2, rows: 1 });
    expect(matrixDimensions(4)).toEqual({ columns: 2, rows: 2 });
    expect(matrixDimensions(5)).toEqual({ columns: 3, rows: 2 });
    expect(matrixDimensions(9)).toEqual({ columns: 3, rows: 3 });
    expect(matrixDimensions(10)).toEqual({ columns: 4, rows: 3 });
    expect(matrixDimensions(17)).toEqual({ columns: 5, rows: 4 });
    expect(matrixDimensions(100)).toEqual({ columns: 10, rows: 10 });
    // Direction only breaks ties between equally balanced shapes.
    const lr = matrixDimensions(17, "LR");
    const tb = matrixDimensions(17, "TB");
    expect(lr.columns).toBeGreaterThanOrEqual(lr.rows);
    expect(tb.rows).toBeGreaterThanOrEqual(tb.columns);
    // The column helper mirrors matrixDimensions.
    expect(matrixColumns(17)).toBe(5);
    expect(matrixColumns(100)).toBe(10);
  });

  it("packContainedMatrix rewrites a single-direction contained cluster into a matrix", () => {
    const parent = atlasFlowNode("root");
    const children = Array.from({ length: 17 }, (_, i) => {
      const child = atlasFlowNode(`child-${i}`);
      child.position = { x: 400, y: i * 70 };
      return child;
    });
    const edges = children.map((child) => projectionEdge("root", child.id));
    const unrelated = atlasFlowNode("unrelated");
    unrelated.position = { x: 2000, y: 2000 };
    const flowNodes = [parent, ...children, unrelated];
    packContainedMatrix(flowNodes, edges, "LR");

    const placed = placedRects(children, { width: 100, height: 50 });
    const distinctX = new Set(placed.map((r) => r.x)).size;
    const distinctY = new Set(placed.map((r) => r.y)).size;
    expect(distinctX).toBeGreaterThan(1);
    expect(distinctY).toBeGreaterThan(1);
    expect(distinctX).toBe(matrixColumns(children.length));
    // The grid is balanced: rows and columns differ by at most one.
    expect(Math.abs(distinctX - distinctY)).toBeLessThanOrEqual(1);
    expect(noPairwiseOverlap(placed)).toBe(true);
    expect(parent.position).toEqual({ x: 0, y: 0 });
    expect(unrelated.position).toEqual({ x: 2000, y: 2000 });
  });

  it("packContainedMatrix packs a cluster whose children have rendered subtrees", () => {
    // A folder with a rendered grandchild must move as one block, not be left
    // in a single Dagre rank with the rest of the parent's children.
    const parent = atlasFlowNode("root");
    const children = Array.from({ length: 4 }, (_, i) => {
      const child = atlasFlowNode(`c${i}`);
      child.position = { x: 400, y: i * 70 };
      return child;
    });
    const grandchild = atlasFlowNode("g");
    grandchild.position = { x: 400, y: 280 };
    const edges = [
      ...children.map((c) => projectionEdge("root", c.id)),
      projectionEdge("c0", "g"),
    ];
    const offsetBefore = {
      x: grandchild.position.x - children[0].position.x,
      y: grandchild.position.y - children[0].position.y,
    };
    packContainedMatrix([parent, ...children, grandchild], edges, "LR");

    const placed = placedRects(children, { width: 100, height: 50 });
    const distinctX = new Set(placed.map((r) => r.x)).size;
    const distinctY = new Set(placed.map((r) => r.y)).size;
    expect(distinctX).toBe(2);
    expect(distinctY).toBe(2);
    // The grandchild rides with its parent, preserving the subtree layout.
    expect(grandchild.position.x - children[0].position.x).toBe(offsetBefore.x);
    expect(grandchild.position.y - children[0].position.y).toBe(offsetBefore.y);
    expect(noPairwiseOverlap(placed)).toBe(true);
  });

  it("packContainedMatrix packs nested clusters deepest-first", () => {
    const root = atlasFlowNode("root");
    const folder = atlasFlowNode("folder");
    folder.position = { x: 300, y: 0 };
    const leaves = Array.from({ length: 3 }, (_, i) => {
      const leaf = atlasFlowNode(`leaf-${i}`);
      leaf.position = { x: 600, y: i * 60 };
      return leaf;
    });
    const edges = [
      projectionEdge("root", "folder"),
      ...leaves.map((leaf) => projectionEdge("folder", leaf.id)),
    ];
    packContainedMatrix([root, folder, ...leaves], edges, "TB");
    const placed = placedRects(leaves, { width: 100, height: 50 });
    // Three leaves become a 2×2 matrix even though the outer cluster has one child.
    expect(new Set(placed.map((r) => r.x)).size).toBe(2);
    expect(new Set(placed.map((r) => r.y)).size).toBe(2);
  });

  it("keeps nested clusters compact instead of inflating every column", () => {
    const nodes: AtlasFlowNode[] = [];
    const edges: GraphEdge[] = [];
    const add = (id: string, x: number, y: number) => {
      const node = atlasFlowNode(id);
      node.position = { x, y };
      nodes.push(node);
      return node;
    };
    const contains = (source: string, target: string) => {
      edges.push({
        ...projectionEdge(source, target),
        id: `${source}-${target}`,
        source_id: source,
        target_id: target,
        type: "CONTAINS",
      });
    };

    add("root", 0, 0);
    const top = ["s0", "s1", "src", "s2", "s3", "s4"].map((id, index) => {
      add(id, index * 120, 0);
      contains("root", id);
      return id;
    });
    for (const [index, id] of ["app", "lib", "types", "components"].entries()) {
      add(id, 1000, index * 80);
      contains("src", id);
    }
    for (let index = 0; index < 20; index += 1) {
      add(`leaf-${index}`, 2000, index * 70);
      contains("lib", `leaf-${index}`);
    }

    packContainedMatrix(nodes, edges, "LR");

    const xs = top.map(
      (id) => nodes.find((node) => node.id === id)!.position.x,
    );
    // Uniform cell sizing would make every top-level column as wide as the
    // 20-leaf subtree (~2.2k). Per-column sizing keeps it under ~1k.
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1300);
  });

  it("packRootMatrix packs flat different-parent items into a compact balanced matrix", () => {
    // 50 items, each with a different (absent) parent: no CONTAINS edges, so
    // no boxes — but still one compact matrix, never a far-flung strip.
    const nodes = Array.from({ length: 50 }, (_, i) => {
      const node = atlasFlowNode(`n${i}`);
      node.position = { x: 0, y: i * 70 };
      return node;
    });
    packRootMatrix(nodes, [], "LR");
    const placed = placedRects(nodes, { width: 100, height: 50 });
    expect(new Set(placed.map((rect) => rect.x)).size).toBeGreaterThan(1);
    expect(new Set(placed.map((rect) => rect.y)).size).toBeGreaterThan(1);
    expect(noPairwiseOverlap(placed)).toBe(true);
    const spanX = Math.max(...placed.map((r) => r.x + r.width)) - Math.min(...placed.map((r) => r.x));
    const spanY = Math.max(...placed.map((r) => r.y + r.height)) - Math.min(...placed.map((r) => r.y));
    // Compact: neither dimension is a single 50-item strip.
    expect(spanX).toBeLessThan(50 * 120);
    expect(spanY).toBeLessThan(50 * 70);
  });

  it("packRootMatrix moves each root subtree as a rigid block", () => {
    const parent = atlasFlowNode("p0");
    parent.position = { x: 0, y: 0 };
    const child = atlasFlowNode("c0");
    child.position = { x: 140, y: 20 };
    const others = Array.from({ length: 4 }, (_, i) => {
      const node = atlasFlowNode(`s${i}`);
      node.position = { x: 500, y: i * 70 };
      return node;
    });
    const nodes = [parent, child, ...others];
    const contains = { ...projectionEdge("p0", "c0"), type: "CONTAINS" };
    packRootMatrix(nodes, [contains], "LR");
    // Parent + child keep their relative offset (one rigid block).
    expect(child.position.x - parent.position.x).toBe(140);
    expect(child.position.y - parent.position.y).toBe(20);
  });

  it("assigns unique Alt+letter shortcuts to every known relation type", () => {
    const types = [
      "CALLS", "CONTAINS", "IMPORTS", "IMPLEMENTS", "EXTENDS", "READS_FROM",
      "RETURNS_TO", "WRITES_TO", "PASSES_DATA_TO", "USES", "TRIGGERS",
      "HANDLES", "TESTS", "REQUESTS",
    ];
    const letters = types.map((type) => edgeTypeShortcut(type));
    expect(letters.every((letter) => letter && /^[A-Z]$/.test(letter))).toBe(true);
    expect(new Set(letters).size).toBe(types.length);
    expect(edgeTypeShortcut("CALLS")).toBe("C");
    expect(edgeTypeShortcut("IMPORTS")).toBe("I");
  });

  it("layoutExpansion packs new children into a matrix that clears existing cards", () => {
    const count = 10;
    const parent = projectionNode("parent");
    const payload: GraphChildrenResponse = {
      project_id: "p1",
      parent_id: "parent",
      parent,
      nodes: Array.from({ length: count }, (_, i) => projectionNode(`new-${i}`)),
      edges: [],
      child_count: count,
      total_children: count,
      truncated: false,
      notes: [],
    };
    const sizes = new Map<string, { width: number; height: number }>([["parent", { width: 100, height: 50 }]]);
    const positions = new Map<string, { x: number; y: number }>([["parent", { x: 0, y: 0 }]]);
    // Obstacles around every side but leaving room; verify no overlap anyway.
    const obstacle = { id: "obs", pos: { x: 240, y: -40 }, size: { width: 100, height: 50 } };
    positions.set(obstacle.id, obstacle.pos);
    sizes.set(obstacle.id, obstacle.size);
    const existingUntouched = new Map(positions);

    layoutExpansion(payload, positions, sizes, "LR");

    const added = payload.nodes.map((node) => positions.get(node.id)!);
    const distinctX = new Set(added.map((p) => p.x)).size;
    const distinctY = new Set(added.map((p) => p.y)).size;
    expect(distinctX).toBeGreaterThan(1);
    expect(distinctY).toBeGreaterThan(1);
    expect(distinctX).toBeLessThanOrEqual(4);
    // Original entries are never moved.
    expect(positions.get("parent")).toEqual(existingUntouched.get("parent"));
    expect(positions.get("obs")).toEqual(existingUntouched.get("obs"));
    // No internal overlaps, and clearance was applied around existing cards.
    const cellWidth = 230;
    const cellHeight = 72;
    const rects = added.map((p) => ({ x: p.x, y: p.y, width: cellWidth, height: cellHeight }));
    expect(noPairwiseOverlap(rects)).toBe(true);
    const obstacleRect = { x: obstacle.pos.x, y: obstacle.pos.y, ...obstacle.size };
    expect(rects.some((r) => rectsOverlapRects(r, obstacleRect))).toBe(false);
    expect(added.length).toBe(count);
  });

  it("layoutExpansion never stacks a cluster in one horizontal or vertical direction", () => {
    const count = 4;
    const payload: GraphChildrenResponse = {
      project_id: "p1",
      parent_id: "p",
      parent: projectionNode("p"),
      nodes: Array.from({ length: count }, (_, i) => projectionNode(`n${i}`)),
      edges: [],
      child_count: count,
      total_children: count,
      truncated: false,
      notes: [],
    };
    const sizes = new Map([["p", { width: 100, height: 50 }]]);
    const positions = new Map([["p", { x: 0, y: 0 }]]);
    layoutExpansion(payload, positions, sizes, "TB");
    const points = payload.nodes.map((n) => positions.get(n.id)!);
    expect(new Set(points.map((p) => p.x)).size).toBe(2);
    expect(new Set(points.map((p) => p.y)).size).toBe(2);
  });

  it("layoutExpansion guardrail repacks pre-existing siblings left in one run", () => {
    const payload: GraphChildrenResponse = {
      project_id: "p1",
      parent_id: "p",
      parent: projectionNode("p"),
      nodes: Array.from({ length: 3 }, (_, i) => projectionNode(`s${i}`)),
      edges: [],
      child_count: 3,
      total_children: 3,
      truncated: false,
      notes: [],
    };
    const sizes = new Map([
      ["p", { width: 100, height: 50 }],
      ...payload.nodes.map((node) => [node.id, { width: 100, height: 50 }] as const),
    ]);
    const positions = new Map<string, { x: number; y: number }>([
      ["p", { x: 0, y: 0 }],
      ["s0", { x: 500, y: 0 }],
      ["s1", { x: 500, y: 70 }],
      ["s2", { x: 500, y: 140 }],
    ]);
    layoutExpansion(payload, positions, sizes, "LR");
    const points = payload.nodes.map((node) => positions.get(node.id)!);
    expect(new Set(points.map((p) => p.x)).size).toBe(2);
    expect(new Set(points.map((p) => p.y)).size).toBe(2);
  });

  it("side selection: growth direction wins ties; obstacles push to the shortest clear side", () => {
    const mk = (n = 4): GraphChildrenResponse => ({
      project_id: "p1",
      parent_id: "p",
      parent: projectionNode("p"),
      nodes: Array.from({ length: n }, (_, i) => projectionNode(`n${i}`)),
      edges: [],
      child_count: n,
      total_children: n,
      truncated: false,
      notes: [],
    });
    const sizes = new Map([["p", { width: 100, height: 50 }]]);
    // No obstacles: LR picks the right side, TB picks below, flush to parent.
    {
      const payload = mk();
      const positions = new Map([["p", { x: 0, y: 0 }]]);
      layoutExpansion(payload, positions, sizes, "LR");
      const pts = payload.nodes.map((n) => positions.get(n.id)!);
      expect(Math.min(...pts.map((p) => p.x))).toBe(120); // parent.width + gap
    }
    {
      const payload = mk();
      const positions = new Map([["p", { x: 0, y: 0 }]]);
      layoutExpansion(payload, positions, sizes, "TB");
      const pts = payload.nodes.map((n) => positions.get(n.id)!);
      expect(Math.min(...pts.map((p) => p.y))).toBe(70); // parent.height + gap
    }
    // Obstacle blocking right: picks another clear side rather than overlapping.
    {
      const payload = mk();
      const positions = new Map([["p", { x: 0, y: 0 }]]);
      positions.set("obs", { x: 110, y: -40 });
      sizes.set("obs", { width: 400, height: 400 });
      layoutExpansion(payload, positions, sizes, "LR");
      const pts = payload.nodes.map((n) => positions.get(n.id)!);
      const obsRect = { x: 110, y: -40, width: 400, height: 400 };
      const rects = pts.map((p) => ({ x: p.x, y: p.y, width: 230, height: 72 }));
      expect(rects.some((r) => rectsOverlapRects(r, obsRect))).toBe(false);
    }
  });
});

describe("strict balanced-matrix guardrail", () => {
  const size = { width: 100, height: 50 };

  it("rewrites a straight run into a matrix and moves subtrees as blocks", () => {
    const positions = new Map<string, { x: number; y: number }>([
      ["p", { x: 0, y: 0 }],
      ["a", { x: 120, y: 0 }],
      ["b", { x: 120, y: 70 }],
      ["c", { x: 120, y: 140 }],
      ["d", { x: 120, y: 210 }],
      ["g", { x: 120, y: 300 }],
    ]);
    const sizes = new Map<string, { width: number; height: number }>(
      ["p", "a", "b", "c", "d", "g"].map((id) => [id, size]),
    );
    const offsetBefore = {
      x: positions.get("g")!.x - positions.get("a")!.x,
      y: positions.get("g")!.y - positions.get("a")!.y,
    };
    const moved = enforceBalancedMatrix(
      ["a", "b", "c", "d"],
      positions,
      sizes,
      "LR",
      { anchorId: "p", descendantsOf: (id) => (id === "a" ? ["g"] : []) },
    );
    expect(moved).toBe(true);
    const points = ["a", "b", "c", "d"].map((id) => positions.get(id)!);
    expect(new Set(points.map((p) => p.x)).size).toBe(2);
    expect(new Set(points.map((p) => p.y)).size).toBe(2);
    expect(positions.get("g")!.x - positions.get("a")!.x).toBe(offsetBefore.x);
    expect(positions.get("g")!.y - positions.get("a")!.y).toBe(offsetBefore.y);
    // The parent is never dragged by a guardrail.
    expect(positions.get("p")).toEqual({ x: 0, y: 0 });
  });

  it("leaves an already two-dimensional cluster untouched", () => {
    const positions = new Map<string, { x: number; y: number }>([
      ["p", { x: 0, y: 0 }],
      ["a", { x: 120, y: 0 }],
      ["b", { x: 120, y: 70 }],
      ["c", { x: 240, y: 0 }],
    ]);
    const sizes = new Map<string, { width: number; height: number }>(
      ["p", "a", "b", "c"].map((id) => [id, size]),
    );
    const before = new Map(positions);
    expect(
      enforceBalancedMatrix(["a", "b", "c"], positions, sizes, "LR", {
        anchorId: "p",
      }),
    ).toBe(false);
    expect(positions).toEqual(before);
  });
});

describe("CONTAINS grouping without losing cross links", () => {
  it("re-routes containment to one per-source group arrow and preserves other relationships", () => {
    const contains = (source: string, target: string, id = `${source}-${target}`): GraphEdge => ({
      ...projectionEdge(source, target),
      id,
      source_id: source,
      target_id: target,
      type: "CONTAINS",
    });
    const relation = (source: string, target: string, type: string): GraphEdge => ({
      ...projectionEdge(source, target),
      id: `${source}-${target}-${type}`,
      source_id: source,
      target_id: target,
      type,
    });
    const group: GroupFlowNode = {
      id: "selection-1",
      type: "groupBoundary",
      position: { x: -20, y: -20 },
      width: 500,
      height: 300,
      data: {
        label: "selection · 3",
        parentId: null,
        childCount: 3,
        childIds: ["a", "b", "c"],
        kind: "manual",
      },
    };
    const renderedNodes = [atlasFlowNode("calc"), atlasFlowNode("a"), atlasFlowNode("b"), atlasFlowNode("c"), atlasFlowNode("d"), group];
    const renderedContains = (source: string, target: string, id?: string) => contains(source, target, id);
    const output = layoutEdges(
      renderedNodes,
      [
        renderedContains("calc", "a", "calc-a"),
        renderedContains("calc", "b", "calc-b"),
        renderedContains("calc", "c", "calc-c"),
        renderedContains("a", "c", "a-c-contains"),
        renderedContains("d", "a", "d-a-contains"),
        renderedContains("a", "d", "a-d-contains"),
        relation("a", "b", "CALLS"),
        relation("a", "c", "CALLS"),
        relation("a", "d", "CALLS"),
        relation("d", "a", "CALLS"),
        relation("b", "c", "CALLS"),
      ],
      new Set(),
      null,
      null,
      [group],
    );
    const edgeType = (edge: { data?: unknown }) =>
      (edge.data as { edge?: GraphEdge } | undefined)?.edge?.type;
    const originalContains = output.filter((edge) => edgeType(edge) === "CONTAINS");
    const groupContains = originalContains.filter(
      (edge) => edge.source === "calc" && edge.target === group.id,
    );

    expect(groupContains).toHaveLength(1);
    expect(groupContains[0].id).toBe("calc-a");
    expect((groupContains[0].data as { aggregateCount?: number }).aggregateCount).toBe(3);
    expect(originalContains.some((edge) => edge.target === "a" && edge.source === "calc")).toBe(false);
    expect(originalContains.some((edge) => edge.id === "a-c-contains" && edge.target === "c" && edge.source === "a")).toBe(true);
    expect(originalContains.some((edge) => edge.id === "a-d-contains" && edge.target === "d" && edge.source === "a")).toBe(true);
    expect(originalContains.some((edge) => edge.target === group.id && edge.source === "d")).toBe(true);
    expect(originalContains.some((edge) => edge.source === "a" && edge.target === "d")).toBe(true);

    for (const id of ["a-d-CALLS", "d-a-CALLS"]) {
      const cross = output.find((edge) => edge.id === id);
      expect(cross, id).toBeDefined();
      // Cards paint above every arrow. Cross-boundary links stay visible
      // because the group boundary is below the edge layer, not because the
      // edge is elevated over the cards.
      expect(cross?.zIndex, id).toBeUndefined();
    }
    for (const id of ["a-b-CALLS", "a-c-CALLS", "b-c-CALLS"]) {
      const inside = output.find((edge) => edge.id === id);
      expect(inside, id).toBeDefined();
      expect(inside?.zIndex, id).toBeUndefined();
    }
    // Cross relationships are additive; Contains re-routing never suppresses them.
    expect(output.filter((edge) => edge.id.endsWith("CALLS"))).toHaveLength(5);
  });
});

describe("roll-up re-anchoring after expansion", () => {
  function rollupEdge(
    members: Array<{
      source_id: string;
      target_id: string;
      source_anchor: string;
      target_anchor: string;
      source_anchors?: string[];
      target_anchors?: string[];
      edge_id: string;
      count?: number;
    }>,
    count = members.reduce((sum, member) => sum + (member.count ?? 1), 0),
  ): GraphEdge {
    return {
      ...projectionEdge("folder-a", "folder-b"),
      id: "rolled-call",
      source_id: "folder-a",
      target_id: "folder-b",
      type: "CALLS",
      label: `${count} calls`,
      metadata: {
        aggregated: true,
        rollup: true,
        count,
        members: members.map((member) => ({
          ...member,
          type: "CALLS",
          count: member.count ?? 1,
        })),
      },
    };
  }

  const members = [
    {
      source_id: "symbol-a1",
      target_id: "symbol-b1",
      source_anchor: "file-a",
      target_anchor: "file-b",
      edge_id: "call-a1-b1",
      count: 2,
    },
    {
      source_id: "symbol-a2",
      target_id: "symbol-b2",
      source_anchor: "file-a",
      target_anchor: "file-b",
      edge_id: "call-a2-b2",
      count: 1,
    },
  ];

  it("keeps the parent arrow while both folders are collapsed", () => {
    const output = reanchorRollupEdge(
      rollupEdge(members),
      new Set(["folder-a", "folder-b"]),
    );

    expect(output).toHaveLength(1);
    expect(output[0].source_id).toBe("folder-a");
    expect(output[0].target_id).toBe("folder-b");
  });

  it("moves one endpoint to an expanded child and totals duplicate calls", () => {
    const output = reanchorRollupEdge(
      rollupEdge(members),
      new Set(["folder-a", "folder-b", "file-a"]),
    );

    expect(output).toHaveLength(1);
    expect(output[0].source_id).toBe("file-a");
    expect(output[0].target_id).toBe("folder-b");
    expect(output[0].renderAggregateCount).toBe(3);
  });

  it("re-anchors to a revealed subfolder before the owning file renders", () => {
    const output = reanchorRollupEdge(
      rollupEdge([
        {
          ...members[0],
          source_anchors: ["file-a", "sub-a", "folder-a"],
          target_anchors: ["file-b", "folder-b"],
        },
      ]),
      new Set(["folder-a", "folder-b", "sub-a"]),
    );

    expect(output).toHaveLength(1);
    expect(output[0].source_id).toBe("sub-a");
    expect(output[0].target_id).toBe("folder-b");
  });

  it("draws a specific child-to-child arrow when both folders expand", () => {
    const output = reanchorRollupEdge(
      rollupEdge(members),
      new Set(["folder-a", "folder-b", "file-a", "file-b"]),
    );

    expect(output).toHaveLength(1);
    expect(output[0].source_id).toBe("file-a");
    expect(output[0].target_id).toBe("file-b");
    expect(output[0].renderAggregateCount).toBe(3);
    expect(output[0].id).toBe("call-a1-b1");
  });

  it("drops the parent arrow when every call became internal to one card", () => {
    const output = reanchorRollupEdge(
      rollupEdge([
        {
          ...members[0],
          source_id: "symbol-a1",
          target_id: "symbol-a2",
          source_anchor: "file-a",
          target_anchor: "file-a",
          edge_id: "call-internal",
          count: 4,
        },
      ]),
      new Set(["folder-a", "folder-b", "file-a"]),
    );

    expect(output).toHaveLength(0);
  });

  it("counts only the still-crossing calls when some became internal", () => {
    const output = reanchorRollupEdge(
      rollupEdge([
        {
          ...members[0],
          source_id: "symbol-a1",
          target_id: "symbol-a2",
          source_anchor: "file-a",
          target_anchor: "file-a",
          edge_id: "call-internal",
          count: 2,
        },
        {
          ...members[1],
          source_id: "symbol-a3",
          target_id: "symbol-b1",
          source_anchor: "file-a",
          target_anchor: "file-b",
          edge_id: "call-cross",
          count: 3,
        },
      ]),
      new Set(["folder-a", "folder-b", "file-a"]),
    );

    expect(output).toHaveLength(1);
    expect(output[0].source_id).toBe("file-a");
    expect(output[0].target_id).toBe("folder-b");
    expect(output[0].renderAggregateCount).toBe(3);
    expect(aggregateEdgeLabel(output[0])).toBe("3 calls");
  });

  it("labels a merged arrow with its total call count", () => {
    const nodes = ["folder-a", "folder-b", "file-a", "file-b"].map(atlasFlowNode);
    const output = layoutEdges(
      nodes,
      [rollupEdge(members)],
      new Set(),
      null,
      null,
    );
    const calls = output.filter(
      (edge) => (edge.data as { edge?: GraphEdge }).edge?.type === "CALLS",
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].source).toBe("file-a");
    expect(calls[0].target).toBe("file-b");
    expect(calls[0].label).toBe("3 calls");
    expect((calls[0].data as { aggregateCount?: number }).aggregateCount).toBe(3);
  });

  it("rotates labels along the arrow, including vertical routes", () => {
    expect(bezierLabelAngle(0, 0, Position.Right, 200, 0, Position.Left)).toBe(0);
    const vertical = bezierLabelAngle(
      0,
      0,
      Position.Bottom,
      0,
      200,
      Position.Top,
    );
    expect(Math.abs(vertical)).toBeCloseTo(90, 5);
  });

  it("keeps the link role on a revealed child while its peer parent is collapsed", () => {
    const resolved = reanchorRollupEdge(
      rollupEdge(members),
      new Set(["folder-a", "folder-b", "file-a"]),
    );
    const roles = computeLinkRoles(resolved, "file-a", new Set());

    expect(resolved[0].source_id).toBe("file-a");
    expect(roles.get("folder-b")?.incoming).toBe(true);
    // The collapsed parent is no longer an endpoint, so it must not animate.
    expect(roles.has("folder-a")).toBe(false);
  });
});

describe("parallel relation counting", () => {
  function relation(
    id: string,
    type: string,
    source: string,
    target: string,
    count = 1,
  ): GraphEdge {
    return {
      ...projectionEdge(source, target),
      id,
      source_id: source,
      target_id: target,
      type,
      metadata: count > 1 ? { rollup: true, count } : {},
    };
  }

  it("merges same-type arrows between the same cards into one counted arrow", () => {
    const merged = mergeParallelRelations([
      relation("r1", "CALLS", "a", "b"),
      relation("r2", "CALLS", "a", "b"),
      relation("r3", "CALLS", "a", "b", 3),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("r1");
    expect(merged[0].renderAggregateCount).toBe(5);
    expect(merged[0].metadata.aggregated).toBe(true);
    expect(aggregateEdgeLabel(merged[0])).toBe("5 calls");
  });

  it("keeps relation types, direction and containment separate", () => {
    const merged = mergeParallelRelations([
      relation("r1", "CALLS", "a", "b"),
      relation("r2", "CALLS", "a", "b"),
      relation("r3", "IMPORTS", "a", "b"),
      relation("r4", "CALLS", "b", "a"),
      relation("r5", "CONTAINS", "a", "b"),
      relation("r6", "CONTAINS", "a", "b"),
    ]);

    expect(merged).toHaveLength(5);
    expect(merged.filter((edge) => edge.type === "CONTAINS")).toHaveLength(2);
  });

  it("uses the selected member as the representative so selection is kept", () => {
    const merged = mergeParallelRelations(
      [
        relation("r1", "CALLS", "a", "b"),
        relation("r2", "CALLS", "a", "b"),
      ],
      "r2",
    );

    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("r2");
  });
});

describe("rendered edge retention guardrail", () => {
  const renderedEdge: Edge = {
    id: "a-b",
    source: "a",
    target: "b",
    type: "atlas",
    data: { edge: { ...projectionEdge("a", "b"), type: "CALLS" } },
  };
  const renderedIds = new Set(["a", "b"]);

  it("restores a transiently empty recompute only while endpoints/filters still permit it", () => {
    expect(recoverRenderedEdgesIfEmpty([], [renderedEdge], renderedIds, new Set(), true)).toEqual([renderedEdge]);
    expect(recoverRenderedEdgesIfEmpty([renderedEdge], [], renderedIds, new Set(), true)).toEqual([renderedEdge]);
  });

  it("does not resurrect stale, filtered-out, or intentionally empty arrows", () => {
    expect(recoverRenderedEdgesIfEmpty([], [renderedEdge], renderedIds, new Set(), false)).toEqual([]);
    expect(recoverRenderedEdgesIfEmpty([], [renderedEdge], renderedIds, new Set(["CALLS"]), true)).toEqual([]);
    expect(recoverRenderedEdgesIfEmpty([], [renderedEdge], new Set(["a"]), new Set(), true)).toEqual([]);
    expect(recoverRenderedEdgesIfEmpty([], [renderedEdge], renderedIds, new Set(), true)).toEqual([renderedEdge]);
  });
});

describe("rendered group collision guardrails", () => {
  const collides = (a: FlowRectForTest, b: FlowRectForTest, margin = 0): boolean =>
    a.x < b.x + b.width + margin &&
    a.x + a.width + margin > b.x &&
    a.y < b.y + b.height + margin &&
    a.y + a.height + margin > b.y;
  interface FlowRectForTest { x: number; y: number; width: number; height: number }

  it("returns original clear rects and finds nearby clear space when overlapping or nested", () => {
    const clear = { x: 200, y: 0, width: 50, height: 50 };
    expect(findNearbyClearRect(clear, [{ x: 0, y: 0, width: 50, height: 50 }])).toEqual(clear);

    const obstacles = [{ x: 0, y: 0, width: 100, height: 100 }];
    for (const start of [
      { x: 10, y: 10, width: 20, height: 20 }, // nested
      { x: -10, y: -10, width: 120, height: 120 }, // containing
      { x: 90, y: 10, width: 30, height: 30 }, // partial overlap
      { x: 0, y: 0, width: 100, height: 100 }, // merged
    ]) {
      const result = findNearbyClearRect(start, obstacles, 4);
      expect(obstacles.some((obstacle) => collides(obstacle, result, 4))).toBe(false);
    }
  });
});

describe("group entity containment guardrails", () => {
  function box(id: string, parentId: string | null, childIds: string[], width = 280, height = 120): GroupFlowNode {
    return {
      id,
      type: "groupBoundary",
      position: { x: 0, y: 0 },
      width,
      height,
      data: { label: id, parentId, childCount: childIds.length, childIds, kind: "expansion" },
    };
  }

  it("clamps a member card fully inside its rendered box on every side", () => {
    const renderedBox = { x: 100, y: 100, width: 280, height: 120 };
    const size = { width: 100, height: 50 };
    expect(clampPositionInsideBox({ x: 118, y: 134 }, size, renderedBox)).toEqual({ x: 118, y: 134 });
    expect(clampPositionInsideBox({ x: -500, y: -500 }, size, renderedBox)).toEqual({ x: 118, y: 134 });
    expect(clampPositionInsideBox({ x: 9999, y: 9999 }, size, renderedBox)).toEqual({ x: 262, y: 152 });
  });

  it("declares static handles on every side so edges render without measurement", () => {
    const handles = nodeHandles(214, 68);
    expect(handles).toHaveLength(8);
    expect(handles.map((h) => h.id)).toEqual([
      "source-top", "target-top",
      "source-right", "target-right",
      "source-bottom", "target-bottom",
      "source-left", "target-left",
    ]);
    const right = handles.find((h) => h.id === "source-right")!;
    // Endpoint (x + width, y + height/2) sits on the right edge midpoint.
    expect(right.x + (right.width ?? 0)).toBeGreaterThanOrEqual(214);
    expect(right.x + (right.width ?? 0)).toBeLessThanOrEqual(214 + 8);
    expect((right.y ?? 0) + (right.height ?? 0) / 2).toBe(34);
  });

  it("entity closure includes descendant boxes and items, never just direct children", () => {
    const groups = [
      box("group:src", "src", ["lib", "app"]),
      box("group:lib", "lib", ["file-a", "file-b"]),
      box("auto:root", "root", ["src", "tests"]),
    ];
    expect([...collectGroupEntityNodeIds("group:src", groups)].sort()).toEqual([
      "app",
      "file-a",
      "file-b",
      "group:lib",
      "group:src",
      "lib",
    ]);
    expect([...collectDescendantNodeIdsForAtlas("lib", groups)].sort()).toEqual([
      "file-a",
      "file-b",
      "group:lib",
    ]);
    expect([...collectDescendantNodeIdsForAtlas("app", groups)]).toEqual([]);
  });

  it("picks the innermost (smallest) containing box for clamping", () => {
    const groups = [
      box("auto:root", "root", ["src"], 1000, 800),
      box("group:src", "src", ["lib"], 280, 120),
    ];
    expect(innermostContainingGroup("lib", groups)?.id).toBe("group:src");
    expect(innermostContainingGroup("src", groups)?.id).toBe("auto:root");
    expect(innermostContainingGroup("missing", groups)).toBeNull();
  });
});

describe("directional link roles for hovered/selected cards", () => {
  const relation = (source: string, target: string, type = "CALLS"): GraphEdge => ({
    ...projectionEdge(source, target),
    id: `${source}-${target}-${type}`,
    source_id: source,
    target_id: target,
    type,
  });

  it("marks an edge leaving the focused card as incoming to its neighbour", () => {
    const roles = computeLinkRoles([relation("calc", "run")], "calc", new Set());
    const run = roles.get("run");
    expect(run?.incoming).toBe(true);
    expect(run?.outgoing).toBe(false);
  });

  it("marks an edge arriving at the focused card as outgoing from its neighbour", () => {
    const roles = computeLinkRoles([relation("run", "calc")], "calc", new Set());
    const run = roles.get("run");
    expect(run?.incoming).toBe(false);
    expect(run?.outgoing).toBe(true);
  });

  it("flags mutual calls so the badge can say i/o", () => {
    const roles = computeLinkRoles(
      [relation("calc", "run"), relation("run", "calc")],
      "calc",
      new Set(),
    );
    const run = roles.get("run");
    expect(run?.incoming).toBe(true);
    expect(run?.outgoing).toBe(true);
  });

  it("uses the connecting relation colour and de-duplicates types", () => {
    const roles = computeLinkRoles(
      [relation("calc", "run", "CALLS"), relation("calc", "run", "CALLS")],
      "calc",
      new Set(),
    );
    expect(roles.get("run")?.color).toBe(edgeVisual("CALLS").color);
    expect(roles.get("run")?.types).toEqual(["CALLS"]);
  });

  it("ignores containment, hidden relations, self-loops and a missing focus", () => {
    const contains = relation("calc", "run", "CONTAINS");
    const hidden = relation("calc", "run", "CALLS");
    const self = relation("calc", "calc", "CALLS");
    expect(
      computeLinkRoles([contains, hidden, self], "calc", new Set(["CALLS"])).size,
    ).toBe(0);
    expect(computeLinkRoles([relation("calc", "run")], null, new Set()).size).toBe(0);
  });
});
