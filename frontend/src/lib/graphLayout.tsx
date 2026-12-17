import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  MarkerType,
  Position,
  type Edge,
  type EdgeProps,
  type NodeHandle,
} from "@xyflow/react";
import { graphlib, layout } from "dagre";
import { edgeTypeLabel } from "./format";
import type {
  GraphChildrenResponse,
  GraphEdge,
  GraphNode,
  GraphResponse,
  GraphView,
} from "./types";
import { safeStorageGet, safeStorageSet } from "./utils";
import { edgeVisual, nodeVisual } from "./visuals";
import {
  CONNECTION_SIDES,
  type AtlasFlowNode,
  type ConnectionSide,
  type GraphFlowNode,
  type GroupFlowNode,
} from "../components/AtlasNode";

/**
 * Bezier control point for a handle side, matching React Flow's own
 * `getBezierPath` so the label tangent lies exactly on the rendered arrow.
 */
function bezierControlPoint(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  position: Position,
  curvature: number,
): [number, number] {
  const offset = (distance: number) =>
    distance >= 0 ? 0.5 * distance : curvature * 25 * Math.sqrt(-distance);
  switch (position) {
    case Position.Left:
      return [x1 - offset(x1 - x2), y1];
    case Position.Right:
      return [x1 + offset(x2 - x1), y1];
    case Position.Top:
      return [x1, y1 - offset(y1 - y2)];
    case Position.Bottom:
    default:
      return [x1, y1 + offset(y2 - y1)];
  }
}

/**
 * Label angle along the middle of the bezier route. Curved arrows therefore
 * keep their caption parallel to the stroke instead of always lying flat.
 * The angle is flipped when needed so text is never upside down.
 */
export function bezierLabelAngle(
  sourceX: number,
  sourceY: number,
  sourcePosition: Position,
  targetX: number,
  targetY: number,
  targetPosition: Position,
): number {
  const curvature = 0.25;
  const [sourceControlX, sourceControlY] = bezierControlPoint(
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    curvature,
  );
  const [targetControlX, targetControlY] = bezierControlPoint(
    targetX,
    targetY,
    sourceX,
    sourceY,
    targetPosition,
    curvature,
  );
  // Derivative of the cubic bezier at t = 0.5.
  const dx =
    0.75 * (sourceControlX - sourceX + (targetX - targetControlX)) +
    1.5 * (targetControlX - sourceControlX);
  const dy =
    0.75 * (sourceControlY - sourceY + (targetY - targetControlY)) +
    1.5 * (targetControlY - sourceControlY);
  let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (angle > 90 || angle < -90) angle += 180;
  return angle;
}

