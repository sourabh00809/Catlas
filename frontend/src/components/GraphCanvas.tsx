import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  getBezierPath,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  useViewport,
  type Edge,
  type EdgeProps,
  type NodeChange,
  type NodeHandle,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { graphlib, layout } from "dagre";
import {
  Crosshair,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  Download,
  Map as MapIcon,
  TriangleAlert,
  X,
} from "lucide-react";
import { pickMainNode } from "../lib/graphDefaults";
import { edgeTypeLabel, formatNumber } from "../lib/format";
import type {
  GraphChildrenResponse,
  GraphEdge,
  GraphNode,
  GraphResponse,
  GraphView,
} from "../lib/types";
import { cn, safeStorageGet, safeStorageSet } from "../lib/utils";
import { edgeTypeShortcut, edgeVisual, nodeVisual, VIEW_OPTIONS } from "../lib/visuals";
import { useAtlasStore } from "../store/useAtlasStore";
import {
  AtlasNode,
  CONNECTION_SIDES,
  type AtlasFlowNode,
  type ConnectionSide,
  type GraphFlowNode,
  type GroupFlowNode,
  type LinkRole,
} from "./AtlasNode";
import { GroupBoundaryNode } from "./GroupBoundaryNode";
import { Badge, Button, Kbd } from "./ui";

const NODE_TYPES = { atlas: AtlasNode, groupBoundary: GroupBoundaryNode };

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

const EDGE_TYPES = { atlas: AtlasEdgeComponent };

const MANUAL_GROUP_PADDING = 18;
const MANUAL_GROUP_TOP_PADDING = 34;

interface ManualGroup {
  id: string;
  childIds: string[];
  // Geometry is always derived automatically from rendered members' bounds.
}

