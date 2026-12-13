from __future__ import annotations

import itertools
import threading
from collections import Counter, OrderedDict, defaultdict, deque
from typing import Any, Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Edge, Evidence, Node, Project

DEFAULT_NODE_LIMIT = 220
DEFAULT_EDGE_LIMIT = 500

SYMBOL_TYPES = {"Function", "Method", "Component", "Test", "Class", "Interface"}
# Containers the frontend can actually render when a card is expanded. A
# rolled-up relation remembers the nearest one for each endpoint so the arrow
# can leave a parent and land on a specific visible child after expansion.
STRUCTURAL_ANCHOR_TYPES = {
    "Project",
    "Module",
    "Directory",
    "File",
    "Library",
    "Database",
    "API",
    "ExternalService",
}
# Bound the member list on an aggregated arrow. A folder pair can contain
# hundreds of calls; 120 distinct endpoint/type groups is enough to re-anchor
# the dense cases without shipping the whole relation set to the browser.
MAX_ROLLUP_MEMBERS = 120
CHILD_TYPE_ORDER = {
    "Directory": 0,
    "Module": 1,
    "File": 2,
    "Class": 3,
    "Interface": 3,
    "Function": 4,
    "Method": 4,
    "Component": 4,
    "Test": 5,
    "Variable": 6,
}
DATA_EDGE_TYPES = {"PASSES_DATA_TO", "RETURNS_TO", "READS_FROM", "WRITES_TO", "REQUESTS"}
CALL_EDGE_TYPES = {"CALLS", "EXTENDS", "IMPLEMENTS", "USES", "TESTS", "HANDLES", "REQUESTS"}
VIEW_EDGE_TYPES = {
    "overview": {"CONTAINS", "IMPORTS", "CALLS", "USES", "REQUESTS"},
    "architecture": {"CONTAINS", "IMPORTS", "CALLS", "USES", "REQUESTS"},
    "files": {"CONTAINS", "IMPORTS", "USES"},
    "callgraph": CALL_EDGE_TYPES,
    "dataflow": DATA_EDGE_TYPES | {"CALLS", "HANDLES", "CONTAINS"},
    "execution": CALL_EDGE_TYPES | DATA_EDGE_TYPES | {"CONTAINS"},
    "dependencies": {"IMPORTS", "CONTAINS"},
    "impact": CALL_EDGE_TYPES,
}


def node_to_dict(node: Node) -> dict[str, Any]:
    return {
        "id": node.id, "project_id": node.project_id, "type": node.type, "name": node.name,
        "qualified_name": node.qualified_name, "parent_id": node.parent_id,
        "file_path": node.file_path, "language": node.language, "start_line": node.start_line,
        "end_line": node.end_line, "start_column": node.start_column,
        "end_column": node.end_column, "properties": node.properties or {},
        "metadata": node.meta or {}, "description": node.description,
        "confidence": node.confidence, "origin": node.origin,
    }


def edge_to_dict(edge: Edge) -> dict[str, Any]:
    return {
        "id": edge.id, "project_id": edge.project_id, "source_id": edge.source_id,
        "target_id": edge.target_id, "type": edge.type, "direction": edge.direction,
        "label": edge.label, "evidence_ids": edge.evidence_ids or [],
        "confidence": edge.confidence, "origin": edge.origin, "metadata": edge.meta or {},
    }


# Column-by-column selects avoid the cost of SQLAlchemy instantiating and
# populating an ORM object for every row. A project graph is mostly read on every
# view switch, so object construction was a measurable share of the request.
_NODE_COLUMNS = (
    Node.id, Node.project_id, Node.type, Node.name, Node.qualified_name,
    Node.parent_id, Node.file_path, Node.language, Node.start_line, Node.end_line,
    Node.start_column, Node.end_column, Node.properties, Node.meta,
    Node.description, Node.confidence, Node.origin,
)
_EDGE_COLUMNS = (
    Edge.id, Edge.project_id, Edge.source_id, Edge.target_id, Edge.type,
    Edge.direction, Edge.label, Edge.evidence_ids, Edge.confidence, Edge.origin,
    Edge.meta,
)


def _row_to_node_dict(row: Any) -> dict[str, Any]:
    (
        node_id, project_id, type_, name, qualified_name, parent_id, file_path,
        language, start_line, end_line, start_column, end_column, properties,
        meta, description, confidence, origin,
    ) = row
    return {
        "id": node_id, "project_id": project_id, "type": type_, "name": name,
        "qualified_name": qualified_name, "parent_id": parent_id,
        "file_path": file_path, "language": language, "start_line": start_line,
        "end_line": end_line, "start_column": start_column,
        "end_column": end_column, "properties": properties or {},
        "metadata": meta or {}, "description": description,
        "confidence": confidence, "origin": origin,
    }


def _row_to_edge_dict(row: Any) -> dict[str, Any]:
    (
        edge_id, project_id, source_id, target_id, type_, direction, label,
        evidence_ids, confidence, origin, meta,
    ) = row
    return {
        "id": edge_id, "project_id": project_id, "source_id": source_id,
        "target_id": target_id, "type": type_, "direction": direction,
        "label": label, "evidence_ids": evidence_ids or [],
        "confidence": confidence, "origin": origin, "metadata": meta or {},
    }