/** Default bezier route with the label rotated to follow the arrow. */
function AtlasEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  label,
  labelBgStyle,
  labelBgPadding,
  labelBgBorderRadius,
}: EdgeProps) {
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const angle = bezierLabelAngle(
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  );
  const background =
    typeof labelBgStyle?.fill === "string"
      ? labelBgStyle.fill
      : "hsl(var(--card))";
  const backgroundOpacity =
    typeof labelBgStyle?.fillOpacity === "number"
      ? labelBgStyle.fillOpacity
      : 0.92;
  const [paddingX, paddingY] = labelBgPadding ?? [3, 2];
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
      {label !== undefined && label !== null ? (
        <EdgeLabelRenderer>
          <div
            className="atlas-edge-label nodrag nopan"
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) rotate(${angle}deg)`,
              transformOrigin: "center",
              background,
              opacity: Number(style?.opacity ?? 1) * backgroundOpacity,
              padding: `${paddingY}px ${paddingX}px`,
              borderRadius: labelBgBorderRadius ?? 2,
              color: "hsl(var(--foreground))",
              fontSize: 12,
              fontWeight: 500,
              lineHeight: 1.15,
              whiteSpace: "nowrap",
              pointerEvents: "none",
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export const EDGE_TYPES = { atlas: AtlasEdgeComponent };

const MANUAL_GROUP_PADDING = 18;
const MANUAL_GROUP_TOP_PADDING = 34;

export interface ManualGroup {
  id: string;
  childIds: string[];
  // Geometry is always derived automatically from rendered members' bounds.
}

export function nodeSize(node: GraphFlowNode | undefined): { width: number; height: number } {
  if (!node) return { width: 215, height: 62 };
  return {
    width: node.width ?? node.measured?.width ?? styleDimension(node.style?.width, 215),
    height: node.height ?? node.measured?.height ?? styleDimension(node.style?.height, 62),
  };
}

function styleDimension(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

interface FlowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function flowRect(node: GraphFlowNode): FlowRect {
  const { width, height } = nodeSize(node);
  return { x: node.position.x, y: node.position.y, width, height };
}

/**
 * Static handle bounds for every rendered node. ReactFlow only populates
 * handleBounds from ResizeObserver measurement, which never fires while the
 * renderer is backgrounded/occluded — edges then silently vanish. Declaring
 * handles on the node makes adoptUserNodes compute bounds deterministically.
 */
export function nodeHandles(width: number, height: number): NodeHandle[] {
  const s = 8;
  const sides = [
    { id: "top", position: Position.Top, x: width / 2 - s / 2, y: -s / 2 },
    { id: "right", position: Position.Right, x: width - s / 2, y: height / 2 - s / 2 },
    { id: "bottom", position: Position.Bottom, x: width / 2 - s / 2, y: height - s / 2 },
    { id: "left", position: Position.Left, x: -s / 2, y: height / 2 - s / 2 },
  ];
  return sides.flatMap((side) =>
    (["source", "target"] as const).map((type) => ({
      id: `${type}-${side.id}`,
      type,
      position: side.position,
      x: side.x,
      y: side.y,
      width: s,
      height: s,
    })),
  );
}

export function rectsOverlap(a: FlowRect, b: FlowRect, pad = 0): boolean {
  return (
    a.x < b.x + b.width + pad &&
    a.x + a.width + pad > b.x &&
    a.y < b.y + b.height + pad &&
    a.y + a.height + pad > b.y
  );
}

/** Nearest nearby rectangle that does not overlap, contain, or sit inside obstacles. */
export function findNearbyClearRect(
  rect: FlowRect,
  obstacles: FlowRect[],
  margin = BOX_MARGIN,
): FlowRect {
  const clear = (candidate: FlowRect): boolean =>
    !obstacles.some((obstacle) => rectsOverlap(obstacle, candidate, margin));
  if (clear(rect)) return { ...rect };

  const step = 24;
  const maxRadius = 180;
  for (let radius = 1; radius <= maxRadius; radius += 1) {
    const shift = radius * step;
    const candidates = [
      { x: rect.x + shift, y: rect.y },
      { x: rect.x - shift, y: rect.y },
      { x: rect.x, y: rect.y + shift },
      { x: rect.x, y: rect.y - shift },
      { x: rect.x + shift, y: rect.y + shift },
      { x: rect.x - shift, y: rect.y + shift },
      { x: rect.x + shift, y: rect.y - shift },
      { x: rect.x - shift, y: rect.y - shift },
    ];
    candidates.sort((a, b) => {
      const aCost = Math.abs(a.x - rect.x) + Math.abs(a.y - rect.y);
      const bCost = Math.abs(b.x - rect.x) + Math.abs(b.y - rect.y);
      return aCost - bCost;
    });
    for (const origin of candidates) {
      const candidate = { ...rect, ...origin };
      if (clear(candidate)) return candidate;
    }
  }

  // A dense cluster can take more than `maxRadius` cells. Sweep past the
  // rightmost obstacle as a deterministic nearby fallback rather than render
  // merged/nested boxes. This terminal point is clear by construction.
  const rightmost = obstacles.reduce(
    (value, obstacle) => Math.max(value, obstacle.x + obstacle.width + margin),
    rect.x + rect.width + margin + step,
  );
  let x = rightmost;
  const y = rect.y;
  while (!clear({ ...rect, x, y })) x += step;
  return { ...rect, x, y };
}

export const BOX_MARGIN = 4;

/**
 * Balanced matrix shape for a packed cluster.
 *
 * The grid should use the canvas in both directions rather than collapsing into
 * a single long row/column, and its row and column counts should be as close as
 * possible: a perfect square for `n = k²`, and only a one-cell difference for
 * most `m × n` counts. Among equally balanced shapes we prefer the one that
 * grows along the current layout direction (landscape to the right, portrait
 * below), and then the one with the fewest wasted cells.
 */
export function matrixDimensions(
  count: number,
  direction: "TB" | "LR" = "LR",
): { columns: number; rows: number } {
  if (count <= 1) return { columns: Math.max(1, count), rows: 1 };

  const score = (columns: number, rows: number): number => {
    const difference = Math.abs(rows - columns);
    const waste = columns * rows - count;
    const orientationPenalty =
      direction === "LR"
        ? columns < rows
          ? 0.5
          : 0
        : columns > rows
          ? 0.5
          : 0;
    return difference * 1000 + waste * 10 + orientationPenalty;
  };

  let best = { columns: count, rows: 1, value: score(count, 1) };
  for (let columns = 1; columns <= count; columns += 1) {
    if (columns > 1 && columns * (columns - 1) > count * 2) break;
    const rows = Math.ceil(count / columns);
    const value = score(columns, rows);
    if (value < best.value) best = { columns, rows, value };
  }
  return { columns: best.columns, rows: best.rows };
}

/** Column count of the balanced matrix; kept for callers that only need width. */
export function matrixColumns(count: number, direction: "TB" | "LR" = "LR"): number {
  return matrixDimensions(count, direction).columns;
}

/** Every rendered node in a group's downward entity: the box, its direct
 * children, and (recursively) boxes parented by those children + their items.
 * Moving any part of this entity must move all of it by the same delta. */
export function collectGroupEntityNodeIds(
  groupId: string,
  groups: GroupFlowNode[],
): Set<string> {
  const entity = new Set<string>();
  const seenGroups = new Set<string>();
  const queue = [groupId];
  while (queue.length > 0) {
    const gid = queue.pop()!;
    if (seenGroups.has(gid)) continue;
    seenGroups.add(gid);
    const group = groups.find((candidate) => candidate.id === gid);
    if (!group) continue;
    entity.add(gid);
    for (const childId of group.data.childIds) {
      entity.add(childId);
      for (const descendant of groups) {
        if (descendant.data.parentId === childId && !seenGroups.has(descendant.id)) {
          queue.push(descendant.id);
        }
      }
    }
  }
  return entity;
}

/** Rendered boxes/items below an atlas card (its own group and everything in it). */
export function collectDescendantNodeIdsForAtlas(
  atlasId: string,
  groups: GroupFlowNode[],
): Set<string> {
  const entity = new Set<string>();
  const seenGroups = new Set<string>();
  const queue = [atlasId];
  while (queue.length > 0) {
    const parentId = queue.pop()!;
    for (const group of groups) {
      if (group.data.parentId !== parentId || seenGroups.has(group.id)) continue;
      seenGroups.add(group.id);
      entity.add(group.id);
      for (const childId of group.data.childIds) {
        entity.add(childId);
        queue.push(childId);
      }
    }
  }
  entity.delete(atlasId);
  return entity;
}

/** Smallest-area rendered box directly containing this child, if any. */
export function innermostContainingGroup(
  childId: string,
  groups: GroupFlowNode[],
): GroupFlowNode | null {
  let best: GroupFlowNode | null = null;
  let bestArea = Infinity;
  for (const group of groups) {
    if (!group.data.childIds.includes(childId)) continue;
    const size = nodeSize(group);
    const area = size.width * size.height;
    if (area < bestArea) {
      bestArea = area;
      best = group;
    }
  }
  return best;
}

/** Clamp a card position so the whole card remains inside its rendered box. */
export function clampPositionInsideBox(
  position: { x: number; y: number },
  size: { width: number; height: number },
  box: FlowRect,
  padding = MANUAL_GROUP_PADDING,
  topPadding = MANUAL_GROUP_TOP_PADDING,
): { x: number; y: number } {
  const minX = box.x + padding;
  const minY = box.y + topPadding;
  const maxX = Math.max(minX, box.x + box.width - padding - size.width);
  const maxY = Math.max(minY, box.y + box.height - padding - size.height);
  return {
    x: Math.min(maxX, Math.max(minX, position.x)),
    y: Math.min(maxY, Math.max(minY, position.y)),
  };
}

/**
 * Pick a clear top-left corner for a matrix of `columns × rows` cells.
 *
 * The grid first sits flush against the parent on the requested growth side
 * (right for `LR`, below for `TB`), then slides only as far as needed to clear
 * nearby cards. Growth-direction sides win ties, so a cluster stays near its
 * parent instead of jumping across the canvas. Shared by base-projection
 * packing, one-off expansion layout and the strict matrix guardrail.
 */
function chooseMatrixPlacement(
  anchor: FlowRect,
  totalWidth: number,
  totalHeight: number,
  gap: number,
  obstacles: FlowRect[],
  direction: "TB" | "LR",
): { x: number; y: number } {
  const origins = {
    right: { x: anchor.x + anchor.width + gap, y: anchor.y },
    left: { x: anchor.x - gap - totalWidth, y: anchor.y },
    below: { x: anchor.x, y: anchor.y + anchor.height + gap },
    above: { x: anchor.x, y: anchor.y - gap - totalHeight },
  };
  const sides =
    direction === "LR"
      ? (["right", "below", "above", "left"] as const)
      : (["below", "right", "left", "above"] as const);
  const sidePenalty = (index: number) =>
    index === 0
      ? 0
      : index === 1
        ? Math.min(totalWidth, totalHeight) * 0.08
        : Math.min(totalWidth, totalHeight) * 0.5;
  let best = {
    x: origins.right.x,
    y: origins.right.y,
    cost: Number.POSITIVE_INFINITY,
  };
  sides.forEach((side, index) => {
    let x = origins[side].x;
    let y = origins[side].y;
    for (let pass = 0; pass < 8; pass += 1) {
      const hits = obstacles.filter((obstacle) =>
        rectsOverlap({ x, y, width: totalWidth, height: totalHeight }, obstacle),
      );
      if (hits.length === 0) break;
      if (side === "right") x = Math.max(x, ...hits.map((hit) => hit.x + hit.width + gap));
      else if (side === "left") x = Math.min(x, ...hits.map((hit) => hit.x - gap - totalWidth));
      else if (side === "below") y = Math.max(y, ...hits.map((hit) => hit.y + hit.height + gap));
      else y = Math.min(y, ...hits.map((hit) => hit.y - gap - totalHeight));
    }
    const distance = Math.abs(x - origins[side].x) + Math.abs(y - origins[side].y);
    const cost = distance + sidePenalty(index);
    if (cost < best.cost) best = { x, y, cost };
  });
  return { x: best.x, y: best.y };
}

/** Every rendered descendant of a node, following CONTAINS edges. */
function collectSubtree(
  id: string,
  childrenByParent: Map<string, string[]>,
  known: Set<string>,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current) || !known.has(current)) continue;
    seen.add(current);
    result.push(current);
    const children = childrenByParent.get(current);
    if (children) stack.push(...children);
  }
  return result;
}

interface MatrixBlock {
  /** Direct child whose rendered subtree the block represents. */
  id: string;
  ids: string[];
  bounds: FlowRect;
  items: { id: string; x: number; y: number }[];
}

/**
 * Strict matrix guardrail.
 *
 * A generated cluster of three or more rendered children must occupy at least
 * two rows *and* two columns (three or more required to be two-dimensional).
 * If a layout pass ever leaves the children in one straight row/column — for
 * example after a nested child expands and the existing siblings stay on the
 * old Dagre rank — the whole cluster is repacked into the balanced matrix,
 * moving each child's rendered subtree as one block so nothing tears apart.
 * Returns `true` when it rewrote the positions.
 */
export function enforceBalancedMatrix(
  ids: string[],
  positions: Map<string, { x: number; y: number }>,
  sizes: Map<string, { width: number; height: number }>,
  direction: "TB" | "LR",
  options: {
    anchorId?: string;
    descendantsOf?: (id: string) => string[];
  } = {},
): boolean {
  const memberIds = Array.from(new Set(ids)).filter(
    (id) => positions.has(id) && sizes.has(id),
  );
  if (memberIds.length < 3) return false;

  const quantize = (value: number) => Math.round(value / 4);
  const xs = new Set(memberIds.map((id) => quantize(positions.get(id)!.x)));
  const ys = new Set(memberIds.map((id) => quantize(positions.get(id)!.y)));
  if (xs.size > 1 && ys.size > 1) return false;

  const memberSet = new Set(memberIds);
  const blockOf = (id: string) => {
    const extra = (options.descendantsOf?.(id) ?? []).filter(
      (entry) => !memberSet.has(entry),
    );
    const blockIds = Array.from(new Set([id, ...extra])).filter((entry) =>
      positions.has(entry),
    );
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const entry of blockIds) {
      const position = positions.get(entry)!;
      const size = sizes.get(entry) ?? { width: 215, height: 62 };
      minX = Math.min(minX, position.x);
      minY = Math.min(minY, position.y);
      maxX = Math.max(maxX, position.x + size.width);
      maxY = Math.max(maxY, position.y + size.height);
    }
    return {
      left: minX,
      top: minY,
      width: maxX - minX,
      height: maxY - minY,
      items: blockIds.map((entry) => ({
        id: entry,
        ...positions.get(entry)!,
      })),
    };
  };

  const blocks = memberIds.map(blockOf);
  const ordered = blocks
    .map((block, index) => ({ block, index }))
    .sort(
      (a, b) =>
        (ys.size === 1
          ? a.block.left - b.block.left
          : a.block.top - b.block.top) || a.index - b.index,
    )
    .map((entry) => entry.block);

  const excluded = new Set<string>();
  for (const block of ordered) {
    for (const item of block.items) excluded.add(item.id);
  }
  if (options.anchorId) excluded.add(options.anchorId);

  const obstacles: FlowRect[] = [];
  for (const [id, position] of positions) {
    if (excluded.has(id)) continue;
    const size = sizes.get(id);
    if (!size) continue;
    obstacles.push({
      x: position.x - 40,
      y: position.y - 40,
      width: size.width + 80,
      height: size.height + 80,
    });
  }

  const anchorPosition = options.anchorId
    ? positions.get(options.anchorId)
    : undefined;
  const anchorSize = options.anchorId ? sizes.get(options.anchorId) : undefined;
  const anchor: FlowRect =
    anchorPosition && anchorSize
      ? {
          x: anchorPosition.x,
          y: anchorPosition.y,
          width: anchorSize.width,
          height: anchorSize.height,
        }
      : {
          x: Math.min(...ordered.map((block) => block.left)),
          y: Math.min(...ordered.map((block) => block.top)),
          width:
            Math.max(...ordered.map((block) => block.left + block.width)) -
            Math.min(...ordered.map((block) => block.left)),
          height:
            Math.max(...ordered.map((block) => block.top + block.height)) -
            Math.min(...ordered.map((block) => block.top)),
        };

  const gap = 20;
  const { columns, rows } = matrixDimensions(ordered.length, direction);
  const stepX = Math.max(...ordered.map((block) => block.width)) + gap;
  const stepY = Math.max(...ordered.map((block) => block.height)) + gap;
  const origin = chooseMatrixPlacement(
    anchor,
    columns * stepX - gap,
    rows * stepY - gap,
    gap,
    obstacles,
    direction,
  );

  ordered.forEach((block, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const targetX = origin.x + column * stepX + (stepX - gap - block.width) / 2;
    // Top-align rows so siblings in the same row share a baseline even when a
    // subtree block is taller than its neighbours.
    const targetY = origin.y + row * stepY;
    const dx = targetX - block.left;
    const dy = targetY - block.top;
    if (dx === 0 && dy === 0) return;
    for (const item of block.items) {
      const position = positions.get(item.id)!;
      position.x = item.x + dx;
      position.y = item.y + dy;
    }
  });
  return true;
}

function sideAnchor(rect: FlowRect, side: ConnectionSide): { x: number; y: number } {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  switch (side) {
    case Position.Top:
      return { x: centerX, y: rect.y };
    case Position.Right:
      return { x: rect.x + rect.width, y: centerY };
    case Position.Bottom:
      return { x: centerX, y: rect.y + rect.height };
    case Position.Left:
      return { x: rect.x, y: centerY };
  }
}

export function minimumDistanceHandles(
  renderedById: Map<string, GraphFlowNode>,
  sourceId: string,
  targetId: string,
  rank = 0,
): { sourceHandle?: string; targetHandle?: string } {
  const sourceNode = renderedById.get(sourceId);
  const targetNode = renderedById.get(targetId);
  if (!sourceNode || !targetNode) return {};

  const sourceRect = flowRect(sourceNode);
  const targetRect = flowRect(targetNode);
  const candidates: {
    sourceSide: ConnectionSide;
    targetSide: ConnectionSide;
    distance: number;
  }[] = [];

  for (const candidateSourceSide of CONNECTION_SIDES) {
    const sourceAnchor = sideAnchor(sourceRect, candidateSourceSide);
    for (const candidateTargetSide of CONNECTION_SIDES) {
      const targetAnchor = sideAnchor(targetRect, candidateTargetSide);
      candidates.push({
        sourceSide: candidateSourceSide,
        targetSide: candidateTargetSide,
        distance: Math.hypot(sourceAnchor.x - targetAnchor.x, sourceAnchor.y - targetAnchor.y),
      });
    }
  }

  // Parallel relations between the same pair take successive side pairs, so
  // their labels land at different points instead of stacking on one line.
  candidates.sort((a, b) => a.distance - b.distance);
  const chosen = candidates[Math.min(Math.max(0, rank), candidates.length - 1)];

  return {
    sourceHandle: `source-${chosen.sourceSide}`,
    targetHandle: `target-${chosen.targetSide}`,
  };
}


/** Overlay optional one-level expansions on top of the view's base graph. */
export function mergeExpansions(
  base: GraphResponse | null,
  expansions: Record<string, GraphChildrenResponse>,
): GraphResponse | null {
  if (!base) return null;
  const payloads = Object.values(expansions);
  if (payloads.length === 0) return base;

  const nodeMap = new Map(base.nodes.map((node) => [node.id, node]));
  const edgeMap = new Map(base.edges.map((edge) => [edge.id, edge]));
  for (const payload of payloads) {
    for (const node of payload.nodes) nodeMap.set(node.id, node);
    for (const edge of payload.edges) edgeMap.set(edge.id, edge);
  }
  const nodes = [...nodeMap.values()];
  const present = new Set(nodes.map((node) => node.id));
  const edges = [...edgeMap.values()].filter(
    (edge) => present.has(edge.source_id) && present.has(edge.target_id),
  );
  return {
    ...base,
    nodes,
    edges,
    meta: { ...base.meta, shown_nodes: nodes.length, shown_edges: edges.length },
  };
}

export function buildNodes(
  nodes: GraphNode[],
  edges: GraphEdge[],
  direction: "TB" | "LR",
): AtlasFlowNode[] {
  if (nodes.length === 0) return [];
  const graph = new graphlib.Graph();
  graph.setGraph({
    rankdir: direction,
    nodesep: direction === "LR" ? 22 : 30,
    ranksep: direction === "LR" ? 56 : 46,
    marginx: 24,
    marginy: 24,
  });
  graph.setDefaultEdgeLabel(() => ({}));

  const present = new Set<string>();
  for (const node of nodes) {
    present.add(node.id);
    const visual = nodeVisual(node.type);
    graph.setNode(node.id, { width: visual.width, height: visual.height });
  }
  for (const edge of edges) {
    if (present.has(edge.source_id) && present.has(edge.target_id)) {
      graph.setEdge(edge.source_id, edge.target_id);
    }
  }

  layout(graph);

  const flowNodes = nodes.map((node) => {
    const visual = nodeVisual(node.type);
    const point = graph.hasNode(node.id) ? graph.node(node.id) : null;
    return {
      id: node.id,
      type: "atlas",
      position: {
        x: (point?.x ?? 0) - visual.width / 2,
        y: (point?.y ?? 0) - visual.height / 2,
      },
      data: { node },
      width: visual.width,
      height: visual.height,
      handles: nodeHandles(visual.width, visual.height),
      // Cards always paint above generated group boundaries, which sit at -1.
      zIndex: 1,
      style: { width: visual.width, height: visual.height },
    } satisfies AtlasFlowNode;
  });
  packContainedMatrix(flowNodes, edges, direction);
  packRootMatrix(flowNodes, edges, direction);
  return flowNodes;
}

/**
 * Pack every rendered containment cluster into a balanced matrix.
 *
 * Dagre gives all direct children of one parent the same rank, so a folder
 * with many files becomes one long row/column. This post-pass repacks each
 * cluster (three or more rendered direct children) beside its parent. Children
 * that have rendered descendants are moved as **whole subtree blocks**, so a
 * nested folder is never torn apart; deepest clusters are packed first and the
 * outer clusters then size their cells to the already-packed blocks. A grid
 * that would cover an unrelated card slides to the nearest clear side instead
 * of falling back to a one-directional Dagre run.
 */
export function packContainedMatrix(
  flowNodes: AtlasFlowNode[],
  edges: GraphEdge[],
  direction: "TB" | "LR",
): void {
  const byId = new Map(flowNodes.map((node) => [node.id, node]));
  const known = new Set(byId.keys());
  const childrenByParent = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.type !== "CONTAINS" || edge.source_id === edge.target_id) continue;
    if (!byId.has(edge.source_id) || !byId.has(edge.target_id)) continue;
    const list = childrenByParent.get(edge.source_id) ?? [];
    if (!list.includes(edge.target_id)) list.push(edge.target_id);
    childrenByParent.set(edge.source_id, list);
  }

  // Depth lets inner clusters settle first; their compact bounds then become
  // the cell size of the surrounding cluster.
  const depths = new Map<string, number>();
  const roots = new Set(known);
  for (const childIds of childrenByParent.values()) {
    for (const id of childIds) roots.delete(id);
  }
  const queue = [...roots];
  for (const id of queue) depths.set(id, 0);
  while (queue.length > 0) {
    const id = queue.shift()!;
    const depth = depths.get(id) ?? 0;
    for (const child of childrenByParent.get(id) ?? []) {
      if (depths.has(child)) continue;
      depths.set(child, depth + 1);
      queue.push(child);
    }
  }

  const clusters = [...childrenByParent.entries()]
    .filter(([parentId, childIds]) => childIds.length >= 3 && byId.has(parentId))
    .map(([parentId, childIds]) => ({
      parentId,
      childIds,
      depth: depths.get(parentId) ?? 0,
    }))
    .sort(
      (a, b) =>
        b.depth - a.depth || b.childIds.length - a.childIds.length,
    );

  // Leave room for generated box padding on both sides plus a visible margin;
  // increasing only rendered rectangles would overlap without moving contents.
  const gap = 40;
  for (const { parentId, childIds } of clusters) {
    const parent = byId.get(parentId);
    if (!parent) continue;

    const blocks: MatrixBlock[] = childIds.map((id) => {
      const ids = collectSubtree(id, childrenByParent, known);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const items = ids.map((entry) => {
        const node = byId.get(entry)!;
        const size = nodeSize(node);
        minX = Math.min(minX, node.position.x);
        minY = Math.min(minY, node.position.y);
        maxX = Math.max(maxX, node.position.x + size.width);
        maxY = Math.max(maxY, node.position.y + size.height);
        return { id: entry, x: node.position.x, y: node.position.y };
      });
      return {
        id,
        ids,
        bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
        items,
      };
    });
    if (blocks.length < 3) continue;

    const members = new Set<string>([parentId]);
    for (const block of blocks) {
      for (const id of block.ids) members.add(id);
    }
    const obstacles: FlowRect[] = flowNodes
      .filter((node) => !members.has(node.id))
      .map((node) => {
        const rect = flowRect(node);
        return {
          x: rect.x - 16,
          y: rect.y - 16,
          width: rect.width + 32,
          height: rect.height + 32,
        };
      });

    const { columns } = matrixDimensions(blocks.length, direction);
    const rows = Math.ceil(blocks.length / columns);
    // Size each column/row from the blocks it actually holds. Using the single
    // widest subtree for every column made nested clusters compound: a 1.7k
    // folder forced a 3.4k parent, which forced a 9k grandparent.
    const columnWidths = new Array<number>(columns).fill(0);
    const rowHeights = new Array<number>(rows).fill(0);
    blocks.forEach((block, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      columnWidths[column] = Math.max(columnWidths[column], block.bounds.width);
      rowHeights[row] = Math.max(rowHeights[row], block.bounds.height);
    });
    const columnOffsets: number[] = [];
    let runningX = 0;
    for (const width of columnWidths) {
      columnOffsets.push(runningX);
      runningX += width + gap;
    }
    const rowOffsets: number[] = [];
    let runningY = 0;
    for (const height of rowHeights) {
      rowOffsets.push(runningY);
      runningY += height + gap;
    }
    const totalWidth = runningX - gap;
    const totalHeight = runningY - gap;
    const parentRect = flowRect(parent);
    const origin = chooseMatrixPlacement(
      parentRect,
      totalWidth,
      totalHeight,
      gap,
      obstacles,
      direction,
    );

    blocks.forEach((block, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      // Centre narrow blocks inside their own column; rows stay top-aligned.
      const targetX =
        origin.x +
        columnOffsets[column] +
        (columnWidths[column] - block.bounds.width) / 2;
      // Top-align rows; see the guardrail above.
      const targetY = origin.y + rowOffsets[row];
      const dx = targetX - block.bounds.x;
      const dy = targetY - block.bounds.y;
      for (const item of block.items) {
        const node = byId.get(item.id)!;
        node.position = { x: item.x + dx, y: item.y + dy };
      }
    });
  }
}

/**
 * Universal matrix rule for top-level items.
 *
 * Same-parent clusters are matrix-packed inside their boxes by
 * `packContainedMatrix`. Everything else — roots whose parents are not
 * rendered, focus/guided-question graphs where every item has a different
 * (absent) parent, disconnected components — is packed here: each root's
 * whole rendered subtree becomes one block and the blocks form a balanced
 * matrix (per-column widths / per-row heights, compact gap). No box is
 * synthesized for these items and no containment clamp applies to them;
 * they simply sit close together.
 */
export function packRootMatrix(
  flowNodes: AtlasFlowNode[],
  edges: GraphEdge[],
  direction: "TB" | "LR",
): void {
  if (flowNodes.length < 2) return;
  const byId = new Map(flowNodes.map((node) => [node.id, node]));
  const known = new Set(byId.keys());
  const childrenByParent = new Map<string, string[]>();
  const childIds = new Set<string>();
  for (const edge of edges) {
    if (edge.type !== "CONTAINS" || edge.source_id === edge.target_id) continue;
    if (!byId.has(edge.source_id) || !byId.has(edge.target_id)) continue;
    const list = childrenByParent.get(edge.source_id) ?? [];
    if (!list.includes(edge.target_id)) list.push(edge.target_id);
    childrenByParent.set(edge.source_id, list);
    childIds.add(edge.target_id);
  }
  const roots = flowNodes.filter((node) => !childIds.has(node.id));
  if (roots.length < 2) return;

  const blocks: (MatrixBlock & { centerX: number; centerY: number })[] = roots.map((root) => {
    const ids = collectSubtree(root.id, childrenByParent, known);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const items = ids.map((entry) => {
      const node = byId.get(entry)!;
      const size = nodeSize(node);
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + size.width);
      maxY = Math.max(maxY, node.position.y + size.height);
      return { id: entry, x: node.position.x, y: node.position.y };
    });
    return {
      id: root.id,
      ids,
      bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
      items,
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
    };
  });

  // Reading order follows the current layout direction: LR keeps Dagre rank
  // columns left-to-right, TB keeps ranks top-to-bottom.
  blocks.sort((a, b) =>
    direction === "LR"
      ? a.centerX - b.centerX || a.centerY - b.centerY || a.id.localeCompare(b.id)
      : a.centerY - b.centerY || a.centerX - b.centerX || a.id.localeCompare(b.id),
  );

  let originX = Infinity;
  let originY = Infinity;
  for (const node of flowNodes) {
    originX = Math.min(originX, node.position.x);
    originY = Math.min(originY, node.position.y);
  }
  if (!Number.isFinite(originX)) return;

  const gap = 40;
  const { columns } = matrixDimensions(blocks.length, direction);
  const rows = Math.ceil(blocks.length / columns);
  const columnWidths = new Array<number>(columns).fill(0);
  const rowHeights = new Array<number>(rows).fill(0);
  blocks.forEach((block, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    columnWidths[column] = Math.max(columnWidths[column], block.bounds.width);
    rowHeights[row] = Math.max(rowHeights[row], block.bounds.height);
  });
  const columnOffsets: number[] = [];
  let runningX = originX;
  for (const width of columnWidths) {
    columnOffsets.push(runningX);
    runningX += width + gap;
  }
  const rowOffsets: number[] = [];
  let runningY = originY;
  for (const height of rowHeights) {
    rowOffsets.push(runningY);
    runningY += height + gap;
  }

  blocks.forEach((block, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const targetX =
      columnOffsets[column] + (columnWidths[column] - block.bounds.width) / 2;
    const targetY = rowOffsets[row];
    const dx = targetX - block.bounds.x;
    const dy = targetY - block.bounds.y;
    if (dx === 0 && dy === 0) return;
    for (const item of block.items) {
      const node = byId.get(item.id)!;
      node.position = { x: item.x + dx, y: item.y + dy };
    }
  });
}

/**
 * Lay out one expansion locally around its parent.
 *
 * Existing nodes are never moved by the first pass, so expanding a card does
 * not reshuffle the graph the user is reading. New children are packed into a
 * compact balanced matrix on the least crowded side of the parent
 * (right/left/below/above), then shifted away from existing cards until they
 * no longer overlap.
 *
 * A strict guardrail runs afterwards: if the *whole* rendered child set (new
 * plus pre-existing siblings) is still one straight row/column, the cluster is
 * repacked into the balanced matrix around the parent. This is what stops a
 * nested expansion from collapsing back into a single Dagre rank.
 */
export function layoutExpansion(
  payload: GraphChildrenResponse,
  positions: Map<string, { x: number; y: number }>,
  sizes: Map<string, { width: number; height: number }>,
  direction: "TB" | "LR",
  expansions?: Record<string, GraphChildrenResponse>,
): void {
  const parentPos = positions.get(payload.parent_id);
  const parentNode = payload.parent;
  if (!parentPos || !parentNode) return;

  const parentSize = sizes.get(payload.parent_id) ?? nodeVisual(parentNode.type);
  const newNodes = payload.nodes.filter((node) => !positions.has(node.id));

  if (newNodes.length > 0) {
    const gap = 20;
    // Generated boxes use 18px padding; this reserve keeps a new expansion box
    // from touching the card cluster (and its automatic group box) next to it.
    const clearance = 40;
    const { columns, rows } = matrixDimensions(newNodes.length, direction);
    const childSizes = new Map<string, { width: number; height: number }>();
    let cellWidth = 0;
    let cellHeight = 0;
    for (const node of newNodes) {
      const size = sizes.get(node.id) ?? nodeVisual(node.type);
      childSizes.set(node.id, size);
      cellWidth = Math.max(cellWidth, size.width);
      cellHeight = Math.max(cellHeight, size.height);
    }
    const stepX = cellWidth + gap;
    const stepY = cellHeight + gap;

    const existing: FlowRect[] = [];
    for (const [id, position] of positions) {
      if (id === payload.parent_id || childSizes.has(id)) continue;
      const size = sizes.get(id);
      if (!size) continue;
      existing.push({
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
      });
    }
    const obstacles = existing.map((rect) => ({
      x: rect.x - clearance,
      y: rect.y - clearance,
      width: rect.width + clearance * 2,
      height: rect.height + clearance * 2,
    }));

    const origin = chooseMatrixPlacement(
      {
        x: parentPos.x,
        y: parentPos.y,
        width: parentSize.width,
        height: parentSize.height,
      },
      columns * stepX - gap,
      rows * stepY - gap,
      gap,
      obstacles,
      direction,
    );

    newNodes.forEach((node, index) => {
      const size = childSizes.get(node.id)!;
      const column = index % columns;
      const row = Math.floor(index / columns);
      positions.set(node.id, {
        x: origin.x + column * stepX + (cellWidth - size.width) / 2,
        y: origin.y + row * stepY + (cellHeight - size.height) / 2,
      });
    });
  }

  const descendantCache = new Map<string, string[]>();
  const descendantsOf = (id: string): string[] => {
    const cached = descendantCache.get(id);
    if (cached) return cached;
    const result: string[] = [];
    const seen = new Set<string>();
    const stack = [...(expansions?.[id]?.nodes.map((node) => node.id) ?? [])];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      result.push(current);
      for (const child of expansions?.[current]?.nodes ?? []) {
        stack.push(child.id);
      }
    }
    descendantCache.set(id, result);
    return result;
  };

  enforceBalancedMatrix(
    payload.nodes.map((node) => node.id),
    positions,
    sizes,
    direction,
    { anchorId: payload.parent_id, descendantsOf },
  );
}

export interface RollupMemberInfo {
  source_id: string;
  target_id: string;
  source_anchor?: string;
  target_anchor?: string;
  source_anchors?: string[];
  target_anchors?: string[];
  type?: string;
  edge_id?: string;
  count?: number;
}

/** Read a bounded id list from roll-up metadata without trusting its shape. */
function readAnchorList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const anchors = value.filter((entry): entry is string => typeof entry === "string");
  return anchors.length > 0 ? anchors : undefined;
}

/** A graph edge plus the number of underlying relations it represents. */
export type AggregatedGraphEdge = GraphEdge & { renderAggregateCount?: number };

function readRollupMembers(edge: GraphEdge): RollupMemberInfo[] {
  const raw = (edge.metadata as { members?: unknown } | undefined)?.members;
  if (!Array.isArray(raw)) return [];
  const members: RollupMemberInfo[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.source_id !== "string" || typeof record.target_id !== "string") {
      continue;
    }
    members.push({
      source_id: record.source_id,
      target_id: record.target_id,
      source_anchor:
        typeof record.source_anchor === "string" ? record.source_anchor : undefined,
      target_anchor:
        typeof record.target_anchor === "string" ? record.target_anchor : undefined,
      source_anchors: readAnchorList(record.source_anchors),
      target_anchors: readAnchorList(record.target_anchors),
      type: typeof record.type === "string" ? record.type : undefined,
      edge_id: typeof record.edge_id === "string" ? record.edge_id : undefined,
      count:
        typeof record.count === "number" && Number.isFinite(record.count)
          ? Math.max(1, Math.round(record.count))
          : 1,
    });
  }
  return members;
}

/** Number of real relations represented by one drawn arrow. */
function aggregateCountOf(edge: GraphEdge): number {
  const explicit = (edge as AggregatedGraphEdge).renderAggregateCount;
  if (typeof explicit === "number" && Number.isFinite(explicit) && explicit > 0) {
    return explicit;
  }
  const metadata = edge.metadata as { rollup?: unknown; count?: unknown } | undefined;
  if (metadata?.rollup === true && typeof metadata.count === "number") {
    return Math.max(1, Math.round(metadata.count));
  }
  return 1;
}

function relationNoun(type: string): string {
  switch (type) {
    case "CALLS":
    case "HANDLES":
    case "TESTS":
      return "calls";
    case "IMPORTS":
      return "imports";
    case "REQUESTS":
      return "requests";
    case "PASSES_DATA_TO":
    case "RETURNS_TO":
    case "READS_FROM":
    case "WRITES_TO":
      return "data links";
    case "USES":
    case "EXTENDS":
    case "IMPLEMENTS":
      return "references";
    default:
      return "relations";
  }
}

/** Caption for an arrow, using a total when several relations collapsed into it. */
export function aggregateEdgeLabel(edge: GraphEdge): string {
  const count = aggregateCountOf(edge);
  return count > 1
    ? `${count} ${relationNoun(edge.type)}`
    : edgeTypeLabel(edge.type);
}

function resolveRollupEndpoint(
  id: string,
  anchor: string | undefined,
  anchors: string[] | undefined,
  fallback: string,
  present: Set<string>,
): string {
  if (present.has(id)) return id;
  if (anchor && present.has(anchor)) return anchor;
  for (const candidate of anchors ?? []) {
    if (present.has(candidate)) return candidate;
  }
  return fallback;
}

/**
 * Re-anchor a folder-level roll-up arrow onto the cards that are visible now.
 *
 * The backend remembers each underlying relation's endpoints and their nearest
 * renderable container. While a parent stays collapsed the aggregate arrow is
 * kept. Once a child card is rendered, the arrow leaves the parent and lands on
 * that child; when both ends are visible it becomes a specific child-to-child
 * arrow. Duplicate effective pairs of the same type merge into one arrow with a
 * total count.
 */
export function reanchorRollupEdge(
  edge: GraphEdge,
  present: Set<string>,
): AggregatedGraphEdge[] {
  const members = readRollupMembers(edge);
  if (members.length === 0) {
    const count = aggregateCountOf(edge);
    return count > 1 ? [{ ...edge, renderAggregateCount: count }] : [edge];
  }
  const metadata = (edge.metadata ?? {}) as Record<string, unknown>;
  const baseMetadata = { ...metadata };
  delete baseMetadata.members;

  const groups = new Map<string, AggregatedGraphEdge>();
  const addGroup = (
    source: string,
    target: string,
    type: string,
    count: number,
    id: string,
  ) => {
    if (!source || !target || source === target) return;
    const key = `${source}\u0000${target}\u0000${type}`;
    const existing = groups.get(key);
    if (existing) {
      existing.renderAggregateCount =
        (existing.renderAggregateCount ?? 1) + count;
      return;
    }
    groups.set(key, {
      ...edge,
      id,
      source_id: source,
      target_id: target,
      type,
      metadata: {
        ...baseMetadata,
        aggregated: count > 1,
        rollup: false,
        rollup_parent: edge.id,
        count,
      },
      renderAggregateCount: count,
    });
  };

  let represented = 0;
  for (const member of members) {
    const count = member.count ?? 1;
    represented += count;
    addGroup(
      resolveRollupEndpoint(
        member.source_id,
        member.source_anchor,
        member.source_anchors,
        edge.source_id,
        present,
      ),
      resolveRollupEndpoint(
        member.target_id,
        member.target_anchor,
        member.target_anchors,
        edge.target_id,
        present,
      ),
      member.type ?? edge.type,
      count,
      member.edge_id ?? edge.id,
    );
  }

  // Members are bounded. Anything left over represents relations whose
  // children are still hidden, so keep them on the parent-to-parent arrow.
  const total =
    typeof metadata.count === "number" && Number.isFinite(metadata.count)
      ? Math.max(represented, Math.round(metadata.count))
      : represented;
  const residual = total - represented;
  if (residual > 0) {
    const sourceTypes = Array.isArray(metadata.source_types)
      ? metadata.source_types
      : [];
    const fallbackType =
      typeof sourceTypes[0] === "string" ? sourceTypes[0] : edge.type;
    addGroup(
      edge.source_id,
      edge.target_id,
      fallbackType,
      residual,
      edge.id,
    );
  }

  // Every member resolved inside one visible card, so the relationship is
  // internal to that card now. Do not resurrect it as a parent-to-parent arrow.
  if (groups.size === 0) return [];
  const changed = [...groups.values()].some(
    (group) =>
      group.source_id !== edge.source_id || group.target_id !== edge.target_id,
  );
  return changed || groups.size > 1 ? [...groups.values()] : [edge];
}

/**
 * Collapse repeated relations of the same type between the same two cards.
 *
 * A folder pair can contain dozens of separate calls or imports. Drawing one
 * arrow per relation produces a bundle of near-identical strokes and labels, so
 * they are represented by one arrow carrying the summed count instead. The
 * representative keeps a real relation id, which lets the inspector open one of
 * the underlying relations. CONTAINS is structural and never merged.
 */
export function mergeParallelRelations(
  edges: GraphEdge[],
  preferredId?: string | null,
): AggregatedGraphEdge[] {
  const order: string[] = [];
  const groups = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    const key =
      edge.type === "CONTAINS"
        ? `contains\u0000${edge.id}`
        : `${edge.source_id}\u0000${edge.target_id}\u0000${edge.type}`;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
      order.push(key);
    }
    list.push(edge);
  }

  const merged: AggregatedGraphEdge[] = [];
  for (const key of order) {
    const list = groups.get(key)!;
    if (list.length === 1) {
      merged.push(list[0]);
      continue;
    }
    const representative =
      list.find((edge) => edge.id === preferredId) ?? list[0];
    const total = list.reduce((sum, edge) => sum + aggregateCountOf(edge), 0);
    merged.push({
      ...representative,
      metadata: { ...representative.metadata, aggregated: total > 1 },
      renderAggregateCount: total,
    });
  }
  return merged;
}

/**
 * Retention guardrail for a transiently empty recompute. Recovery is deliberately
 * conditional: source relations must exist, every endpoint must still render,
 * and known relation types must not currently be filtered. Truly empty graphs,
 * removed endpoints, and intentional filters stay empty. Cached arrows are
 * restored only when a non-empty `produced` result is accidentally lost.
 */
export function recoverRenderedEdgesIfEmpty(
  produced: Edge[],
  previous: Edge[],
  renderedIds: Set<string>,
  hiddenEdgeTypes: Set<string>,
  hasSourceEdges: boolean,
): Edge[] {
  if (produced.length > 0) return produced;
  if (previous.length === 0 || !hasSourceEdges) return produced;

  const canRestoreRenderedEdge = (edge: Edge): boolean => {
    if (!renderedIds.has(edge.source) || !renderedIds.has(edge.target)) return false;
    const data = edge.data as { edge?: GraphEdge } | undefined;
    const type = data?.edge?.type;
    if (type && hiddenEdgeTypes.has(type)) return false;
    return true;
  };
  return previous.filter(canRestoreRenderedEdge);
}

export function layoutEdges(
  renderedNodes: GraphFlowNode[],
  edges: GraphEdge[],
  hiddenEdgeTypes: Set<string>,
  activeNodeId: string | null,
  selectedEdgeId: string | null,
  groups?: GroupFlowNode[],
): Edge[] {
  const groupedChildParent = new Map<string, string>();
  for (const group of groups ?? []) {
    for (const childId of group.data.childIds) groupedChildParent.set(childId, group.id);
  }
  const renderedById = new Map(renderedNodes.map((node) => [node.id, node]));
  const present = new Set(renderedById.keys());
  for (const group of groups ?? []) {
    present.add(group.id);
    if (!renderedById.has(group.id)) renderedById.set(group.id, group);
  }
  const visible = mergeParallelRelations(
    edges
      .filter(
        (edge) =>
          present.has(edge.source_id) &&
          present.has(edge.target_id) &&
          !hiddenEdgeTypes.has(edge.type) &&
          // Per-child CONTAINS arrows are collapsed into one arrow to the boundary.
          !(edge.type === "CONTAINS" && groupedChildParent.has(edge.target_id)),
      )
      .flatMap((edge) => reanchorRollupEdge(edge, present)),
    selectedEdgeId,
  );
  const allowGlobalLabels = visible.length <= 80;
  const allowGlobalAnimation = visible.length <= 40;

  // Collapse identical parent <-> child relations into one arrow to the
  // boundary. Only when every relation has the same type and direction; mixed
  // relations stay per item. Cross links between groups are never swallowed.
  const aggregatedIds = new Set<string>();
  const aggregateEdges: Edge[] = [];
  for (const group of groups ?? []) {
    const parentId = group.data.parentId;
    if (!parentId) continue;
    const children = new Set(group.data.childIds);
    const related = visible.filter(
      (edge) =>
        edge.type !== "CONTAINS" &&
        !aggregatedIds.has(edge.id) &&
        ((edge.source_id === parentId && children.has(edge.target_id)) ||
          (edge.target_id === parentId && children.has(edge.source_id))),
    );
    if (related.length < 2) continue;
    const signatures = new Set(
      related.map(
        (edge) => `${edge.type}:${edge.source_id === parentId ? "out" : "in"}`,
      ),
    );
    if (signatures.size !== 1) continue;
    const sample = related[0];
    const outward = sample.source_id === parentId;
    const visual = edgeVisual(sample.type);
    const aggregateSource = outward ? parentId : group.id;
    const aggregateTarget = outward ? group.id : parentId;
    const relatedCount = related.reduce(
      (sum, edge) => sum + aggregateCountOf(edge),
      0,
    );
    related.forEach((edge) => aggregatedIds.add(edge.id));
    aggregateEdges.push({
      id: `${group.id}-aggregate-${sample.type}`,
      source: aggregateSource,
      target: aggregateTarget,
      ...minimumDistanceHandles(renderedById, aggregateSource, aggregateTarget),
      type: "atlas",
      animated: false,
      label:
        relatedCount > 1
          ? `${relatedCount} ${relationNoun(sample.type)}`
          : edgeTypeLabel(sample.type),
      labelStyle: { fill: "hsl(var(--foreground))", fontSize: 12, fontWeight: 500 },
      labelBgStyle: { fill: "hsl(var(--card))", fillOpacity: 0.94 },
      labelBgPadding: [3, 2] as [number, number],
      labelBgBorderRadius: 2,
      style: {
        stroke: visual.color,
        strokeWidth: 2.2,
        strokeDasharray: visual.dashArray ?? (visual.dashed ? "5 4" : undefined),
        strokeLinecap: visual.dashed ? "butt" : "round",
        opacity: 0.92,
      },
      markerEnd:
        visual.arrowSize > 0
          ? {
              type: MarkerType.ArrowClosed,
              color: visual.color,
              width: visual.arrowSize,
              height: visual.arrowSize,
            }
          : undefined,
      data: { edge: sample, aggregateCount: relatedCount },
    } satisfies Edge);
  }
  const renderedVisible = visible.filter((edge) => !aggregatedIds.has(edge.id));

  // Relations between the same endpoint pair keep their own labels. Instead of
  // suppressing every label but one, give each relation a different side pair
  // so the labels sit at distinct points along the route.
  const labelPriority: Record<string, number> = {
    CALLS: 100,
    REQUESTS: 95,
    TRIGGERS: 90,
    HANDLES: 80,
    READS_FROM: 70,
    WRITES_TO: 70,
    TESTS: 60,
    IMPORTS: 50,
    EXTENDS: 40,
    IMPLEMENTS: 40,
    RETURNS_TO: 30,
    PASSES_DATA_TO: 20,
    USES: 10,
    CONTAINS: 0,
  };
  const pairKey = (edge: GraphEdge) =>
    edge.source_id < edge.target_id
      ? `${edge.source_id}|${edge.target_id}`
      : `${edge.target_id}|${edge.source_id}`;
  const parallelGroups = new Map<string, GraphEdge[]>();
  for (const edge of renderedVisible) {
    const key = pairKey(edge);
    const list = parallelGroups.get(key) ?? [];
    list.push(edge);
    parallelGroups.set(key, list);
  }
  const parallelRank = new Map<string, number>();
  for (const [, list] of parallelGroups) {
    const ordered = [...list].sort((a, b) => {
      const selectedDelta =
        Number(b.id === selectedEdgeId) - Number(a.id === selectedEdgeId);
      if (selectedDelta !== 0) return selectedDelta;
      const priorityDelta =
        (labelPriority[b.type] ?? 0) - (labelPriority[a.type] ?? 0);
      if (priorityDelta !== 0) return priorityDelta;
      return a.id.localeCompare(b.id);
    });
    ordered.forEach((edge, index) => parallelRank.set(edge.id, index));
  }

  // CONTAINS relationships into a rendered box are re-routed without dropping
  // anything. Real per-child edges from the same source to children in the same
  // group become one source→box Contains arrow. Contains between two children in
  // the group, Contains leaving the group, and every non-Contains/cross link are
  // left intact. Re-routed arrows keep a real original edge id and attach the
  // number of original Contains relationships in `aggregateCount`.
  const groupedContainsEdges: Edge[] = [];
  const containedContainsByKey = new Map<string, GraphEdge[]>();
  const claimedContainsKeys = new Set<string>();
  for (const edge of renderedVisible) {
    if (edge.type === "CONTAINS") claimedContainsKeys.add(containsKey(edge.source_id, edge.target_id));
  }
  if (!hiddenEdgeTypes.has("CONTAINS")) {
    for (const edge of edges) {
      if (edge.type !== "CONTAINS") continue;
      if (!renderedById.has(edge.source_id)) continue;
      const targetGroup = groupedChildParent.get(edge.target_id);
      if (!targetGroup || !renderedById.has(targetGroup)) continue;
      const sourceGroup = groupedChildParent.get(edge.source_id);
      if (sourceGroup === targetGroup) {
        // Containment inside the same box need not point at the box. Preserve it.
        groupedContainsEdges.push(
          renderedContainsEdge(edge, edge.target_id, renderedById, activeNodeId, selectedEdgeId),
        );
        claimedContainsKeys.add(containsKey(edge.source_id, edge.target_id));
        continue;
      }
      const key = containsKey(edge.source_id, targetGroup);
      const list = containedContainsByKey.get(key) ?? [];
      list.push(edge);
      containedContainsByKey.set(key, list);
    }
    for (const [key, containedEdges] of containedContainsByKey) {
      if (claimedContainsKeys.has(key)) continue;
      const sample = containedEdges[0];
      const targetGroup = groupedChildParent.get(sample.target_id)!;
      groupedContainsEdges.push(
        renderedContainsEdge(
          sample,
          targetGroup,
          renderedById,
          activeNodeId,
          selectedEdgeId,
          sample.id,
          containedEdges.length,
        ),
      );
      claimedContainsKeys.add(key);
    }
  }

  const renderedEdges = renderedVisible.map((edge) => {
    const visual = edgeVisual(edge.type);
    const connected =
      activeNodeId !== null &&
      (edge.source_id === activeNodeId || edge.target_id === activeNodeId);
    const isSelected = edge.id === selectedEdgeId;
    const dimmed = activeNodeId !== null && !connected && !isSelected;
    const aggregateCount = aggregateCountOf(edge);
    const showLabel =
      isSelected ||
      (visual.showLabel &&
        (connected || allowGlobalLabels || aggregateCount > 1));
    const animated =
      Boolean(visual.animated) &&
      (connected || isSelected || allowGlobalAnimation);
    const strokeWidth =
      isSelected || connected ? Math.max(2.4, visual.width + 0.4) : visual.width;

    return {
      id: edge.id,
      source: edge.source_id,
      target: edge.target_id,
      ...minimumDistanceHandles(
        renderedById,
        edge.source_id,
        edge.target_id,
        parallelRank.get(edge.id) ?? 0,
      ),
      type: "atlas",
      animated,
      label: showLabel ? aggregateEdgeLabel(edge) : undefined,
      labelStyle: { fill: "hsl(var(--foreground))", fontSize: 12, fontWeight: 500 },
      labelBgStyle: { fill: "hsl(var(--card))", fillOpacity: 0.94 },
      labelBgPadding: [3, 2] as [number, number],
      labelBgBorderRadius: 2,
      style: {
        stroke: visual.color,
        strokeWidth,
        strokeDasharray: visual.dashArray ?? (visual.dashed ? "5 4" : undefined),
        strokeLinecap: visual.dashed ? "butt" : "round",
        opacity:
          edge.type === "CONTAINS"
            ? dimmed
              ? 0.45
              : connected || isSelected
                ? 1
                : 0.82
            : dimmed
              ? 0.12
              : connected || isSelected
                ? 1
                : 0.82,
      },
      markerEnd:
        visual.arrowSize > 0
          ? {
              type: MarkerType.ArrowClosed,
              color: visual.color,
              width: visual.arrowSize,
              height: visual.arrowSize,
            }
          : undefined,
      data: { edge, aggregateCount },
    } satisfies Edge;
  });

  const extraGroupContainsEdges = groupContainsEdges(groups ?? [], hiddenEdgeTypes, activeNodeId, renderedById).filter(
    (edge) => !claimedContainsKeys.has(containsKey(edge.source, edge.target)),
  );
  return [
    ...renderedEdges,
    ...aggregateEdges,
    ...groupedContainsEdges,
    ...extraGroupContainsEdges,
  ];
}

/** Render a real CONTAINS edge, optionally re-routed to a containing box. */
function renderedContainsEdge(
  edge: GraphEdge,
  renderedTargetId: string,
  renderedById: Map<string, GraphFlowNode>,
  activeNodeId: string | null,
  selectedEdgeId: string | null,
  outputId = edge.id,
  aggregateCount = 1,
  renderedSourceId = edge.source_id,
): Edge {
  const visual = edgeVisual("CONTAINS");
  const connected =
    activeNodeId !== null &&
    (renderedSourceId === activeNodeId ||
      renderedTargetId === activeNodeId ||
      edge.source_id === activeNodeId ||
      edge.target_id === activeNodeId);
  const isSelected = outputId === selectedEdgeId;
  const dimmed = activeNodeId !== null && !connected && !isSelected;
  return {
    id: outputId,
    source: renderedSourceId,
    target: renderedTargetId,
    ...minimumDistanceHandles(renderedById, renderedSourceId, renderedTargetId),
    type: "atlas",
    animated: false,
    label: undefined,
    labelStyle: { fill: "hsl(var(--foreground))", fontSize: 12, fontWeight: 500 },
    labelBgStyle: { fill: "hsl(var(--card))", fillOpacity: 0.94 },
    labelBgPadding: [3, 2] as [number, number],
    labelBgBorderRadius: 2,
    style: {
      stroke: visual.color,
      strokeWidth: isSelected || connected ? Math.max(2.4, visual.width + 0.4) : visual.width,
      strokeDasharray: visual.dashArray ?? (visual.dashed ? "5 4" : undefined),
      strokeLinecap: visual.dashed ? "butt" : "round",
      opacity: dimmed ? 0.45 : connected || isSelected ? 1 : 0.82,
    },
    markerEnd:
      visual.arrowSize > 0
        ? { type: MarkerType.ArrowClosed, color: visual.color, width: visual.arrowSize, height: visual.arrowSize }
        : undefined,
    data: { edge, aggregateCount },
  } satisfies Edge;
}

function containsKey(sourceId: string, targetId: string): string {
  return `${sourceId}\u0000${targetId}`;
}

/** One `contains` arrow per expanded group, aimed at the boundary itself. */
function groupContainsEdges(
  groups: GroupFlowNode[],
  hiddenEdgeTypes: Set<string>,
  activeNodeId: string | null,
  renderedById: Map<string, GraphFlowNode>,
): Edge[] {
  if (hiddenEdgeTypes.has("CONTAINS")) return [];
  const visual = edgeVisual("CONTAINS");
  return groups.flatMap((group) => {
    const source = group.data.parentId;
    if (!source) return [];
    const connected =
      activeNodeId !== null &&
      (source === activeNodeId ||
        group.data.childIds.includes(activeNodeId ?? "") ||
        group.id === activeNodeId);
    const target = group.id;
    return [{
      id: `${group.id}-contains`,
      source,
      target,
      ...minimumDistanceHandles(renderedById, source, target),
      type: "atlas",
      animated: false,
      label: visual.showLabel ? "contains" : undefined,
      labelStyle: { fill: "hsl(var(--foreground))", fontSize: 12, fontWeight: 500 },
      labelBgStyle: { fill: "hsl(var(--card))", fillOpacity: 0.94 },
      labelBgPadding: [3, 2] as [number, number],
      labelBgBorderRadius: 2,
      style: {
        stroke: visual.color,
        strokeWidth: connected ? 2.4 : visual.width,
        strokeDasharray: visual.dashArray ?? (visual.dashed ? "5 4" : undefined),
        strokeLinecap: visual.dashed ? "butt" : "round",
        opacity: activeNodeId !== null && !connected ? 0.45 : 0.85,
      },
      markerEnd:
        visual.arrowSize > 0
          ? {
              type: MarkerType.ArrowClosed,
              color: visual.color,
              width: visual.arrowSize,
              height: visual.arrowSize,
            }
          : undefined,
    } satisfies Edge];
  });
}

/**
 * Directional link roles for the neighbour cards of the hovered/selected card.
 *
 * Large call clusters produce many parallel arrows, and once edges overlap the
 * direction is hard to read. This maps each directly connected card to whether
 * the relation arrives from the focused card (`incoming`), leaves toward it
 * (`outgoing`), or exists in both directions (`mutual`), plus the relation
 * colour. Containment (`CONTAINS`) is structural, not a call, so it is ignored;
 * hidden relation types are skipped so the affordance respects edge filters.
 */
export interface LinkRoleInfo {
  incoming: boolean;
  outgoing: boolean;
  color: string;
  types: string[];
}

export function computeLinkRoles(
  edges: GraphEdge[],
  focusId: string | null,
  hiddenEdgeTypes: Set<string>,
): Map<string, LinkRoleInfo> {
  const roles = new Map<string, LinkRoleInfo>();
  if (!focusId) return roles;
  for (const edge of edges) {
    if (edge.type === "CONTAINS") continue;
    if (hiddenEdgeTypes.has(edge.type)) continue;
    let neighbor: string | null = null;
    let incoming = false;
    if (edge.source_id === focusId && edge.target_id !== focusId) {
      // The focused card points at the neighbour, so the edge arrives there.
      neighbor = edge.target_id;
      incoming = true;
    } else if (edge.target_id === focusId && edge.source_id !== focusId) {
      // The neighbour points at the focused card, so the edge leaves there.
      neighbor = edge.source_id;
    }
    if (!neighbor) continue;
    const existing =
      roles.get(neighbor) ??
      ({
        incoming: false,
        outgoing: false,
        color: edgeVisual(edge.type).color,
        types: [],
      } satisfies LinkRoleInfo);
    if (incoming) existing.incoming = true;
    else existing.outgoing = true;
    if (!existing.types.includes(edge.type)) existing.types.push(edge.type);
    roles.set(neighbor, existing);
  }
  return roles;
}

export type LinkDirectionFilter = "all" | "incoming" | "outgoing" | "mutual";
export type EdgeLabelMode = "auto" | "always" | "never";

export interface SavedGraphView {
  id: string;
  name: string;
  view: GraphView;
  depth: number;
  hiddenEdgeTypes: string[];
  dimmedOpacity: number;
  focusHopDepth: number;
  linkDirectionFilter: LinkDirectionFilter;
  linkTypeFilter: string;
  showMinimap: boolean;
  edgeLabelMode: EdgeLabelMode;
  /** Expanded cards at save time; restored after the projection reloads. */
  expandedNodeIds?: string[];
}

export function savedViewsStorageKey(projectId: string | null): string {
  return `code-atlas-saved-views:${projectId ?? "global"}`;
}

export function readSavedViews(key: string): SavedGraphView[] {
  const raw = safeStorageGet(key);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedGraphView[]) : [];
  } catch {
    return [];
  }
}

export function writeSavedViews(key: string, views: SavedGraphView[]): void {
  safeStorageSet(key, JSON.stringify(views));
}