function nodeSize(node: GraphFlowNode | undefined): { width: number; height: number } {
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

function flowRect(node: GraphFlowNode): FlowRect {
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

function rectsOverlap(a: FlowRect, b: FlowRect, pad = 0): boolean {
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

const BOX_MARGIN = 4;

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
function mergeExpansions(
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

function buildNodes(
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
export function aggregateCountOf(edge: GraphEdge): number {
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

function GraphCanvasInner() {
  const baseGraph = useAtlasStore((state) => state.graph);
  const expansions = useAtlasStore((state) => state.expansions);
  const expandedNodeIds = useAtlasStore((state) => state.expandedNodeIds);
  const expandingNodeIds = useAtlasStore((state) => state.expandingNodeIds);
  const toggleExpand = useAtlasStore((state) => state.toggleExpand);
  const focusOn = useAtlasStore((state) => state.focusOn);
  const view = useAtlasStore((state) => state.view);
  const loading = useAtlasStore((state) => state.loadingGraph);
  const graphError = useAtlasStore((state) => state.graphError);
  const focusId = useAtlasStore((state) => state.focusId);
  const selectedNodeId = useAtlasStore((state) => state.selectedNodeId);
  const selectedEdgeId = useAtlasStore((state) => state.selectedEdgeId);
  const selectNode = useAtlasStore((state) => state.selectNode);
  const selectEdge = useAtlasStore((state) => state.selectEdge);
  const clearSelection = useAtlasStore((state) => state.clearSelection);
  const clearFocus = useAtlasStore((state) => state.clearFocus);
  const openPicker = useAtlasStore((state) => state.openPicker);
  const analyze = useAtlasStore((state) => state.analyze);
  const analyzing = useAtlasStore((state) => state.analyzing);
  const graphFullscreen = useAtlasStore((state) => state.graphFullscreen);
  const toggleGraphFullscreen = useAtlasStore((state) => state.toggleGraphFullscreen);
  const selectedProjectId = useAtlasStore((state) => state.selectedProjectId);

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hiddenEdgeTypes, setHiddenEdgeTypes] = useState<Set<string>>(() => new Set());
  const [dimmedOpacity, setDimmedOpacity] = useState(0.3);
  const [focusHopDepth, setFocusHopDepth] = useState(1);
  const [linkDirectionFilter, setLinkDirectionFilter] = useState<LinkDirectionFilter>("all");
  const [linkTypeFilter, setLinkTypeFilter] = useState<string>("all");
  const [maxAnimatedLinks, setMaxAnimatedLinks] = useState(30);
  const [showMinimap, setShowMinimap] = useState(true);
  const [edgeLabelMode, setEdgeLabelMode] = useState<EdgeLabelMode>("auto");
  const [viewQuery, setViewQuery] = useState("");
  const [savedViews, setSavedViewsState] = useState<SavedGraphView[]>(() =>
    readSavedViews(savedViewsStorageKey(selectedProjectId)),
  );
  const [interactionMode, setInteractionMode] = useState<"pan" | "select">("pan");
  const [manualGroups, setManualGroups] = useState<ManualGroup[]>([]);
  const [containerWidth, setContainerWidth] = useState(0);
  const manualGroupSeq = useRef(0);

  // Groups describe the projection they were drawn on. A new view, depth or
  // project reload drops them instead of leaving stale boxes. Focusing an item
  // that is already rendered does not reload the projection, so keep the box
  // geometry here; clearing it made boxes jump away from their moved children.
  useEffect(() => {
    setManualGroups([]);
    cameraValidatedRef.current = false;
  }, [baseGraph, view, selectedProjectId]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const positionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const nodesRef = useRef<GraphFlowNode[]>([]);
  const groupNodesRef = useRef<GroupFlowNode[]>([]);
  const renderedEdgesRef = useRef<Edge[]>([]);
  const lastRenderedEdgesRef = useRef<Edge[]>([]);
  const lastNodeClickRef = useRef<string | null>(null);
  const cameraValidatedRef = useRef(false);
  const pointerDownSelectedNodeRef = useRef<string | null>(null);
  const baseLayoutRef = useRef<{
    graph: GraphResponse | null;
    direction: "TB" | "LR";
  }>({ graph: null, direction: "TB" });
  const { fitView, getViewport, setCenter } = useReactFlow();

  // The bottom toolbar and minimap share the canvas edge; on a narrow canvas
  // (both sidebars open) they would otherwise overlap. Track the real width
  // instead of the viewport width.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setContainerWidth(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (typeof width === "number") setContainerWidth(width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Before the first measurement the width is 0, so keep the full layout until
  // the ResizeObserver reports a real value.
  const compactToolbar = containerWidth > 0 && containerWidth < 760;
  // Both sidebars open leaves a narrow canvas; persistent provenance and hint
  // text would collide with the cursor toolbar at the bottom edge.
  const compactOverlays = containerWidth > 0 && containerWidth < 1180;

  const viewMeta = VIEW_OPTIONS.find((option) => option.id === view) ?? VIEW_OPTIONS[0];

  const graph = useMemo(() => mergeExpansions(baseGraph, expansions), [baseGraph, expansions]);
  const expandedSet = useMemo(() => new Set(expandedNodeIds), [expandedNodeIds]);
  const expandingSet = useMemo(() => new Set(expandingNodeIds), [expandingNodeIds]);
  const visibleChildCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!graph) return counts;
    const present = new Set(graph.nodes.map((node) => node.id));
    for (const edge of graph.edges) {
      if (edge.type !== "CONTAINS" || !present.has(edge.target_id)) continue;
      counts.set(edge.source_id, (counts.get(edge.source_id) ?? 0) + 1);
    }
    return counts;
  }, [graph]);

  const graphNodeIds = useMemo(
    () => new Set(graph?.nodes.map((node) => node.id) ?? []),
    [graph],
  );
  const selectedNodeIdInGraph =
    selectedNodeId && graphNodeIds.has(selectedNodeId) ? selectedNodeId : null;
  const focusedNodeIdInGraph =
    focusId && graphNodeIds.has(focusId) ? focusId : null;
  // `emphasisNodeId` is only set by real user intent (hover, selection, focus).
  // With nothing selected, every card stays opaque.
  const emphasisNodeId =
    hoveredNodeId ?? selectedNodeIdInGraph ?? focusedNodeIdInGraph ?? null;
  // `emphasisNodeId` (not the default camera target) drives link/dim emphasis.

  // The base projection gets a full Dagre layout. Expansions are laid out
  // locally afterwards and never move nodes that are already on screen.
  const baseLayoutNodes = useMemo(() => {
    if (!baseGraph) return [];
    return buildNodes(baseGraph.nodes, baseGraph.edges, viewMeta.direction);
  }, [baseGraph, viewMeta.direction]);

  const layoutNodes = useMemo(() => {
    if (!graph) return [];
    const direction = viewMeta.direction;
    const baseChanged =
      baseLayoutRef.current.graph !== baseGraph ||
      baseLayoutRef.current.direction !== direction;

    const positions = new Map<string, { x: number; y: number }>();
    if (baseChanged) {
      for (const node of baseLayoutNodes) positions.set(node.id, node.position);
      baseLayoutRef.current = { graph: baseGraph, direction };
    } else {
      for (const [id, position] of positionsRef.current) positions.set(id, position);
      for (const node of baseLayoutNodes) {
        if (!positions.has(node.id)) positions.set(node.id, node.position);
      }
    }

    const sizes = new Map<string, { width: number; height: number }>();
    for (const node of graph.nodes) {
      const visual = nodeVisual(node.type);
      sizes.set(node.id, { width: visual.width, height: visual.height });
    }

    // Process expansions in dependency order so a nested expansion can anchor
    // to a parent that was itself revealed by another expansion.
    const pending = Object.values(expansions);
    while (pending.length > 0) {
      let progressed = false;
      for (let index = pending.length - 1; index >= 0; index -= 1) {
        const payload = pending[index];
        if (!positions.has(payload.parent_id)) continue;
        layoutExpansion(payload, positions, sizes, direction, expansions);
        pending.splice(index, 1);
        progressed = true;
      }
      if (!progressed) break;
    }

    const present = new Set(graph.nodes.map((node) => node.id));
    for (const id of positions.keys()) {
      if (!present.has(id)) positions.delete(id);
    }
    positionsRef.current = positions;

    return graph.nodes.map((node) => {
      const visual = nodeVisual(node.type);
      return {
        id: node.id,
        type: "atlas",
        position: positions.get(node.id) ?? { x: 0, y: 0 },
        data: { node },
        width: visual.width,
        height: visual.height,
        handles: nodeHandles(visual.width, visual.height),
        // See buildNodes: card layer above the group-boundary underlay.
        zIndex: 1,
        style: { width: visual.width, height: visual.height },
      } satisfies AtlasFlowNode;
    });
  }, [graph, baseGraph, baseLayoutNodes, expansions, viewMeta.direction]);

  const edgeTypeCounts = useMemo(() => {
    if (!graph) return [];
    const counts = new Map<string, number>();
    for (const edge of graph.edges) {
      counts.set(edge.type, (counts.get(edge.type) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [graph]);

  const anchorResolvedEdges = useMemo(() => {
    if (!graph) return [];
    const present = new Set(graph.nodes.map((node) => node.id));
    return graph.edges.flatMap((edge) => reanchorRollupEdge(edge, present));
  }, [graph]);

  const connectedNodeIds = useMemo(() => {
    if (!graph || !emphasisNodeId) return null;
    const connected = new Set<string>([emphasisNodeId]);
    let frontier = new Set<string>([emphasisNodeId]);
    const hopDepth = Math.max(1, Math.floor(focusHopDepth));
    for (let depth = 0; depth < hopDepth; depth += 1) {
      const nextFrontier = new Set<string>();
      for (const edge of anchorResolvedEdges) {
        if (hiddenEdgeTypes.has(edge.type)) continue;
        if (frontier.has(edge.source_id) && !connected.has(edge.target_id)) {
          connected.add(edge.target_id);
          nextFrontier.add(edge.target_id);
        }
        if (frontier.has(edge.target_id) && !connected.has(edge.source_id)) {
          connected.add(edge.source_id);
          nextFrontier.add(edge.source_id);
        }
      }
      if (nextFrontier.size === 0) break;
      frontier = nextFrontier;
    }
    // Revealed contents belong to a connected parent's box even though their
    // only link is a CONTAINS edge to that parent. Dimming them made a freshly
    // expanded group look disabled.
    for (const payload of Object.values(expansions)) {
      if (!connected.has(payload.parent_id)) continue;
      for (const child of payload.nodes) connected.add(child.id);
    }
    return connected;
  }, [graph, anchorResolvedEdges, emphasisNodeId, hiddenEdgeTypes, expansions, focusHopDepth]);

  // Directional affordance fires on an explicit hover or selection only, so a
  // freshly loaded graph is not covered in animated rings around the default
  // main node. The badges and flow ring then disambiguate merged call arrows.
  const linkFocusId = hoveredNodeId ?? selectedNodeIdInGraph ?? null;
  const linkHiddenEdgeTypes = useMemo(() => {
    if (linkTypeFilter === "all") return hiddenEdgeTypes;
    const restricted = new Set(hiddenEdgeTypes);
    for (const [type] of edgeTypeCounts) {
      if (type === "CONTAINS") continue;
      if (type !== linkTypeFilter) restricted.add(type);
    }
    return restricted;
  }, [hiddenEdgeTypes, linkTypeFilter, edgeTypeCounts]);
  const linkRoles = useMemo(() => {
    const roles = computeLinkRoles(anchorResolvedEdges, linkFocusId, linkHiddenEdgeTypes);
    if (linkDirectionFilter === "all") return roles;
    const filtered = new Map<string, LinkRoleInfo>();
    for (const [id, role] of roles) {
      if (linkDirectionFilter === "incoming" && !role.incoming) continue;
      if (linkDirectionFilter === "outgoing" && !role.outgoing) continue;
      if (linkDirectionFilter === "mutual" && !(role.incoming && role.outgoing)) continue;
      filtered.set(id, role);
    }
    return filtered;
  }, [anchorResolvedEdges, linkFocusId, linkHiddenEdgeTypes, linkDirectionFilter]);
  const linkSourceName = useMemo(
    () => graph?.nodes.find((node) => node.id === linkFocusId)?.name ?? null,
    [graph, linkFocusId],
  );

  // Physical group boundary around each expanded group's child items.
  // Dragging the boundary moves every child together (see onNodeDrag).
  const GROUP_PADDING = 18;
  // Extra room at the top for the parent/contents label so it never sits on
  // top of the first row of cards.
  const GROUP_TOP_PADDING = 34;

  // Group boundary dragging: move the whole rendered entity together.
  const atlasDragRef = useRef<string | null>(null);
  const groupDragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    entity: Map<string, { x: number; y: number }>;
  } | null>(null);

  /**
   * Translate a rendered group as ONE entity: its box, direct children, and
   * every descendant box/item move by the same delta. Box geometry is derived
   * from member bounds, so there is no stored offset/rect to update here —
   * translating members is sufficient and can never double-shift the box.
   */
  const applyGroupTranslation = useCallback((groupId: string, dx: number, dy: number) => {
    if ((Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) || !Number.isFinite(dx + dy)) return;
    const entity = collectGroupEntityNodeIds(groupId, groupNodesRef.current);
    const currentById = new Map(nodesRef.current.map((node) => [node.id, node]));
    for (const id of entity) {
      const node = currentById.get(id);
      if (!node || node.type !== "atlas") continue;
      const current = positionsRef.current.get(id) ?? node.position;
      positionsRef.current.set(id, { x: current.x + dx, y: current.y + dy });
    }
    setNodes((current) =>
      current.map((node) =>
        entity.has(node.id)
          ? { ...node, position: { x: node.position.x + dx, y: node.position.y + dy } }
          : node,
      ),
    );
  }, []);

  const relocateGroupToClearSpace = useCallback(
    (groupId: string) => {
      const current = nodesRef.current;
      const target = current.find((node) => node.id === groupId && node.type === "groupBoundary");
      if (!target || target.type !== "groupBoundary") return false;
      const size = nodeSize(target);
      const rect = { x: target.position.x, y: target.position.y, width: size.width, height: size.height };
      const obstacles = current
        .filter((node): node is GroupFlowNode => node.type === "groupBoundary" && node.id !== groupId)
        .map((node) => flowRect(node));
      if (obstacles.length === 0) return false;
      const clearRect = findNearbyClearRect(rect, obstacles, BOX_MARGIN);
      const dx = clearRect.x - rect.x;
      const dy = clearRect.y - rect.y;
      if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return false;
      applyGroupTranslation(groupId, dx, dy);
      return true;
    },
    [applyGroupTranslation],
  );

  /**
   * Repair the first rendered box-box collision (overlap/merge/nesting within
   * margin) by relocating one whole entity to nearby clear space. Scans the
   * RENDERED nodes, not memoized derivations, so drags that create collisions
   * (e.g. a member's descendant box following it) are always seen.
   */
  const repairRenderedBoxCollisions = useCallback(
    (preferredId?: string) => {
      const boxes = nodesRef.current.filter(
        (node): node is GroupFlowNode => node.type === "groupBoundary",
      );
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          if (!rectsOverlap(flowRect(boxes[i]), flowRect(boxes[j]), BOX_MARGIN)) continue;
          const targetId =
            preferredId === boxes[i].id || preferredId === boxes[j].id
              ? preferredId
              : boxes[j].id;
          return relocateGroupToClearSpace(targetId);
        }
      }
      return false;
    },
    [relocateGroupToClearSpace],
  );

  const groupNodes = useMemo<GroupFlowNode[]>(() => {
    const baseIds = new Set(baseGraph?.nodes.map((node) => node.id) ?? []);
    const present = new Set(layoutNodes.map((node) => node.id));
    const childToGroup = new Map<string, string>();
    for (const payload of Object.values(expansions)) {
      for (const child of payload.nodes) {
        if (child.id === payload.parent_id) continue;
        if (baseIds.has(child.id)) continue;
        if (!present.has(child.id)) continue;
        if (!childToGroup.has(child.id)) childToGroup.set(child.id, `group:${payload.parent_id}`);
      }
    }
    const byGroup = new Map<string, { parentId: string; childIds: string[] }>();
    for (const payload of Object.values(expansions)) {
      const gid = `group:${payload.parent_id}`;
      for (const child of payload.nodes) {
        if (childToGroup.get(child.id) !== gid) continue;
        const entry = byGroup.get(gid) ?? { parentId: payload.parent_id, childIds: [] };
        if (!entry.childIds.includes(child.id)) entry.childIds.push(child.id);
        byGroup.set(gid, entry);
      }
    }
    const sizes = new Map<string, { width: number; height: number }>();
    for (const node of layoutNodes) sizes.set(node.id, { width: node.width ?? 215, height: node.height ?? 60 });
    const layoutById = new Map(layoutNodes.map((node) => [node.id, node]));
    // Group boxes must derive from the positions actually on screen. `layoutNodes`
    // can lag behind after a drag (drags update `positionsRef` without a relayout),
    // so read the live map first and fall back to the layout only when missing.
    const livePosition = (id: string) =>
      positionsRef.current.get(id) ?? layoutById.get(id)?.position;
    const result: GroupFlowNode[] = [];
    for (const [gid, { parentId, childIds }] of byGroup) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const id of childIds) {
        const position = livePosition(id);
        if (!position) continue;
        const size = sizes.get(id) ?? { width: 215, height: 60 };
        minX = Math.min(minX, position.x);
        minY = Math.min(minY, position.y);
        maxX = Math.max(maxX, position.x + size.width);
        maxY = Math.max(maxY, position.y + size.height);
      }
      if (!Number.isFinite(minX)) continue;
      // Automatic sizing only: tight bounds around rendered members + padding.
      const width = maxX - minX + GROUP_PADDING * 2;
      const height = maxY - minY + GROUP_PADDING + GROUP_TOP_PADDING;
      const parentName = layoutNodes.find((node) => node.id === parentId)?.data.node.name ?? null;
      result.push({
        id: gid,
        type: "groupBoundary",
        position: {
          x: minX - GROUP_PADDING,
          y: minY - GROUP_TOP_PADDING,
        },
        data: {
          label: `${parentName ? `${parentName} · ` : ""}contents · ${childIds.length}`,
          childCount: childIds.length,
          childIds,
          parentId,
          parentName,
          kind: "expansion",
        },
        width,
        height,
        handles: nodeHandles(width, height),
        // Top-level zIndex feeds React Flow's internal stacking; style.zIndex
        // keeps the boundary under the cards even if the node is re-created.
        zIndex: -1,
        style: {
          width,
          height,
          zIndex: -1,
        },
        draggable: true,
        selectable: false,
        connectable: false,
        focusable: false,
      });
    }
    // Temporary groups drawn by the user. Membership is fixed at creation;
    // geometry is derived automatically from members' bounds (never resized).
    for (const group of manualGroups) {
      const childIds = group.childIds.filter((id) => present.has(id));
      if (childIds.length === 0) continue;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const id of childIds) {
        const position = livePosition(id);
        if (!position) continue;
        const size = sizes.get(id) ?? { width: 215, height: 60 };
        minX = Math.min(minX, position.x);
        minY = Math.min(minY, position.y);
        maxX = Math.max(maxX, position.x + size.width);
        maxY = Math.max(maxY, position.y + size.height);
      }
      if (!Number.isFinite(minX)) continue;
      const width = maxX - minX + GROUP_PADDING * 2;
      const height = maxY - minY + GROUP_PADDING + GROUP_TOP_PADDING;
      result.push({
        id: group.id,
        type: "groupBoundary",
        position: { x: minX - GROUP_PADDING, y: minY - GROUP_TOP_PADDING },
        data: {
          label: `selection · ${childIds.length}`,
          childCount: childIds.length,
          childIds,
          parentId: null,
          kind: "manual",
        },
        width,
        height,
        handles: nodeHandles(width, height),
        zIndex: -1,
        style: {
          width,
          height,
          zIndex: -1,
        },
        draggable: true,
        selectable: true,
        connectable: false,
        focusable: false,
      });
    }
    // Automatic containment boxes. Structural parents (project, folders,
    // systems) with at least two rendered direct children get a real boundary
    // so their CONTAINS relation stays visible in every view, not only after an
    // explicit expansion. Outermost parents win; children already owned by an
    // expansion/manual/auto box are never duplicated.
    const claimed = new Set<string>();
    for (const group of result) {
      for (const childId of group.data.childIds) claimed.add(childId);
    }
    const structuralRank: Record<string, number> = {
      Project: 0,
      Directory: 1,
      Module: 2,
    };
    const nodeById = new Map(layoutNodes.map((node) => [node.id, node]));
    const candidateChildren = new Map<string, string[]>();
    for (const edge of graph?.edges ?? []) {
      if (edge.type !== "CONTAINS") continue;
      const parent = nodeById.get(edge.source_id);
      const child = nodeById.get(edge.target_id);
      if (!parent || !child) continue;
      if (parent.type !== "atlas" || child.type !== "atlas") continue;
      if (parent.id === child.id) continue;
      if (!(parent.data.node.type in structuralRank)) continue;
      if (!present.has(child.id)) continue;
      const list = candidateChildren.get(parent.id) ?? [];
      if (!list.includes(child.id)) list.push(child.id);
      candidateChildren.set(parent.id, list);
    }
    const autoGroups: GroupFlowNode[] = [];
    const candidates = [...candidateChildren.entries()]
      .filter(([, ids]) => ids.length >= 2)
      .sort(([aId, aIds], [bId, bIds]) => {
        const a = nodeById.get(aId);
        const b = nodeById.get(bId);
        if (!a || !b || a.type !== "atlas" || b.type !== "atlas") return 0;
        const rankDelta =
          (structuralRank[a.data.node.type] ?? 99) -
          (structuralRank[b.data.node.type] ?? 99);
        if (rankDelta !== 0) return rankDelta;
        if (aIds.length !== bIds.length) return bIds.length - aIds.length;
        return a.data.node.name.localeCompare(b.data.node.name);
      });
    for (const [parentId, rawIds] of candidates) {
      // A nested structural parent is already visually inside an outer box.
      if (claimed.has(parentId)) continue;
      const baseChildIds = rawIds.filter((id) => !claimed.has(id));
      if (baseChildIds.length < 2 || baseChildIds.length > 48) continue;
      const gid = `auto:${parentId}`;
      const mergedIds = baseChildIds;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const id of mergedIds) {
        const position = livePosition(id);
        if (!position) continue;
        const size = sizes.get(id) ?? { width: 215, height: 60 };
        minX = Math.min(minX, position.x);
        minY = Math.min(minY, position.y);
        maxX = Math.max(maxX, position.x + size.width);
        maxY = Math.max(maxY, position.y + size.height);
      }
      if (!Number.isFinite(minX)) continue;
      const parentNode = nodeById.get(parentId);
      const parentName =
        parentNode && parentNode.type === "atlas" ? parentNode.data.node.name : null;
      const width = maxX - minX + GROUP_PADDING * 2;
      const height = maxY - minY + GROUP_PADDING + GROUP_TOP_PADDING;
      autoGroups.push({
        id: gid,
        type: "groupBoundary",
        position: {
          x: minX - GROUP_PADDING,
          y: minY - GROUP_TOP_PADDING,
        },
        data: {
          label: `${parentName ? `${parentName} · ` : ""}contents · ${mergedIds.length}`,
          childCount: mergedIds.length,
          childIds: mergedIds,
          parentId,
          parentName,
          kind: "auto",
        },
        width,
        height,
        handles: nodeHandles(width, height),
        zIndex: -1,
        style: {
          width,
          height,
          zIndex: -1,
        },
        draggable: true,
        selectable: false,
        connectable: false,
        focusable: false,
      });
      for (const id of mergedIds) claimed.add(id);
    }
    return [...autoGroups, ...result];
  }, [layoutNodes, baseGraph, graph, expansions, manualGroups]);

  groupNodesRef.current = groupNodes;

  const [nodes, setNodes] = useState<GraphFlowNode[]>([]);
  nodesRef.current = nodes;

  useEffect(() => {
    // Reuse the live positions map so dragged cards (and cards moved with a
    // group boundary) are not snapped back when a group is created or resized.
    setNodes([
      ...layoutNodes.map((node) => ({
        ...node,
        // Always restore the live position. Group drags and individual drags
        // update `positionsRef` but do not relayout, so neither source may be
        // dropped or the cards would snap away from their box.
        position: positionsRef.current.get(node.id) ?? node.position,
      })),
      ...groupNodes,
    ]);
  }, [layoutNodes, groupNodes]);

  // Rendered box-box collision repair. Scans the actually rendered nodes (not
  // memoized derivations, which lag behind drags) and relocates one whole
  // entity to nearby clear space. Skipped mid-drag; release handlers re-check.
  const collisionRepairScheduledRef = useRef(false);
  useEffect(() => {
    if (groupDragRef.current || atlasDragRef.current || collisionRepairScheduledRef.current) return;
    const boxes = nodes.filter(
      (node): node is GroupFlowNode => node.type === "groupBoundary",
    );
    let colliding = false;
    for (let i = 0; i < boxes.length && !colliding; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        if (rectsOverlap(flowRect(boxes[i]), flowRect(boxes[j]), BOX_MARGIN)) {
          colliding = true;
          break;
        }
      }
    }
    if (!colliding) return;
    collisionRepairScheduledRef.current = true;
    window.setTimeout(() => {
      collisionRepairScheduledRef.current = false;
      if (groupDragRef.current || atlasDragRef.current) return;
      repairRenderedBoxCollisions();
    }, 0);
  }, [nodes, repairRenderedBoxCollisions]);

  const layoutEdgesMemo = useMemo(() => {
    if (!graph) return [];
    const produced = layoutEdges(
      nodes,
      graph.edges,
      hiddenEdgeTypes,
      emphasisNodeId,
      selectedEdgeId,
      groupNodes,
    );
    if (produced.length > 0) {
      lastRenderedEdgesRef.current = produced;
      return produced;
    }
    if (produced.length === 0 && lastRenderedEdgesRef.current.length > 0 && graph.edges.length > 0) {
      const renderedIds = new Set(nodes.map((node) => node.id));
      for (const group of groupNodes) renderedIds.add(group.id);
      const recovered = recoverRenderedEdgesIfEmpty(
        produced,
        lastRenderedEdgesRef.current,
        renderedIds,
        hiddenEdgeTypes,
        graph.edges.length > 0,
      );
      if (recovered.length > 0) return recovered;
    }
    return produced;
  }, [nodes, graph, hiddenEdgeTypes, emphasisNodeId, selectedEdgeId, groupNodes]);
  renderedEdgesRef.current = layoutEdgesMemo;

  const viewport = useViewport();
  const renderedEdgesMemo = useMemo(() => {
    if (edgeLabelMode === "always") return layoutEdgesMemo;
    const hideLabels = edgeLabelMode === "never" || viewport.zoom < 0.55;
    if (!hideLabels) return layoutEdgesMemo;
    return layoutEdgesMemo.map((edge) =>
      edge.label === undefined ? edge : { ...edge, label: undefined },
    );
  }, [layoutEdgesMemo, edgeLabelMode, viewport.zoom]);

  useEffect(() => {
    // External selection (pin return, search jump, relation drill-down) has to
    // move the card ring too; React Flow only marks the node it was clicked on.
    // A click that originates in the canvas already moved the ring, and may be
    // part of a shift/box multi-selection, so never collapse that selection.
    if (selectedNodeId && lastNodeClickRef.current === selectedNodeId) {
      lastNodeClickRef.current = null;
      return;
    }
    if (!selectedNodeId) lastNodeClickRef.current = null;
    setNodes((current) => {
      let changed = false;
      const next = current.map((node) => {
        if (node.type !== "atlas") return node;
        const shouldSelect = node.id === selectedNodeId;
        if (Boolean(node.selected) === shouldSelect) return node;
        changed = true;
        return { ...node, selected: shouldSelect };
      });
      return changed ? next : current;
    });
  }, [selectedNodeId]);

  // Reset-camera guard: a restored or stale viewport must not leave every card
  // off-screen. Validate once per projection; leave user pan/zoom afterwards.
  useEffect(() => {
    if (cameraValidatedRef.current) return;
    const atlasNodes = nodes.filter((node) => node.type === "atlas");
    if (atlasNodes.length === 0) return;
    const canvas = containerRef.current;
    if (!canvas) return;
    const viewport = getViewport();
    const zoom = viewport.zoom || 1;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of atlasNodes) {
      const size = nodeSize(node);
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + size.width);
      maxY = Math.max(maxY, node.position.y + size.height);
    }
    if (!Number.isFinite(minX)) return;
    const left = minX * zoom + viewport.x;
    const top = minY * zoom + viewport.y;
    const right = maxX * zoom + viewport.x;
    const bottom = maxY * zoom + viewport.y;
    const canvasWidth = canvas.clientWidth || window.innerWidth;
    const canvasHeight = canvas.clientHeight || window.innerHeight;
    const intersects = right > 0 && bottom > 0 && left < canvasWidth && top < canvasHeight;
    if (!intersects) {
      void fitView({ padding: 0.18, duration: 240, minZoom: 0.4, maxZoom: 1.05 });
    }
    cameraValidatedRef.current = true;
  }, [nodes, fitView, getViewport]);

  // Saved views are per project and snapshot view + relation + readability
  // choices without mutating the analyzed graph.
  const savedViewsKey = savedViewsStorageKey(selectedProjectId);
  const savedViewsKeyRef = useRef(savedViewsKey);
  useEffect(() => {
    if (savedViewsKeyRef.current === savedViewsKey) return;
    savedViewsKeyRef.current = savedViewsKey;
    setSavedViewsState(readSavedViews(savedViewsKey));
  }, [savedViewsKey]);
  useEffect(() => {
    if (savedViewsKeyRef.current !== savedViewsKey) return;
    writeSavedViews(savedViewsKey, savedViews);
  }, [savedViewsKey, savedViews]);

  const query = viewQuery.trim().toLowerCase();
  const viewMatches = useMemo(() => {
    if (!query) return [];
    return nodes
      .filter((node) => {
        if (node.type !== "atlas") return false;
        const data = node.data.node;
        const haystack = [
          node.id,
          data.name,
          data.qualified_name,
          data.type,
          data.file_path ?? "",
          data.description ?? "",
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(query);
      })
      .slice(0, 8);
  }, [nodes, query]);

  const displayNodes = useMemo(() => {
    return nodes.map((node) => {
      if (node.type !== "atlas") return node;
      const childCount = Number(node.data.node.child_count ?? 0);
      const expanded = expandedSet.has(node.id);
      const visibleChildren = visibleChildCounts.get(node.id) ?? 0;
      const link = linkRoles.get(node.id);
      const linkRole: LinkRole | undefined = link
        ? link.incoming && link.outgoing
          ? "mutual"
          : link.incoming
            ? "incoming"
            : "outgoing"
        : undefined;
      return {
        ...node,
        data: {
          ...node.data,
          dimmed: connectedNodeIds
            ? !connectedNodeIds.has(node.id)
            : Boolean(node.data.dimmed),
          expanded,
          expanding: expandingSet.has(node.id),
          childCount,
          // Only offer expansion while some direct children are still hidden.
          canExpand: expanded || visibleChildren < childCount,
          onToggleExpand: toggleExpand,
          dimmedOpacity,
          linkRole,
          linkColor: link?.color,
          linkTypes: link?.types,
          linkSourceName,
          linkAnimationEnabled: linkRoles.size <= Math.max(0, maxAnimatedLinks),
        },
      };
    });
  }, [
    nodes,
    connectedNodeIds,
    expandedSet,
    expandingSet,
    visibleChildCounts,
    toggleExpand,
    linkRoles,
    linkSourceName,
    dimmedOpacity,
    maxAnimatedLinks,
  ]);

  // Fresh projection (new section / project / depth / focus): frame the
  // main/head item centered at zoom 1, so card text matches surrounding UI
  // text size (sidebar labels etc.). Expansions never re-trigger this.
  useEffect(() => {
    if (baseLayoutNodes.length === 0) return;
    const timer = window.setTimeout(() => {
      const currentSelected = useAtlasStore.getState().selectedNodeId;
      const currentFocus = useAtlasStore.getState().focusId;
      const mainNodeId = pickMainNode(
        baseLayoutNodes.map((n) => n.data.node),
        baseGraph?.edges ?? [],
        currentFocus,
      );
      const target =
        (currentFocus && baseLayoutNodes.find((n) => n.id === currentFocus)) ||
        (mainNodeId && baseLayoutNodes.find((n) => n.id === mainNodeId)) ||
        (currentSelected && baseLayoutNodes.find((n) => n.id === currentSelected)) ||
        baseLayoutNodes[0];
      if (!target) return;
      const w = target.width ?? 215;
      const h = target.height ?? 60;
      void setCenter(target.position.x + w / 2, target.position.y + h / 2, {
        zoom: 1,
        duration: 240,
      });
    }, 70);
    return () => window.clearTimeout(timer);
  }, [baseLayoutNodes, baseGraph, setCenter]);

  /**
   * Position changes with the one-entity guardrail:
   * - a rendered member of a box is clamped so it can NEVER leave that box
   *   (measured against the box's own rendered rect, not the canvas grid);
   * - when a parent card moves, its descendant boxes/items follow by the
   *   same applied delta, so the subtree is never separated;
   * - group-boundary drags are handled by onNodeDrag (entity snapshot) and
   *   release-time relocation, not here.
   */
  const onNodesChange = useCallback((changes: NodeChange<GraphFlowNode>[]) => {
    const groups = groupNodesRef.current;
    const currentById = new Map(nodesRef.current.map((node) => [node.id, node]));
    const working = new Map<string, { x: number; y: number }>();
    for (const node of nodesRef.current) working.set(node.id, { ...node.position });
    const effective: NodeChange<GraphFlowNode>[] = [];
    const deltas = new Map<string, { x: number; y: number }>();

    for (const change of changes) {
      if (change.type !== "position" || !change.position) {
        effective.push(change);
        continue;
      }
      const node = currentById.get(change.id);
      if (!node || node.type !== "atlas") {
        effective.push(change);
        continue;
      }
      const group = innermostContainingGroup(change.id, groups);
      // Clamp relative to the box's CURRENT rendered rect. The memoized group
      // rect goes stale after the box itself is dragged (children moved via
      // positionsRef without a memo recompute), which let members escape to
      // the box's previous location. Rendered nodes are the source of truth.
      const renderedGroup = group ? currentById.get(group.id) : undefined;
      const boxRect =
        renderedGroup?.type === "groupBoundary"
          ? flowRect(renderedGroup)
          : group
            ? flowRect(group)
            : null;
      const clamped = boxRect
        ? clampPositionInsideBox(change.position, nodeSize(node), boxRect)
        : change.position;
      const prev = working.get(change.id) ?? node.position;
      const dx = clamped.x - prev.x;
      const dy = clamped.y - prev.y;
      if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) {
        const existing = deltas.get(change.id) ?? { x: 0, y: 0 };
        deltas.set(change.id, { x: existing.x + dx, y: existing.y + dy });
      }
      working.set(change.id, { ...clamped });
      effective.push({ ...change, position: clamped });
    }

    const descendantMoves = new Map<string, { x: number; y: number }>();
    for (const [draggedId, delta] of deltas) {
      for (const descendantId of collectDescendantNodeIdsForAtlas(draggedId, groups)) {
        if (deltas.has(descendantId)) continue;
        const existing = descendantMoves.get(descendantId) ?? { x: 0, y: 0 };
        descendantMoves.set(descendantId, { x: existing.x + delta.x, y: existing.y + delta.y });
      }
    }

    setNodes((current) => {
      let next = applyNodeChanges(effective, current);
      if (descendantMoves.size > 0) {
        next = next.map((node) => {
          const move = descendantMoves.get(node.id);
          if (!move) return node;
          return { ...node, position: { x: node.position.x + move.x, y: node.position.y + move.y } };
        });
      }
      const movedIds = new Set<string>([...deltas.keys(), ...descendantMoves.keys()]);
      for (const change of effective) {
        if (change.type === "position" && change.position) movedIds.add(change.id);
      }
      for (const node of next) {
        if (movedIds.has(node.id)) positionsRef.current.set(node.id, { ...node.position });
      }
      return next;
    });
  }, []);

  const createTemporaryGroup = useCallback(() => {
    const memberIds = new Set(
      groupNodesRef.current.flatMap((group) => group.data.childIds),
    );
    let selected = nodesRef.current.filter(
      (node) =>
        node.type === "atlas" && node.selected && !memberIds.has(node.id),
    );
    // A single rendered source can expand its *rendered contents* into a group.
    // Pressing G on CalcEngine, for example, groups its rendered files rather
    // than requiring every file to be selected first. No hidden child is loaded.
    if (selected.length === 1) {
      const sourceId = selected[0].id;
      const renderedIds = new Set(
        nodesRef.current.filter((node) => node.type === "atlas").map((node) => node.id),
      );
      const containedIds = Array.from(
        new Set(
          renderedEdgesRef.current
            .filter((renderedEdge) => {
              if (renderedEdge.source !== sourceId || !renderedIds.has(renderedEdge.target)) return false;
              if (memberIds.has(renderedEdge.target)) return false;
              return (renderedEdge.data as { edge?: GraphEdge } | undefined)?.edge?.type === "CONTAINS";
            })
            .map((renderedEdge) => renderedEdge.target),
        ),
      );
      const containedNodes = nodesRef.current.filter(
        (node): node is AtlasFlowNode => node.type === "atlas" && containedIds.includes(node.id),
      );
      if (containedNodes.length === 0) return;
      selected = containedNodes;
    }
    if (selected.length === 0) return;
    const id = `manual-group-${++manualGroupSeq.current}`;
    setManualGroups((prev) => [
      ...prev,
      { id, childIds: selected.map((node) => node.id) },
    ]);
    setNodes((current) =>
      current.map((node) => (node.selected ? { ...node, selected: false } : node)),
    );
  }, []);

  const removeSelectedGroups = useCallback(() => {
    const ids = new Set(
      nodesRef.current
        .filter(
          (node) =>
            node.type === "groupBoundary" &&
            node.data.kind === "manual" &&
            node.selected,
        )
        .map((node) => node.id),
    );
    if (ids.size === 0) return;
    setManualGroups((prev) => prev.filter((group) => !ids.has(group.id)));
    setNodes((current) => current.filter((node) => !ids.has(node.id)));
  }, []);

  const frameSelection = useCallback(() => {
    const ids = nodesRef.current
      .filter((node) => node.type === "atlas" && node.selected)
      .map((node) => node.id);
    if (ids.length === 0) return;
    void fitView({
      nodes: ids.map((id) => ({ id })),
      padding: 0.35,
      duration: 240,
      maxZoom: 1.2,
    });
  }, [fitView]);

  const toggleEdgeType = useCallback((type: string) => {
    setHiddenEdgeTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }, []);

  // Single-key canvas tools. Ignore typing targets and open dialogs so search,
  // the project picker and inspector fields keep their normal key handling.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, select, [contenteditable='true'], [role='dialog']")
      ) {
        return;
      }
      // Relation-type toggles: Alt+<letter on the legend chip> shows/hides
      // that arrow type (e.g. Alt+C calls, Alt+O contains, Alt+R reads from).
      if (
        event.altKey &&
        event.key.length === 1 &&
        !event.getModifierState?.("AltGraph")
      ) {
        const letter = event.key.toUpperCase();
        const type = edgeTypeCounts.find(([candidate]) => edgeTypeShortcut(candidate) === letter)?.[0];
        if (type) {
          event.preventDefault();
          toggleEdgeType(type);
        }
        return;
      }
      if (event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "v") {
        event.preventDefault();
        setInteractionMode("pan");
      } else if (key === "b") {
        event.preventDefault();
        setInteractionMode("select");
      } else if (key === "g") {
        event.preventDefault();
        if (event.shiftKey) removeSelectedGroups();
        else createTemporaryGroup();
      } else if (key === "z") {
        event.preventDefault();
        frameSelection();
      } else if (key === "f") {
        event.preventDefault();
        toggleGraphFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createTemporaryGroup, removeSelectedGroups, frameSelection, toggleGraphFullscreen, edgeTypeCounts, toggleEdgeType]);

  const focusName =
    (focusId ? graph?.nodes.find((node) => node.id === focusId)?.name : null) ??
    (focusId
      ? Object.values(expansions)
          .flatMap((payload) => payload.nodes)
          .find((node) => node.id === focusId)?.name
      : null) ??
    graph?.meta.focus ??
    null;
  const nodeCount = graph?.nodes.length ?? 0;
  const edgeCount = graph?.edges.length ?? 0;
  const renderedEdgeCount = layoutEdgesMemo.length;
  const hiddenEdgeCount = graph?.edges.filter((edge) => hiddenEdgeTypes.has(edge.type)).length ?? 0;
  const aggregateCounts = layoutEdgesMemo.map((edge) => {
    const value = Number((edge.data as { aggregateCount?: number } | undefined)?.aggregateCount ?? 1);
    return Number.isFinite(value) && value > 0 ? value : 1;
  });
  const renderedRelationCount = aggregateCounts.reduce((sum, count) => sum + count, 0);
  const renderedEdgeTypeCounts = useMemo(() => {
    const counts = new Map<string, { arrows: number; relations: number; aggregatedArrows: number }>();
    for (const renderedEdge of layoutEdgesMemo) {
      const data = renderedEdge.data as
        | { edge?: GraphEdge; aggregateCount?: number }
        | undefined;
      const type = data?.edge?.type;
      if (!type) continue;
      const aggregate = Number(data?.aggregateCount ?? 1);
      const current = counts.get(type) ?? { arrows: 0, relations: 0, aggregatedArrows: 0 };
      current.arrows += 1;
      current.relations += Number.isFinite(aggregate) && aggregate > 0 ? aggregate : 1;
      current.aggregatedArrows += aggregate > 1 ? 1 : 0;
      counts.set(type, current);
    }
    return counts;
  }, [layoutEdgesMemo]);
  const aggregatedEdgeCount = aggregateCounts.filter((count) => count > 1).length;
  const undrawnEdgeCount = Math.max(0, edgeCount - hiddenEdgeCount - renderedRelationCount);
  const totalNodes = graph?.meta.total_nodes ?? nodeCount;
  const totalEdges = graph?.meta.total_edges ?? edgeCount;
  const truncated = Boolean(graph?.meta.truncated);
  const notes = graph?.notes ?? [];

  const isEmpty = Boolean(graph) && nodeCount === 0;

  function saveCurrentView() {
    const store = useAtlasStore.getState();
    const snapshot: SavedGraphView = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: `View ${savedViews.length + 1}`,
      view,
      depth: store.depth,
      hiddenEdgeTypes: Array.from(hiddenEdgeTypes),
      dimmedOpacity,
      focusHopDepth,
      linkDirectionFilter,
      linkTypeFilter,
      showMinimap,
      edgeLabelMode,
      expandedNodeIds: expandedNodeIds.slice(0, 100),
    };
    setSavedViewsState((current) => [snapshot, ...current].slice(0, 12));
  }

  async function restoreSavedView(snapshot: SavedGraphView) {
    setHiddenEdgeTypes(new Set(snapshot.hiddenEdgeTypes));
    setDimmedOpacity(snapshot.dimmedOpacity);
    setFocusHopDepth(snapshot.focusHopDepth);
    setLinkDirectionFilter(snapshot.linkDirectionFilter);
    setLinkTypeFilter(snapshot.linkTypeFilter);
    setShowMinimap(snapshot.showMinimap);
    setEdgeLabelMode(snapshot.edgeLabelMode);
    const store = useAtlasStore.getState();
    // Apply view and depth in one request. Sequential setView/setDepth loads
    // race each other and could leave the previous projection's edges behind,
    // which made parent/child arrows disappear after restoring a view.
    await store.loadGraph({ view: snapshot.view, depth: snapshot.depth });
    // Re-expand saved cards so the children (and their arrows) come back too.
    for (const nodeId of snapshot.expandedNodeIds ?? []) {
      const current = useAtlasStore.getState();
      if (current.expandedNodeIds.includes(nodeId)) continue;
      const visible =
        Boolean(current.graph?.nodes.some((node) => node.id === nodeId)) ||
        Object.values(current.expansions).some((payload) =>
          payload.nodes.some((node) => node.id === nodeId),
        );
      if (!visible) continue;
      await current.toggleExpand(nodeId);
    }
  }

  function downloadRenderedText(content: string, extension: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `catlas-${view}-${new Date().toISOString().slice(0, 10)}.${extension}`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function renderedExportNodes() {
    return nodes.map((node) => {
      if (node.type === "atlas") {
        return { id: node.id, name: node.data.node.name, type: node.data.node.type };
      }
      return { id: node.id, name: String(node.data.label ?? node.id), type: "group" };
    });
  }

  function renderedExportEdges() {
    const names = new Map(renderedExportNodes().map((node) => [node.id, node.name]));
    return renderedEdgesMemo.map((edge) => {
      const data = edge.data as { edge?: GraphEdge; aggregateCount?: number } | undefined;
      const type = data?.edge?.type ?? "RELATED";
      return {
        source: edge.source,
        target: edge.target,
        sourceName: names.get(edge.source) ?? edge.source,
        targetName: names.get(edge.target) ?? edge.target,
        type,
        label: typeof edge.label === "string" && edge.label ? edge.label : edgeTypeLabel(type),
        aggregateCount: Number(data?.aggregateCount ?? 1) || 1,
      };
    });
  }

  function exportRenderedGraphMermaid() {
    const ids = new Map(renderedExportNodes().map((node, index) => [node.id, `n${index}`]));
    const esc = (value: string) =>
      value
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\|/g, "&#124;")
        .replace(/[\r\n]+/g, " ");
    const lines = ["flowchart LR"];
    for (const node of renderedExportNodes()) {
      const id = ids.get(node.id) ?? node.id;
      lines.push(`  ${id}["${esc(node.name)}${node.type ? ` (${esc(node.type)})` : ""}"]`);
    }
    for (const edge of renderedExportEdges()) {
      const source = ids.get(edge.source) ?? edge.source;
      const target = ids.get(edge.target) ?? edge.target;
      lines.push(`  ${source} -->|${esc(edge.type)}| ${target}`);
    }
    downloadRenderedText(lines.join("\n"), "mmd", "text/plain;charset=utf-8");
  }

  function exportRenderedGraphDot() {
    const esc = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ");
    const lines = ["digraph Catlas {", "  rankdir=LR;", "  node [shape=box, style=rounded];"];
    for (const node of renderedExportNodes()) {
      lines.push(`  "${esc(node.id)}" [label="${esc(`${node.name} (${node.type})`)}"];`);
    }
    for (const edge of renderedExportEdges()) {
      lines.push(`  "${esc(edge.source)}" -> "${esc(edge.target)}" [label="${esc(edge.type)}"];`);
    }
    lines.push("}");
    downloadRenderedText(lines.join("\n"), "dot", "text/vnd.graphviz;charset=utf-8");
  }

  function exportRenderedGraphCsv() {
    const esc = (value: string | number) => `"${String(value).replace(/"/g, '""').replace(/[\r\n]+/g, " ")}"`;
    const header = ["source_id", "source_name", "target_id", "target_name", "type", "label", "aggregate_count"];
    const rows = renderedExportEdges().map((edge) => [
      edge.source,
      edge.sourceName,
      edge.target,
      edge.targetName,
      edge.type,
      edge.label,
      edge.aggregateCount,
    ]);
    downloadRenderedText([header, ...rows].map((row) => row.map(esc).join(",")).join("\n"), "csv", "text/csv;charset=utf-8");
  }

  function exportRenderedGraph() {
    const renderedNodes = nodes.map((node) => {
      if (node.type === "atlas") {
        return {
          id: node.id,
          type: node.type,
          position: node.position,
          width: node.width,
          height: node.height,
          data: { node: node.data.node },
        };
      }
      return {
        id: node.id,
        type: node.type,
        position: node.position,
        width: node.width,
        height: node.height,
        data: node.data,
      };
    });
    const renderedEdges = renderedEdgesMemo.map((edge) => ({ ...edge }));
    const payload = {
      exportedAt: new Date().toISOString(),
      projectId: selectedProjectId,
      view,
      raw: baseGraph,
      rendered: { nodes: renderedNodes, edges: renderedEdges },
      filters: { hiddenEdgeTypes: Array.from(hiddenEdgeTypes) },
    };
    const json = JSON.stringify(
      payload,
      (_key, value) => (typeof value === "function" ? undefined : value),
      2,
    );
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `catlas-${view}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  if (!selectedProjectId) {
    return (
      <div className="flex h-full w-full items-center justify-center p-6">
        <div className="panel max-w-md p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-accent/10">
            <img
              src="/brand/catlas-mark-dark.svg"
              alt="Catlas"
              className="hidden h-7 w-7 dark:block"
            />
            <img
              src="/brand/catlas-mark-light.svg"
              alt="Catlas"
              className="h-7 w-7 dark:hidden"
            />
          </div>
          <h2 className="text-lg font-semibold">Open a codebase</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Pick a local folder. Catlas scans it with static analysis and draws only the
            relationships it can verify from source.
          </p>
          <Button className="mt-5" variant="primary" onClick={() => void openPicker()}>
            Choose a project folder
          </Button>
          <p className="mt-3 text-[0.6875rem] text-muted-foreground">
            Nothing is uploaded. Analysis runs on this machine.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative h-full w-full",
        interactionMode === "select" ? "atlas-box-select" : "atlas-pan",
      )}
      onPointerDownCapture={(event) => {
        // Box mode: pressing or dragging an item selects it instead of moving
        // it. React Flow only fires `onNodeClick` when the pointer stays put,
        // so mark the card on press (and keep shift-add) before any drag.
        if (interactionMode !== "select" || event.button !== 0) return;
        const nodeEl = (event.target as Element | null)?.closest<HTMLElement>(
          ".react-flow__node-atlas",
        );
        const nodeId = nodeEl?.getAttribute("data-id");
        if (!nodeId) return;
        lastNodeClickRef.current = nodeId;
        setNodes((current) =>
          current.map((node) => {
            if (node.type !== "atlas") return node;
            const shouldSelect =
              node.id === nodeId ? true : event.shiftKey ? Boolean(node.selected) : false;
            if (Boolean(node.selected) === shouldSelect) return node;
            return { ...node, selected: shouldSelect };
          }),
        );
        if (useAtlasStore.getState().selectedNodeId !== nodeId) {
          pointerDownSelectedNodeRef.current = nodeId;
          void selectNode(nodeId);
        } else {
          pointerDownSelectedNodeRef.current = null;
        }
      }}
    >
      <ReactFlow
        nodes={displayNodes}
        edges={renderedEdgesMemo}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange}
        onNodeDragStart={(_, node) => {
          if (node.type === "atlas") atlasDragRef.current = node.id;
          if (node.type === "groupBoundary") {
            // Snapshot the ENTIRE entity (box + direct children + descendant
            // boxes/items). Each move re-derives every entity position from
            // the total drag delta, so box and contents can never drift apart.
            const entityIds = collectGroupEntityNodeIds(node.id, groupNodesRef.current);
            const entity = new Map<string, { x: number; y: number }>();
            for (const id of entityIds) {
              if (id === node.id) continue;
              const member = nodesRef.current.find((candidate) => candidate.id === id);
              const position =
                (member?.type === "atlas" ? positionsRef.current.get(id) : undefined) ??
                member?.position;
              if (position) entity.set(id, { ...position });
            }
            groupDragRef.current = {
              id: node.id,
              startX: node.position.x,
              startY: node.position.y,
              entity,
            };
          }
        }}
        onNodeDrag={(_, node) => {
          const drag = groupDragRef.current;
          if (!drag || node.type !== "groupBoundary" || node.id !== drag.id) return;
          const dx = node.position.x - drag.startX;
          const dy = node.position.y - drag.startY;
          setNodes((current) =>
            current.map((n) => {
              const start = drag.entity.get(n.id);
              if (!start) return n;
              const position = { x: start.x + dx, y: start.y + dy };
              if (n.type === "atlas") positionsRef.current.set(n.id, position);
              return { ...n, position };
            }),
          );
        }}
        onNodeDragStop={(_, node) => {
          const drag = groupDragRef.current;
          groupDragRef.current = null;
          const wasAtlasDrag = atlasDragRef.current === node.id;
          atlasDragRef.current = null;
          if (node.type !== "groupBoundary") {
            // Member drags can move a descendant box into another box; repair
            // on release (never mid-drag, never by moving the clamped member).
            if (wasAtlasDrag) {
              window.setTimeout(() => repairRenderedBoxCollisions(), 0);
            }
            return;
          }
          // A drag can stop on a coordinate the last `onNodeDrag` never saw.
          // Re-apply the whole entity from the final absolute delta.
          if (drag && drag.id === node.id) {
            const dx = node.position.x - drag.startX;
            const dy = node.position.y - drag.startY;
            if (dx !== 0 || dy !== 0) {
              setNodes((current) =>
                current.map((n) => {
                  const start = drag.entity.get(n.id);
                  if (!start) return n;
                  const position = { x: start.x + dx, y: start.y + dy };
                  if (n.type === "atlas") positionsRef.current.set(n.id, position);
                  return { ...n, position };
                }),
              );
            }
          }
          // Release-time collision guardrail. Hover/overlap during a drag is
          // allowed; on release, relocate the whole dragged entity together to
          // the nearest clear rectangle rather than rejecting input.
          window.setTimeout(() => relocateGroupToClearSpace(node.id), 0);
        }}
        onNodeClick={(_, node) => {
          if (node.type !== "atlas") return;
          lastNodeClickRef.current = node.id;
          // Box mode already selected the card on pointer-down; avoid a second
          // detail fetch when the click lands on the same node.
          if (pointerDownSelectedNodeRef.current === node.id) {
            pointerDownSelectedNodeRef.current = null;
          } else {
            void selectNode(node.id);
          }
        }}
        onNodeDoubleClick={(_, node) => {
          if (node.type !== "atlas") return;
          // Focus narrows attention; it never auto-expands a card's hidden
          // children. Expansion stays explicit via the per-card expand control.
          void focusOn(node.id);
        }}
        onNodeMouseEnter={(_, node) => {
          if (node.type === "atlas") setHoveredNodeId(node.id);
        }}
        onNodeMouseLeave={() => setHoveredNodeId(null)}
        onEdgeClick={(_, edge) => void selectEdge(edge.id)}
        onPaneClick={() => clearSelection()}
        selectionOnDrag={interactionMode === "select"}
        panOnDrag={interactionMode === "select" ? [1, 2] : true}
        nodesDraggable={interactionMode === "pan"}
        multiSelectionKeyCode="Shift"
        selectionMode={SelectionMode.Partial}
        onlyRenderVisibleElements
        fitView
        minZoom={0.12}
        maxZoom={1.8}
        proOptions={{ hideAttribution: true }}
        className={cn("atlas-grid", loading && "opacity-70")}
        nodesConnectable={false}
        elementsSelectable
        defaultEdgeOptions={{ type: "atlas" }}
      >
        <Background variant={BackgroundVariant.Dots} gap={26} size={1} color="hsl(var(--border) / 0.4)" />
        <Controls
          showInteractive={false}
          position={compactToolbar ? "bottom-left" : "bottom-right"}
        />
        {showMinimap && nodeCount <= 200 && containerWidth >= 760 ? (
          <MiniMap
            pannable
            zoomable
            position="bottom-left"
            nodeStrokeWidth={2}
            nodeColor={(node) => {
              const data = node.data as { node?: GraphNode } | undefined;
              return data?.node ? nodeVisual(data.node.type).color : "#8F8F8F";
            }}
            maskColor="hsl(var(--background) / 0.72)"
            className="!h-24 !w-40"
          />
        ) : null}
      </ReactFlow>

      {/* View summary */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[min(620px,92%)] flex-col gap-2">
        <div className="panel pointer-events-auto flex items-center gap-3 px-3 py-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="shrink-0 text-[0.8125rem] font-semibold">{viewMeta.label}</span>
              {truncated ? (
                <span className="shrink-0" title="Expand a node to reveal its contents">
                  <Badge tone="warning">capped</Badge>
                </span>
              ) : null}
            </div>
            {compactOverlays ? null : (
              <p className="truncate text-[0.6875rem] text-muted-foreground">{viewMeta.hint}</p>
            )}
            {!compactOverlays ? (
              <p className="mt-1 text-[0.6875rem] leading-snug text-muted-foreground">
                {renderedEdgeCount} drawn · {hiddenEdgeCount} type-hidden · {aggregatedEdgeCount} aggregated · {undrawnEdgeCount} other undrawn/dynamic
                {hiddenEdgeTypes.size > 0 ? ` · ${hiddenEdgeTypes.size} filtered type${hiddenEdgeTypes.size === 1 ? "" : "s"}` : ""}
              </p>
            ) : null}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2 border-l border-border pl-3 text-[0.6875rem] text-muted-foreground">
            <span title={`${formatNumber(totalNodes)} nodes in project`}>
              <strong className="text-foreground">{formatNumber(nodeCount)}</strong> nodes
            </span>
            <span
              title={`${formatNumber(totalEdges)} raw relations in project · ${formatNumber(renderedEdgeCount)} drawn arrows · ${formatNumber(renderedRelationCount)} represented relations · ${formatNumber(hiddenEdgeCount)} hidden by type filters · ${formatNumber(aggregatedEdgeCount)} aggregated arrows · ${formatNumber(undrawnEdgeCount)} other unlisted/undrawn (incl. dynamic/unresolved notes)`}
            >
              <strong className="text-foreground">{formatNumber(edgeCount)}</strong> raw →{" "}
              <strong className="text-foreground">{formatNumber(renderedEdgeCount)}</strong> arrows
            </span>
            <button
              type="button"
              onClick={toggleGraphFullscreen}
              aria-pressed={graphFullscreen}
              aria-keyshortcuts="F"
              title={
                graphFullscreen
                  ? "Exit full-window graph (F or Ctrl+Shift+F)"
                  : "Expand graph to full window (F or Ctrl+Shift+F)"
              }
              className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {graphFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          </div>
        </div>

        <details className="panel pointer-events-auto px-3 py-2 text-[0.6875rem]">
          <summary className="cursor-pointer select-none font-medium text-foreground">Graph controls</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1">
              <span className="flex items-center justify-between text-muted-foreground">
                Unrelated opacity <strong className="text-foreground">{Math.round(dimmedOpacity * 100)}%</strong>
              </span>
              <input type="range" min={0.1} max={1} step={0.05} value={dimmedOpacity} onChange={(event) => setDimmedOpacity(Number(event.target.value))} aria-label="Unrelated item opacity" />
            </label>
            <label className="grid gap-1">
              <span className="text-muted-foreground">Focus neighbourhood hops</span>
              <select value={focusHopDepth} onChange={(event) => setFocusHopDepth(Number(event.target.value))} className="h-7 rounded-md border border-border bg-background px-2 text-foreground">
                {[1, 2, 3, 4].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-muted-foreground">Link direction</span>
              <select value={linkDirectionFilter} onChange={(event) => setLinkDirectionFilter(event.target.value as LinkDirectionFilter)} className="h-7 rounded-md border border-border bg-background px-2 text-foreground">
                <option value="all">Incoming / outgoing / both</option>
                <option value="incoming">Incoming only</option>
                <option value="outgoing">Outgoing only</option>
                <option value="mutual">Mutual only</option>
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-muted-foreground">Hover relation type</span>
              <select value={linkTypeFilter} onChange={(event) => setLinkTypeFilter(event.target.value)} className="h-7 rounded-md border border-border bg-background px-2 text-foreground">
                <option value="all">All relation types</option>
                {edgeTypeCounts.filter(([type]) => type !== "CONTAINS").map(([type]) => <option key={type} value={type}>{edgeTypeLabel(type)}</option>)}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-muted-foreground">Animation cap (connected cards)</span>
              <input type="number" min={0} max={100} value={maxAnimatedLinks} onChange={(event) => setMaxAnimatedLinks(Math.max(0, Number(event.target.value) || 0))} className="h-7 rounded-md border border-border bg-background px-2 text-foreground" />
            </label>
            <label className="grid gap-1">
              <span className="text-muted-foreground">Edge labels</span>
              <select value={edgeLabelMode} onChange={(event) => setEdgeLabelMode(event.target.value as EdgeLabelMode)} className="h-7 rounded-md border border-border bg-background px-2 text-foreground">
                <option value="auto">Semantic zoom (auto)</option>
                <option value="always">Always</option>
                <option value="never">Never</option>
              </select>
            </label>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {hiddenEdgeTypes.size > 0 ? <button type="button" onClick={() => setHiddenEdgeTypes(new Set())} className="rounded-md border border-border px-2 py-1 hover:bg-muted">Reset relation filters</button> : null}
            <button type="button" onClick={saveCurrentView} className="rounded-md border border-border px-2 py-1 hover:bg-muted">Save view</button>
            <button type="button" onClick={exportRenderedGraph} className="flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:bg-muted"><Download size={12} />Export JSON</button>
            <button type="button" onClick={exportRenderedGraphMermaid} className="rounded-md border border-border px-2 py-1 hover:bg-muted">Mermaid</button>
            <button type="button" onClick={exportRenderedGraphDot} className="rounded-md border border-border px-2 py-1 hover:bg-muted">DOT</button>
            <button type="button" onClick={exportRenderedGraphCsv} className="rounded-md border border-border px-2 py-1 hover:bg-muted">CSV</button>
          </div>
          {savedViews.length > 0 ? (
            <div className="mt-2 flex max-h-24 flex-wrap gap-1 overflow-auto">
              {savedViews.map((snapshot) => (
                <span key={snapshot.id} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5">
                  <button type="button" onClick={() => void restoreSavedView(snapshot)} title={`Restore ${snapshot.name}`}>{snapshot.name}</button>
                  <button type="button" aria-label={`Delete ${snapshot.name}`} onClick={() => setSavedViewsState((current) => current.filter((item) => item.id !== snapshot.id))}><X size={10} /></button>
                </span>
              ))}
            </div>
          ) : null}

          <div className="mt-2">
            <input value={viewQuery} onChange={(event) => setViewQuery(event.target.value)} placeholder="Find in this view…" aria-label="Find in current view" className="h-7 w-full rounded-md border border-border bg-background px-2 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent" onKeyDown={(event) => { if (event.key === "Enter" && viewMatches[0]) void fitView({ nodes: [{ id: viewMatches[0].id }], duration: 240, maxZoom: 1.1 }); }} />
            {query ? <div className="mt-1 text-muted-foreground">{viewMatches.length} match{viewMatches.length === 1 ? "" : "es"}</div> : null}
            {viewMatches.length > 0 ? (
              <div className="mt-1 flex max-h-24 flex-col overflow-auto rounded-md border border-border">
                {viewMatches.map((match) => <button key={match.id} type="button" onClick={() => void fitView({ nodes: [{ id: match.id }], duration: 240, maxZoom: 1.1 })} className="truncate px-2 py-1 text-left hover:bg-muted">{match.type === "atlas" ? match.data.node.name : match.id}</button>)}
              </div>
            ) : null}
          </div>
        </details>

        {focusId ? (
          <div className="panel pointer-events-auto flex items-center gap-2 px-3 py-1.5 text-[0.6875rem]">
            <Crosshair size={12} className="text-accent" />
            <span className="truncate text-muted-foreground">
              Focused on <span className="text-foreground">{focusName ?? focusId}</span>
            </span>
            <button
              type="button"
              onClick={() => void clearFocus()}
              className="ml-auto shrink-0 rounded-sm px-1.5 py-0.5 text-[0.625rem] text-accent hover:bg-accent/10"
            >
              Clear
            </button>
          </div>
        ) : null}
      </div>

      {/* Interactive Edge Legend & Filter */}
      {edgeTypeCounts.length > 0 ? (
        <div className="pointer-events-none absolute right-3 top-3 z-10 flex max-w-[min(440px,55%)] flex-wrap justify-end gap-1">
          {edgeTypeCounts.map(([type, count]) => {
            const visual = edgeVisual(type);
            const hidden = hiddenEdgeTypes.has(type);
            const rendered = renderedEdgeTypeCounts.get(type);
            const renderedArrows = rendered?.arrows ?? 0;
            const aggregatedArrows = rendered?.aggregatedArrows ?? 0;
            const otherUndrawn = hidden ? 0 : Math.max(0, count - (rendered?.relations ?? 0));
            return (
              <button
                key={type}
                type="button"
                onClick={() => toggleEdgeType(type)}
                aria-pressed={!hidden}
                aria-keyshortcuts={edgeTypeShortcut(type) ? `Alt+${edgeTypeShortcut(type)}` : undefined}
                title={
                  (hidden ? `Show ${edgeTypeLabel(type)} edges` : `Hide ${edgeTypeLabel(type)} edges`) +
                  (edgeTypeShortcut(type) ? ` (Alt+${edgeTypeShortcut(type)})` : "")
                }
                className={cn(
                  "pointer-events-auto flex items-center gap-1.5 rounded-full border bg-card/90 px-2 py-0.5 text-[0.625rem] shadow-sm backdrop-blur transition-opacity",
                  hidden ? "border-border/50 opacity-45" : "border-border hover:border-accent/50",
                )}
              >
                <svg width="16" height="6" viewBox="0 0 16 6" className="shrink-0">
                  <line
                    x1="0"
                    y1="3"
                    x2="16"
                    y2="3"
                    stroke={visual.color}
                    strokeWidth="2"
                    strokeDasharray={visual.dashArray ?? (visual.dashed ? "4 3" : undefined)}
                  />
                </svg>
                <span className="font-medium text-foreground">{edgeTypeLabel(type)}</span>
                {edgeTypeShortcut(type) ? <Kbd>Alt+{edgeTypeShortcut(type)}</Kbd> : null}
                <span className="text-muted-foreground">
                  {hidden
                    ? `${count} hidden`
                    : [
                        `${count} raw → ${renderedArrows} arrows`,
                        aggregatedArrows > 0 ? `${aggregatedArrows} aggregated` : null,
                        otherUndrawn > 0 ? `${otherUndrawn} other` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Minimap toggle only: pan/box/group/frame remain keyboard tools. */}
      <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 flex-col items-center gap-1">
        <div className="panel pointer-events-auto flex items-center gap-1 p-1">
          <button
            type="button"
            onClick={() => setShowMinimap((current) => !current)}
            aria-pressed={showMinimap}
            aria-label="Toggle minimap"
            title="Show / hide minimap"
            className={cn(
              "flex h-7 items-center gap-1 rounded-md px-2 text-[0.6875rem] font-medium transition-colors",
              showMinimap
                ? "bg-accent/15 text-accent"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <MapIcon size={13} />{compactToolbar ? null : "Map"}
          </button>
        </div>
      </div>

      {/* Notes / provenance. Always a collapsed info button; hovering opens the
          panel upward so it never covers the cursor toolbar or the zoom
          controls, and it collapses again on leave. This keeps the same
          behaviour in the normal and full-window graph. */}
      {notes.length > 0 ? (
        <div className="group absolute bottom-3 right-14 z-10 flex flex-col items-end">
          <button
            type="button"
            aria-label="Show provenance notes"
            title="Provenance notes"
            className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-full border border-border bg-card/90 text-accent shadow-sm backdrop-blur transition-colors hover:bg-muted"
          >
            <Info size={13} />
          </button>
          <div className="pointer-events-none invisible absolute bottom-12 right-0 w-72 max-w-[calc(100vw-2rem)] translate-y-1 opacity-0 transition-all group-hover:pointer-events-auto group-hover:visible group-hover:translate-y-0 group-hover:opacity-100">
            <div className="panel flex items-start gap-2 px-3 py-2 text-[0.6563rem] leading-snug text-muted-foreground">
              <Info size={12} className="mt-0.5 shrink-0 text-accent" />
              <div className="max-h-56 space-y-1 overflow-auto pr-1">
                {notes.map((item, index) => (
                  <p key={`${index}-${item.slice(0, 24)}`}>{item}</p>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Loading */}
      {loading ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
          <div className="panel flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
            <Loader2 size={13} className="animate-spin text-accent" />
            Loading graph…
          </div>
        </div>
      ) : null}

      {/* Error */}
      {graphError ? (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-6">
          <div className="panel max-w-sm p-5 text-center">
            <TriangleAlert size={20} className="mx-auto text-destructive" />
            <p className="mt-2 text-sm font-medium">The graph could not be loaded</p>
            <p className="mt-1 text-xs text-muted-foreground">{graphError}</p>
          </div>
        </div>
      ) : null}

      {/* Empty */}
      {isEmpty && !loading && !graphError ? (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-6">
          <div className="panel max-w-sm p-6 text-center">
            <p className="text-sm font-medium">Nothing to draw yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {graph?.notes?.[0] ?? "This project has no verified relationships for this view."}
            </p>
            <div className="mt-4 flex justify-center gap-2">
              <Button variant="primary" size="sm" disabled={analyzing} onClick={() => void analyze(true)}>
                {analyzing ? "Analyzing…" : "Analyze project"}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void openPicker()}>
                Change folder
              </Button>
            </div>
          </div>
        </div>
      ) : null}

    </div>
  );
}

export function GraphCanvas() {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner />
    </ReactFlowProvider>
  );
}