# Building the projection starts by reading the whole canonical graph. Switching
# views re-read the same rows, so a small LRU keyed by the last successful
# analysis keeps view switches near-instant. The key changes on every completed
# analysis; entries are capped to bound memory.
_GRAPH_CACHE: "OrderedDict[tuple[str, Any], tuple[dict[str, dict], list[dict]]]" = OrderedDict()
_GRAPH_CACHE_MAX = 3
_GRAPH_CACHE_LOCK = threading.Lock()


def _load_project_graph(db: Session, project: Project) -> tuple[dict[str, dict], list[dict]]:
    key = (project.id, project.last_analyzed_at)
    with _GRAPH_CACHE_LOCK:
        cached = _GRAPH_CACHE.get(key)
        if cached is not None:
            _GRAPH_CACHE.move_to_end(key)
            return cached
    nodes = {
        row[0]: _row_to_node_dict(row)
        for row in db.execute(select(*_NODE_COLUMNS).where(Node.project_id == project.id))
    }
    edges = [
        _row_to_edge_dict(row)
        for row in db.execute(select(*_EDGE_COLUMNS).where(Edge.project_id == project.id))
    ]
    child_counts = Counter(edge["source_id"] for edge in edges if edge["type"] == "CONTAINS")
    for node in nodes.values():
        node["child_count"] = child_counts.get(node["id"], 0)
    entry = (nodes, edges)
    with _GRAPH_CACHE_LOCK:
        _GRAPH_CACHE[key] = entry
        while len(_GRAPH_CACHE) > _GRAPH_CACHE_MAX:
            _GRAPH_CACHE.popitem(last=False)
    return entry


def import_cycles(
    nodes: dict[str, dict[str, Any]], edges: list[dict[str, Any]], limit: int = 3
) -> list[list[str]]:
    """Return up to `limit` import cycles between project files.

    Built from static IMPORTS edges only. A cycle here means the files import each
    other directly or transitively; it is a fact about the source, not a claim
    that the code fails at runtime.
    """
    import networkx as nx  # deferred: only the dependencies view needs graph algorithms

    graph = nx.DiGraph()
    for node_id, node in nodes.items():
        if node["type"] == "File":
            graph.add_node(node_id)
    for edge in edges:
        if (
            edge["type"] == "IMPORTS"
            and edge["source_id"] in graph
            and edge["target_id"] in graph
        ):
            graph.add_edge(edge["source_id"], edge["target_id"])
    if graph.number_of_edges() == 0:
        return []
    # Cycle enumeration is bounded: extremely large import graphs are skipped
    # rather than spending request time on a nice-to-have note.
    if graph.number_of_edges() > 5000:
        return []
    return [cycle for cycle in itertools.islice(nx.simple_cycles(graph), limit)]


