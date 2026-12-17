import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  useViewport,
  type Edge,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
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
  GraphEdge,
  GraphNode,
  GraphResponse,
} from "../lib/types";
import { cn } from "../lib/utils";
import { edgeTypeShortcut, edgeVisual, nodeVisual, VIEW_OPTIONS } from "../lib/visuals";
import {
  BOX_MARGIN,
  EDGE_TYPES,
  buildNodes,
  clampPositionInsideBox,
  collectDescendantNodeIdsForAtlas,
  collectGroupEntityNodeIds,
  computeLinkRoles,
  findNearbyClearRect,
  flowRect,
  innermostContainingGroup,
  layoutEdges,
  layoutExpansion,
  mergeExpansions,
  nodeHandles,
  nodeSize,
  readSavedViews,
  reanchorRollupEdge,
  recoverRenderedEdgesIfEmpty,
  rectsOverlap,
  savedViewsStorageKey,
  writeSavedViews,
  type EdgeLabelMode,
  type LinkDirectionFilter,
  type LinkRoleInfo,
  type ManualGroup,
  type SavedGraphView,
} from "../lib/graphLayout";
import { useAtlasStore } from "../store/useAtlasStore";
import {
  AtlasNode,
  type AtlasFlowNode,
  type GraphFlowNode,
  type GroupFlowNode,
  type LinkRole,
} from "./AtlasNode";
import { GroupBoundaryNode } from "./GroupBoundaryNode";
import { Badge, Button, Kbd } from "./ui";

const NODE_TYPES = { atlas: AtlasNode, groupBoundary: GroupBoundaryNode };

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