class GraphViews:
    def __init__(self, db: Session, project: Project, node_limit: int = DEFAULT_NODE_LIMIT,
                 edge_limit: int = DEFAULT_EDGE_LIMIT):
        self.db = db
        self.project = project
        self.node_limit = max(20, min(2500, node_limit))
        self.edge_limit = max(20, min(5000, edge_limit))
        cached_nodes, cached_edges = _load_project_graph(db, project)
        self.nodes = dict(cached_nodes)
        self.edges = list(cached_edges)
        self.degree: Counter = Counter()
        for edge in self.edges:
            self.degree[edge["source_id"]] += 1
            self.degree[edge["target_id"]] += 1
        # Direct containment counts let the UI offer optional expansion without
        # shipping the whole tree. Nested symbols (methods, inner functions,
        # fields) are counted exactly like folders and files. They are computed
        # when the cached graph is built; keep a local fallback for completeness.
        self.child_counts: Counter = Counter(
            edge["source_id"] for edge in self.edges if edge["type"] == "CONTAINS"
        )
        for node in self.nodes.values():
            if "child_count" not in node:
                node["child_count"] = self.child_counts.get(node["id"], 0)

        # Index structural containment once. Views walk parents/children on every
        # node and request; rescanning the full edge list each time made the
        # graph endpoints O(n²) (hundreds of ms for a few thousand edges).
        self.project_id: str | None = next(
            (node_id for node_id, node in self.nodes.items() if node["type"] == "Project"), None
        )
        self.children_map: dict[str, list[str]] = {}
        self.parents_map: dict[str, list[str]] = {}
        for edge in self.edges:
            if edge["type"] != "CONTAINS":
                continue
            self.children_map.setdefault(edge["source_id"], []).append(edge["target_id"])
            self.parents_map.setdefault(edge["target_id"], []).append(edge["source_id"])

        self.notes: list[str] = []

    # ----------------------------------------------------------------- helpers
    def _project_id(self) -> str | None:
        return self.project_id

    def _system_nodes(self) -> list[str]:
        return [
            node_id for node_id, node in self.nodes.items()
            if node["type"] == "Module" and node.get("properties", {}).get("system")
        ]

    def _top_level_dirs(self) -> list[str]:
        return [
            node_id for node_id, node in self.nodes.items()
            if node["type"] == "Directory" and "/" not in (node.get("qualified_name") or "")
        ]

    def _children(self, node_id: str) -> list[str]:
        return self.children_map.get(node_id, [])

    def _parents(self, node_id: str) -> list[str]:
        return self.parents_map.get(node_id, [])

    def _focus_context(self, focus_id: str, include_children: bool = True,
                       depth: int = 1) -> set[str]:
        """Focused nodes and their containment context.

        A focused child should never vanish just because the current view is
        aggregate. Include the node, its ancestors (up to the project) and its
        descendants. ``depth`` is the number of containment levels below the
        focused node, so the neighbourhood-depth control has a real effect in
        structural views too.
        """
        ids = {focus_id}
        current = self.nodes.get(focus_id)
        for _ in range(12):
            parent = current.get("parent_id") if current else None
            if not parent or parent not in self.nodes:
                break
            ids.add(parent)
            current = self.nodes[parent]
        if include_children:
            frontier = [focus_id]
            for _ in range(max(1, depth)):
                next_frontier: list[str] = []
                for parent_id in frontier:
                    for child in self._children(parent_id):
                        if child in self.nodes and child not in ids:
                            ids.add(child)
                            next_frontier.append(child)
                frontier = next_frontier
                if not frontier:
                    break
        return ids

    def _edges_between(self, node_ids: set[str], edge_types: set[str]) -> list[dict[str, Any]]:
        result = []
        for edge in self.edges:
            if edge["type"] not in edge_types:
                continue
            if edge["source_id"] in node_ids and edge["target_id"] in node_ids:
                result.append(edge)
            if len(result) >= self.edge_limit:
                break
        return result

    def _system_files(self, system_id: str) -> list[str]:
        return [child for child in self._children(system_id) if self.nodes.get(child, {}).get("type") == "File"]

    def _symbols_in_files(self, file_ids: Iterable[str]) -> set[str]:
        file_set = set(file_ids)
        # `file_path` is the repository-relative path, not a node id, so match
        # symbols by the path of the selected files (nested methods inherit it).
        paths = {
            node.get("file_path")
            for node_id, node in self.nodes.items()
            if node_id in file_set and node.get("file_path")
        }
        symbols = {
            node_id for node_id, node in self.nodes.items()
            if node["type"] in SYMBOL_TYPES and node.get("file_path") in paths
        }
        if symbols:
            return symbols
        # Fallback for older graphs that only encoded containment.
        return {
            node_id for node_id, node in self.nodes.items()
            if node["type"] in SYMBOL_TYPES and node.get("parent_id") in file_set
        }

    def _breadcrumbs(self, focus_id: str | None) -> list[dict[str, Any]]:
        if not focus_id or focus_id not in self.nodes:
            return []
        chain = []
        current = self.nodes[focus_id]
        for _ in range(12):
            chain.append({"id": current["id"], "name": current["name"], "type": current["type"]})
            parent = current.get("parent_id")
            if not parent or parent not in self.nodes:
                break
            current = self.nodes[parent]
        return list(reversed(chain))

    def children(self, parent_id: str, limit: int = 400) -> dict[str, Any]:
        """Return the direct CONTAINS children of one node.

        Expansion is deliberately one level at a time: folders reveal their
        files and subfolders, classes reveal their methods and fields, and
        functions reveal nested functions. Relationships between the revealed
        children are included so the new detail is not left floating.
        """
        limit = max(1, min(1000, limit))
        parent = self.nodes.get(parent_id)
        if parent is None:
            return {
                "project_id": self.project.id,
                "parent_id": parent_id,
                "parent": None,
                "nodes": [],
                "edges": [],
                "child_count": 0,
                "total_children": 0,
                "truncated": False,
                "notes": ["This node is not part of the project graph."],
            }
        child_ids = list(dict.fromkeys(
            child for child in self._children(parent_id) if child in self.nodes
        ))
        child_ids.sort(key=lambda child_id: (
            CHILD_TYPE_ORDER.get(self.nodes[child_id]["type"], 9),
            self.nodes[child_id].get("start_line") or 0,
            self.nodes[child_id]["name"].lower(),
        ))
        total = len(child_ids)
        visible = child_ids[:limit]
        visible_set = set(visible)
        edges = [
            edge for edge in self.edges
            if edge["type"] == "CONTAINS"
            and edge["source_id"] == parent_id
            and edge["target_id"] in visible_set
        ]
        related: list[dict[str, Any]] = []
        for edge in self.edges:
            if edge["type"] == "CONTAINS":
                continue
            if edge["source_id"] in visible_set and edge["target_id"] in visible_set:
                related.append(edge)
                if len(related) >= self.edge_limit:
                    break
        edges.extend(related)

        notes: list[str] = []
        if total == 0:
            notes.append("This node has no contained children.")
        elif total > len(visible):
            notes.append(f"Showing {len(visible)} of {total} direct children.")
        if parent["type"] in {"Project", "Module", "Directory"}:
            notes.append("Children are folders and files revealed on demand.")
        elif parent["type"] in {"Class", "Interface"}:
            notes.append("Children are methods, fields and nested declarations.")
        elif parent["type"] in {"Function", "Method", "Component"}:
            notes.append("Children are nested functions, classes and variables.")
        return {
            "project_id": self.project.id,
            "parent_id": parent_id,
            "parent": parent,
            "nodes": [self.nodes[child_id] for child_id in visible],
            "edges": edges,
            "child_count": total,
            "total_children": total,
            "truncated": total > len(visible),
            "notes": notes,
        }

    def _budget(self, candidates: set[str], focus_id: str | None = None) -> set[str]:
        if len(candidates) <= self.node_limit:
            return candidates
        priority_types = {"Route", "File", "Module", "API", "Database", "Project", "Directory"}
        ordered = sorted(
            candidates,
            key=lambda node_id: (
                node_id == focus_id,
                self.nodes[node_id]["type"] in priority_types,
                self.degree[node_id],
                -len(self.nodes[node_id]["name"]),
            ),
            reverse=True,
        )
        selected = set(ordered[: self.node_limit])
        if focus_id and focus_id in self.nodes:
            # The focused node is always retained, even when the view's
            # candidate set is smaller than the budget. Otherwise focusing a
            # child from an expansion can silently fall back to parent items.
            selected.add(focus_id)
        self.notes.append(
            f"Showing {len(selected)} of {len(candidates)} nodes to keep the graph responsive. "
            "Drill into a folder, file or symbol to see the rest."
        )
        return selected

    def _neighbors(self, start: set[str], depth: int, edge_types: set[str],
                   reverse: bool = True, reverse_only: bool = False) -> tuple[set[str], list[dict[str, Any]]]:
        adjacency: dict[str, list[tuple[str, dict[str, Any]]]] = defaultdict(list)
        for edge in self.edges:
            if edge["type"] not in edge_types:
                continue
            if not reverse_only:
                adjacency[edge["source_id"]].append((edge["target_id"], edge))
            if reverse:
                adjacency[edge["target_id"]].append((edge["source_id"], edge))
        seen = set(start)
        traversed: dict[str, dict[str, Any]] = {}
        queue = deque((node_id, 0) for node_id in start)
        while queue:
            node_id, distance = queue.popleft()
            if distance >= depth:
                continue
            for neighbor, edge in adjacency.get(node_id, []):
                traversed[edge["id"]] = edge
                if neighbor not in seen:
                    seen.add(neighbor)
                    queue.append((neighbor, distance + 1))
        return seen, list(traversed.values())

    def _result(self, view: str, node_ids: Iterable[str], edge_types: set[str],
                focus_id: str | None, extra_notes: list[str] | None = None,
                meta: dict[str, Any] | None = None,
                extra_edges: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        node_set = self._budget(set(node_ids), focus_id)
        deduped: dict[str, dict[str, Any]] = {}
        # Containment is a rendered relation in its own right, independently of
        # which other relation types a view uses for traversal/filtering. It can
        # only render when both ends are present, so nothing is inferred.
        result_edge_types = edge_types | {"CONTAINS"}
        for edge in self._edges_between(node_set, result_edge_types):
            deduped.setdefault(edge["id"], edge)
        # Roll-up projections replace many child-level relations with one arrow
        # between their visible parents. They share the representative edge id
        # so the inspector can still open a real underlying relationship.
        for edge in extra_edges or []:
            deduped[edge["id"]] = edge
        edges = list(deduped.values())
        result_meta = {
            "total_nodes": len(self.nodes),
            "total_edges": len(self.edges),
            "shown_nodes": len(node_set),
            "shown_edges": len(edges),
            "truncated": len(node_set) < len(set(node_ids)),
            "focus": self.nodes.get(focus_id or "", {}).get("name"),
            **({"view_meta": meta} if meta else {}),
        }
        notes = self.notes + (extra_notes or [])
        return {
            "project_id": self.project.id,
            "view": view,
            "focus_id": focus_id,
            "nodes": [self.nodes[node_id] for node_id in node_set],
            "edges": edges,
            "breadcrumbs": self._breadcrumbs(focus_id),
            "capabilities": self.project.capabilities or {},
            "meta": result_meta,
            "notes": notes,
        }

    # ---------------------------------------------------------- roll-up views
    def _canonical_parent(self, node_id: str) -> str | None:
        """Resolve a node to the top-level card that represents it.

        Walking the real ``parent_id`` chain (not the extra system/Member
        containment edges) guarantees a symbol is counted once, under the folder
        the file system actually places it in. Libraries, databases and APIs are
        direct project children and therefore represent themselves. System
        ``Module`` cards are intentionally dropped: they duplicate a folder and
        were the reason the architecture view rendered two cards per folder.
        """
        node = self.nodes.get(node_id)
        if node is None:
            return None
        if node["type"] == "Project":
            return node_id
        if node["type"] == "Module" and (node.get("properties") or {}).get("system"):
            return None
        project_id = self._project_id()
        current = node
        seen = {node_id}
        for _ in range(32):
            parent_id = current.get("parent_id")
            if not parent_id or parent_id not in self.nodes:
                return current["id"]
            if parent_id == project_id:
                return current["id"]
            if parent_id in seen:
                return current["id"]
            seen.add(parent_id)
            current = self.nodes[parent_id]
        return current["id"]

    def _rollup_parent_map(self) -> dict[str, str]:
        mapping: dict[str, str] = {}
        for node_id in self.nodes:
            parent = self._canonical_parent(node_id)
            if parent:
                mapping[node_id] = parent
        return mapping

    def _structural_anchors(self, node_id: str) -> list[str]:
        """Renderable ancestors of an endpoint, nearest first.

        One-level expansion may reveal a subfolder before the file that owns the
        endpoint is rendered. Keeping the whole chain (file → subfolder → top
        folder → project) lets the canvas re-anchor the arrow at whichever level
        the user has actually expanded.
        """
        current = self.nodes.get(node_id)
        if current is None:
            return []
        anchors: list[str] = []
        seen: set[str] = set()
        for _ in range(32):
            if current["id"] in seen:
                break
            seen.add(current["id"])
            if current["type"] in STRUCTURAL_ANCHOR_TYPES:
                anchors.append(current["id"])
                if len(anchors) >= 8:
                    break
            parent_id = current.get("parent_id")
            if not parent_id or parent_id not in self.nodes:
                break
            current = self.nodes[parent_id]
        return anchors

    def _rollup_edges(
        self,
        parent_map: dict[str, str],
        edge_types: set[str],
        buckets: dict[str, str],
    ) -> tuple[set[str], list[dict[str, Any]]]:
        groups: dict[tuple[str, str, str], list[dict[str, Any]]] = defaultdict(list)
        for edge in self.edges:
            if edge["type"] not in edge_types:
                continue
            source = parent_map.get(edge["source_id"])
            target = parent_map.get(edge["target_id"])
            if not source or not target or source == target:
                continue
            bucket = buckets.get(edge["type"])
            if bucket is None:
                continue
            groups[(source, target, bucket)].append(edge)

        nouns = {
            "CALLS": "calls",
            "IMPORTS": "imports",
            "USES": "references",
            "REQUESTS": "requests",
            "DATA": "data links",
        }
        anchor_cache: dict[str, list[str]] = {}

        def anchors(node_id: str) -> list[str]:
            if node_id not in anchor_cache:
                anchor_cache[node_id] = self._structural_anchors(node_id)
            return anchor_cache[node_id]

        involved: set[str] = set()
        rollups: list[dict[str, Any]] = []
        for (source, target, bucket), group in groups.items():
            representative = group[0]
            count = len(group)
            # Group identical child pairs so a repeated call between the same
            # two functions stays one member with a count. Each member carries
            # the nearest renderable container of both endpoints, letting the
            # canvas re-anchor the aggregate arrow when either side expands.
            member_groups: dict[tuple[str, str, str], list[dict[str, Any]]] = defaultdict(list)
            for edge in group:
                member_groups[
                    (edge["source_id"], edge["target_id"], edge["type"])
                ].append(edge)
            member_items = sorted(
                member_groups.items(),
                key=lambda item: (-len(item[1]), item[0]),
            )
            members: list[dict[str, Any]] = []
            represented = 0
            for (member_source, member_target, member_type), member_edges in member_items:
                if len(members) >= MAX_ROLLUP_MEMBERS:
                    break
                source_anchors = anchors(member_source)
                target_anchors = anchors(member_target)
                members.append({
                    "source_id": member_source,
                    "target_id": member_target,
                    "source_anchor": source_anchors[0] if source_anchors else member_source,
                    "target_anchor": target_anchors[0] if target_anchors else member_target,
                    "source_anchors": source_anchors,
                    "target_anchors": target_anchors,
                    "type": member_type,
                    "edge_id": member_edges[0]["id"],
                    "count": len(member_edges),
                })
                represented += len(member_edges)
            metadata = dict(representative.get("metadata") or {})
            metadata.update({
                "aggregated": True,
                "rollup": True,
                "count": count,
                "source_types": sorted({edge["type"] for edge in group}),
                "member_count": len(members),
                "member_total": represented,
                "members": members,
            })
            evidence: list[str] = []
            for edge in group:
                for evidence_id in edge.get("evidence_ids") or []:
                    if evidence_id not in evidence:
                        evidence.append(evidence_id)
            label = representative.get("label")
            if count > 1:
                label = f"{count} {nouns.get(bucket, 'relationships')}"
            rollup = {
                **representative,
                "source_id": source,
                "target_id": target,
                "label": label,
                "evidence_ids": evidence[:10],
                "metadata": metadata,
                "origin": "heuristic:rollup",
                "confidence": min(float(edge.get("confidence") or 1.0) for edge in group),
            }
            involved.update((source, target))
            rollups.append(rollup)
        return involved, rollups

    def _rollup(
        self,
        view: str,
        focus_id: str | None,
        edge_types: set[str],
        buckets: dict[str, str],
        extra_notes: list[str],
        meta: dict[str, Any] | None = None,
        structural_only: bool = False,
    ) -> dict[str, Any]:
        project_id = self._project_id()
        parent_map = self._rollup_parent_map()
        involved, extra_edges = self._rollup_edges(parent_map, edge_types, buckets)
        ids: set[str] = set()
        if project_id:
            ids.add(project_id)
        # Keep the project's direct folder cards so the starting view is the
        # same parent-folder map the user expands from. Root-level files are only
        # kept when they actually take part in the view's relations; architecture
        # is folder-only, so stray config files do not clutter it.
        for node_id, node in self.nodes.items():
            if node.get("parent_id") != project_id:
                continue
            if node["type"] == "Directory":
                ids.add(node_id)
            elif not structural_only and node["type"] == "File" and node_id in involved:
                ids.add(node_id)
        if not structural_only:
            ids |= involved
        else:
            # Architecture stays compact: external packages do not get their own
            # cards here, so drop roll-up arrows that would point outside the
            # rendered structural set instead of drawing dangling edges.
            extra_edges = [
                edge for edge in extra_edges
                if edge["source_id"] in ids and edge["target_id"] in ids
            ]
        return self._result(
            view,
            ids,
            edge_types,
            focus_id,
            extra_notes,
            meta=meta,
            extra_edges=extra_edges,
        )

    # ------------------------------------------------------------------ views
    def overview(self, focus_id: str | None, depth: int = 2) -> dict[str, Any]:
        project_id = self._project_id()
        systems = self._system_nodes()
        if focus_id and focus_id in self.nodes:
            # Overview is normally project + systems, but a focus is an explicit
            # drill-down. Show the focused node's containment context instead of
            # dropping it because it is not a system.
            ids = self._focus_context(focus_id, depth=depth)
            levels = "immediate" if depth <= 1 else f"up to {depth} levels of"
            result = self._result(
                "overview",
                ids,
                VIEW_EDGE_TYPES["overview"] | {"CONTAINS"},
                focus_id,
                [
                    f"Focused on {self.nodes[focus_id]['name']}. Showing {levels} containment context."
                ],
                meta={"focus_depth": depth},
            )
            return result
        if not systems:
            dirs = self._top_level_dirs()
            ids = set(dirs) | ({project_id} if project_id else set())
            return self._result("overview", ids, {"CONTAINS", "IMPORTS", "CALLS", "USES"}, None,
                                ["No architectural systems were inferred; showing top-level folders."])
        ids = set(systems) | ({project_id} if project_id else set())
        edges = [
            edge for edge in self.edges
            if edge["type"] == "CONTAINS" and edge["source_id"] == project_id and edge["target_id"] in systems
        ]
        edges += [
            edge for edge in self.edges
            if edge["type"] in VIEW_EDGE_TYPES["overview"] and edge["source_id"] in systems and edge["target_id"] in systems
        ]
        notes = [
            "System grouping is inferred from frameworks, folders, routes and imports; it is not a runtime architecture.",
            "Each system card is backed by real files. Expand a card to see its files.",
        ]
        # Reuse _result for breadcrumbs/capabilities, but pass the aggregate edges directly.
        node_set = self._budget(ids, focus_id)
        edges = [edge for edge in edges if edge["source_id"] in node_set and edge["target_id"] in node_set]
        return {
            "project_id": self.project.id, "view": "overview", "focus_id": focus_id,
            "nodes": [self.nodes[node_id] for node_id in node_set], "edges": edges,
            "breadcrumbs": self._breadcrumbs(focus_id), "capabilities": self.project.capabilities or {},
            "meta": {
                "total_nodes": len(self.nodes), "total_edges": len(self.edges),
                "shown_nodes": len(node_set), "shown_edges": len(edges),
                "truncated": len(node_set) < len(ids), "systems": len(systems),
            },
            "notes": self.notes + notes,
        }

    def architecture(self, focus_id: str | None, depth: int = 2) -> dict[str, Any]:
        project_id = self._project_id()
        if focus_id and focus_id in self.nodes:
            systems = set(self._system_nodes())
            dirs = set(self._top_level_dirs())
            ids = systems | dirs | ({project_id} if project_id else set())
            ids |= self._focus_context(focus_id, depth=depth)
            levels = "immediate" if depth <= 1 else f"up to {depth} levels of"
            notes = [
                f"Focused on {self.nodes[focus_id]['name']}. Showing {levels} containment context."
            ]
            return self._result(
                "architecture",
                ids,
                {"CONTAINS", "IMPORTS", "CALLS", "USES", "REQUESTS"},
                focus_id,
                notes,
                meta={"focus_depth": depth},
            )
        buckets = {
            "IMPORTS": "IMPORTS",
            "CALLS": "CALLS",
            "HANDLES": "CALLS",
            "TESTS": "CALLS",
            "REQUESTS": "REQUESTS",
            "USES": "USES",
            "EXTENDS": "USES",
            "IMPLEMENTS": "USES",
        }
        return self._rollup(
            "architecture",
            focus_id,
            {"CONTAINS", "IMPORTS", "CALLS", "USES", "REQUESTS"},
            buckets,
            [
                "Architecture rolls every top-level folder into one card; expand a folder to reveal files and symbols.",
                "Arrows between folders aggregate the real imports, calls and references underneath them.",
            ],
            meta={"rollup": "top-level", "focus_depth": depth},
            structural_only=True,
        )

    def files(self, focus_id: str | None) -> dict[str, Any]:
        project_id = self._project_id()
        focus = self.nodes.get(focus_id or "")
        if focus and focus["type"] in {"Module"}:
            files = self._system_files(focus_id or "")
            ids = set(files) | {focus_id}
            edges = self._edges_between(ids, {"CONTAINS", "IMPORTS"})
            edges += [edge for edge in self.edges if edge["type"] == "CONTAINS" and edge["source_id"] == focus_id and edge["target_id"] in ids]
            return self._result("files", ids, {"CONTAINS", "IMPORTS"}, focus_id,
                                [f"Files in the {focus['name']} system."])
        if focus and focus["type"] == "Directory":
            children = set(self._children(focus_id or ""))
            files = [item for item in children if self.nodes[item]["type"] == "File"]
            dirs = [item for item in children if self.nodes[item]["type"] == "Directory"]
            ids = children | {focus_id}
            # Add imports that connect visible files, and imports to files inside subdirectories.
            file_ids = set(files)
            for sub in dirs:
                for node_id in self._children(sub):
                    if self.nodes[node_id]["type"] == "File":
                        file_ids.add(node_id)
            for edge in self.edges:
                if edge["type"] == "IMPORTS" and edge["source_id"] in file_ids and edge["target_id"] in file_ids:
                    ids.add(edge["source_id"])
                    ids.add(edge["target_id"])
            notes = [
                "Showing the immediate contents of "
                f"{(focus.get('properties') or {}).get('path') or focus['name']}."
            ]
            if dirs:
                notes.append("Expand a folder to reveal its files, or a file to reveal its symbols.")
            return self._result("files", ids, {"CONTAINS", "IMPORTS"}, focus_id, notes)
        if focus and focus["type"] == "File":
            ids, traversed = self._neighbors({focus_id or ""}, 1, {"IMPORTS"}, reverse=True)
            return self._result("files", ids, {"CONTAINS", "IMPORTS"}, focus_id,
                                ["Neighbouring files connected by imports."])
        dirs = set(self._top_level_dirs())
        root_files = {
            node_id for node_id, node in self.nodes.items()
            if node["type"] == "File" and node.get("parent_id") == project_id
        }
        ids = dirs | root_files | ({project_id} if project_id else set())
        return self._result("files", ids, {"CONTAINS", "IMPORTS"}, focus_id,
                            ["Showing top-level folders and root files. Expand a folder to reveal its contents."])

    def callgraph(self, focus_id: str | None, depth: int) -> dict[str, Any]:
        focus = self.nodes.get(focus_id or "")
        if focus and focus["type"] in {"File", "Module", "Directory"}:
            if focus["type"] == "Directory":
                files = {
                    node_id for node_id, node in self.nodes.items()
                    if node["type"] == "File" and (node.get("file_path") or "").startswith((focus.get("qualified_name") or "") + "/")
                }
            else:
                files = set(self._system_files(focus_id or "")) if focus["type"] == "Module" else {focus_id}
            symbol_ids = self._symbols_in_files(files)
            # Depth controls how far the call neighbourhood reaches from the
            # symbols defined in this file/system.
            ids, traversed = self._neighbors(symbol_ids, max(1, depth), CALL_EDGE_TYPES, reverse=True)
            ids |= symbol_ids | {focus_id}
            edges = self._edges_between(ids, CALL_EDGE_TYPES)
            notes = [
                f"Symbols defined in {focus['name']} and call relationships within "
                f"{max(1, depth)} hop{'s' if depth > 1 else ''}."
            ]
            result = self._result("callgraph", ids, CALL_EDGE_TYPES, focus_id, notes,
                                  meta={"call_depth": max(1, depth)})
            # Only keep call edges among visible symbols; container CONTAINS is added for orientation.
            visible = {node["id"] for node in result["nodes"]}
            merged = {edge["id"]: edge for edge in edges if edge["source_id"] in visible and edge["target_id"] in visible}
            for edge in self.edges:
                if edge["type"] == "CONTAINS" and edge["source_id"] == focus_id and edge["target_id"] in visible:
                    merged[edge["id"]] = edge
            result["edges"] = list(merged.values())
            result["meta"]["shown_edges"] = len(result["edges"])
            return result
        if focus and focus["type"] in SYMBOL_TYPES:
            ids, traversed = self._neighbors({focus_id or ""}, depth, CALL_EDGE_TYPES, reverse=True)
            # Direct children keep nested functions, methods and fields visible
            # when a container symbol is focused.
            ids |= set(self._children(focus_id or ""))
            ids.add(focus_id or "")
            return self._result("callgraph", ids, CALL_EDGE_TYPES, focus_id,
                                ["Call relationships resolved statically. Unresolved dynamic calls are listed in each inspector."])
        buckets = {
            "CALLS": "CALLS",
            "HANDLES": "CALLS",
            "TESTS": "CALLS",
            "REQUESTS": "CALLS",
            "USES": "USES",
            "EXTENDS": "USES",
            "IMPLEMENTS": "USES",
        }
        return self._rollup(
            "callgraph",
            focus_id,
            CALL_EDGE_TYPES,
            buckets,
            [
                "Starting from top-level folders. Arrows aggregate calls between their descendants, "
                "including calls whose endpoints live in different folders.",
                "Expand or focus a folder to reveal its files and functions.",
            ],
            meta={"rollup": "top-level"},
        )

    def dataflow(self, focus_id: str | None, depth: int) -> dict[str, Any]:
        if focus_id and focus_id in self.nodes:
            ids, traversed = self._neighbors({focus_id}, depth, DATA_EDGE_TYPES, reverse=True)
            ids.add(focus_id)
            result = self._result("dataflow", ids, DATA_EDGE_TYPES, focus_id,
                                  ["Data relationships are statically known arguments, returns, database reads/writes and API requests."])
            return result
        related = set()
        for edge in self.edges:
            if edge["type"] in DATA_EDGE_TYPES:
                related.add(edge["source_id"])
                related.add(edge["target_id"])
        notes = ["Each edge is backed by a source location. Runtime values are never inferred."]
        if not related:
            notes.append("No statically knowable data relationships were found in this project.")
        buckets = {edge_type: "DATA" for edge_type in DATA_EDGE_TYPES}
        return self._rollup(
            "dataflow",
            focus_id,
            DATA_EDGE_TYPES,
            buckets,
            notes
            + [
                "Starting from top-level folders. Arrows aggregate data links between their descendants.",
                "Expand or focus a folder to see the exact argument, return and storage relationships.",
            ],
            meta={"rollup": "top-level"},
        )

    def dependencies(self, focus_id: str | None, depth: int) -> dict[str, Any]:
        focus = self.nodes.get(focus_id or "")
        if focus and focus["type"] == "Module":
            files = set(self._system_files(focus_id or ""))
            ids, _ = self._neighbors(files, max(1, depth), {"IMPORTS"}, reverse=False)
            ids |= files
            return self._result("dependencies", ids, {"IMPORTS"}, focus_id,
                                ["External libraries and internal files imported by this system."])
        if focus and focus["type"] in {"File", "Library"}:
            ids, _ = self._neighbors({focus_id or ""}, max(1, depth), {"IMPORTS"}, reverse=True)
            ids.add(focus_id or "")
            return self._result("dependencies", ids, {"IMPORTS"}, focus_id,
                                ["Import dependencies and dependents. All import edges point at their source line."])
        notes = [
            "Import dependencies start from top-level folders and external packages. "
            "Expand a folder to isolate its files."
        ]
        cycles = import_cycles(self.nodes, self.edges)
        if cycles:
            described = "; ".join(
                " → ".join(self.nodes[node_id]["name"] for node_id in cycle + [cycle[0]])
                for cycle in cycles
            )
            notes.append(
                f"Static import cycle detected: {described}. "
                "This is read from import statements, not a runtime failure."
            )
        return self._rollup(
            "dependencies",
            focus_id,
            {"IMPORTS"},
            {"IMPORTS": "IMPORTS"},
            notes
            + [
                "Arrows aggregate imports between descendants of different top-level folders and packages.",
            ],
            meta={"rollup": "top-level"},
        )

    def execution(self, focus_id: str | None, depth: int) -> dict[str, Any]:
        start_ids: set[str] = set()
        notes: list[str] = []
        if focus_id and focus_id in self.nodes:
            start_ids.add(focus_id)
        else:
            routes = {node_id for node_id, node in self.nodes.items() if node["type"] == "Route"}
            if routes:
                start_ids = routes
                notes.append("Starting from detected HTTP routes. Select a function to start from it instead.")
            else:
                incoming = Counter()
                outgoing = Counter()
                for edge in self.edges:
                    if edge["type"] == "CALLS":
                        incoming[edge["target_id"]] += 1
                        outgoing[edge["source_id"]] += 1
                symbol_types = {"Function", "Component", "Method"}
                main_names = {"main", "head", "app", "start", "run", "server", "bootstrap", "init", "entry", "__main__", "index"}

                def is_main_name(node_id: str) -> bool:
                    name = self.nodes[node_id]["name"].lower()
                    return name in main_names

                def main_score(node_id: str) -> int:
                    score = 0
                    if is_main_name(node_id):
                        score += 1000
                    if incoming[node_id] == 0:
                        score += 100
                    score += outgoing[node_id] * 2
                    return score

                all_symbols = [
                    node_id for node_id, node in self.nodes.items()
                    if node["type"] in symbol_types
                ]
                main_like = [node_id for node_id in all_symbols if is_main_name(node_id)]
                if main_like:
                    ordered = sorted(
                        main_like,
                        key=lambda item: (-main_score(item), self.nodes[item]["name"].lower(), item),
                    )
                    start_ids = {ordered[0]}
                    notes.append(
                        "No HTTP routes were detected. Starting from a main/head symbol instead of an arbitrary top-level function."
                    )
                else:
                    candidates = [
                        node_id for node_id in all_symbols
                        if outgoing[node_id] > 0 and incoming[node_id] == 0
                    ]
                    if not candidates:
                        candidates = [node_id for node_id in all_symbols if outgoing[node_id] > 0]
                    if not candidates:
                        candidates = all_symbols
                    ordered = sorted(
                        candidates,
                        key=lambda item: (-main_score(item), -outgoing[item], self.nodes[item]["name"].lower(), item),
                    )
                    start_ids = {ordered[0]} if ordered else set()
                    notes.append(
                        "No HTTP routes were detected. Starting from the clearest main/head entry, not a random node."
                    )
        edge_types = {"CALLS", "HANDLES", "REQUESTS", "READS_FROM", "WRITES_TO", "TESTS"}
        # Route → handler → service → repository → data is typically four hops.
        # When starting from routes, keep enough depth to reach real data access.
        effective_depth = depth if (focus_id and focus_id in self.nodes) else max(depth, 4)
        ids, traversed = self._neighbors(start_ids, effective_depth, edge_types, reverse=False)
        ids |= start_ids
        notes.append("This is a static call path, not a runtime trace. Conditions and dynamic dispatch may change actual execution.")
        return self._result("execution", ids, edge_types, focus_id, notes,
                            meta={"static_path": True, "depth": effective_depth, "entry_nodes": sorted(start_ids)[:10]})

    def impact(self, focus_id: str | None, depth: int) -> dict[str, Any]:
        if not focus_id or focus_id not in self.nodes:
            return self._result("impact", set(), {"CALLS"}, focus_id,
                                ["Select a function, class or file to calculate its static change impact."],
                                meta={"need_focus": True})
        ids, traversed = self._neighbors({focus_id}, depth, {"CALLS", "HANDLES", "TESTS", "USES"},
                                         reverse=True, reverse_only=True)
        ids.add(focus_id)
        return self._result("impact", ids, {"CALLS", "HANDLES", "TESTS", "USES"}, focus_id,
                            ["Static reverse dependencies: these elements reference the selected element and may be affected by a change. This is not a runtime guarantee."],
                            meta={"static_impact": True, "depth": depth})

    def build(self, view: str, focus_id: str | None = None, depth: int = 2) -> dict[str, Any]:
        depth = max(1, min(8, depth))
        if view == "overview":
            return self.overview(focus_id, depth)
        if view == "architecture":
            return self.architecture(focus_id, depth)
        if view == "files":
            return self.files(focus_id)
        if view == "callgraph":
            return self.callgraph(focus_id, depth)
        if view == "dataflow":
            return self.dataflow(focus_id, depth)
        if view == "dependencies":
            return self.dependencies(focus_id, depth)
        if view == "execution":
            return self.execution(focus_id, depth)
        if view == "impact":
            return self.impact(focus_id, depth)
        return self.overview(focus_id)
