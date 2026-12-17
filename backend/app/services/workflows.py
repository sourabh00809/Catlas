from __future__ import annotations

from collections import defaultdict
from typing import Any, Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Edge, Evidence, Node, Project
from ..schemas import Workflow, WorkflowStep

MAX_WORKFLOWS = 24
MAX_STEPS = 12
MAX_NODES_PER_STEP = 10

CALL_TYPES = {"CALLS", "HANDLES", "USES"}
FLOW_TYPES = {"CALLS", "READS_FROM", "WRITES_TO", "REQUESTS", "HANDLES", "PASSES_DATA_TO", "RETURNS_TO"}


class _Graph:
    def __init__(self, db: Session, project: Project):
        self.nodes = {
            node.id: node for node in db.execute(select(Node).where(Node.project_id == project.id)).scalars()
        }
        self.edges = list(db.execute(select(Edge).where(Edge.project_id == project.id)).scalars())
        self.out: dict[str, list[Edge]] = defaultdict(list)
        self.inn: dict[str, list[Edge]] = defaultdict(list)
        for edge in self.edges:
            self.out[edge.source_id].append(edge)
            self.inn[edge.target_id].append(edge)
        self._evidence_loaded = False

    def evidence_for(self, db: Session, edge_ids: Iterable[str], node_ids: Iterable[str]) -> list[str]:
        edge_ids = [item for item in edge_ids if item]
        node_ids = [item for item in node_ids if item]
        result: list[str] = []
        if edge_ids:
            for edge in self.edges:
                if edge.id in edge_ids:
                    result.extend(edge.evidence_ids or [])
        if node_ids:
            rows = db.execute(
                select(Evidence).where(Evidence.node_id.in_(node_ids)).order_by(Evidence.start_line)
            ).scalars()
            result.extend(item.id for item in rows)
        # Preserve order, drop duplicates.
        return list(dict.fromkeys(result))[:40]

    def walk(self, start_id: str, edge_types: set[str], depth: int, direction: str = "out") -> list[dict[str, Any]]:
        layers: list[dict[str, Any]] = []
        frontier = [start_id]
        visited = {start_id}
        for _ in range(max(1, depth)):
            next_frontier: list[str] = []
            layer_edges: list[Edge] = []
            for node_id in frontier[:40]:
                source = self.out.get(node_id, []) if direction == "out" else self.inn.get(node_id, [])
                for edge in source:
                    if edge.type not in edge_types:
                        continue
                    other = edge.target_id if direction == "out" else edge.source_id
                    if other in visited:
                        continue
                    visited.add(other)
                    next_frontier.append(other)
                    layer_edges.append(edge)
            if not layer_edges:
                break
            layers.append({"nodes": next_frontier[:MAX_NODES_PER_STEP], "edges": layer_edges[:MAX_NODES_PER_STEP]})
            frontier = next_frontier
            if len(visited) > 60:
                break
        return layers

    def label(self, node_id: str) -> str:
        node = self.nodes.get(node_id)
        return f"{node.type} {node.name}" if node else "unknown"

    def description(self, node_id: str) -> str:
        node = self.nodes.get(node_id)
        if not node:
            return ""
        bits = [node.description or ""]
        if node.file_path:
            bits.append(f"At {node.file_path}:{node.start_line or '?'}.")
        return " ".join(bit for bit in bits if bit).strip()


def _step(title: str, description: str, nodes: Iterable[str] = (), edges: Iterable[str] = (),
          graph: _Graph | None = None, db: Session | None = None,
          evidence: Iterable[str] = (), kind: str = "fact") -> WorkflowStep:
    node_ids = [item for item in dict.fromkeys(nodes) if item]
    edge_ids = [item for item in dict.fromkeys(edges) if item]
    evidence_ids = list(evidence)
    if graph is not None and db is not None:
        evidence_ids = graph.evidence_for(db, edge_ids, node_ids)
    return WorkflowStep(
        title=title, description=description, node_ids=node_ids, edge_ids=edge_ids,
        evidence_ids=evidence_ids[:40], kind=kind,
    )


def _route_workflow(db: Session, project: Project, graph: _Graph, route: Node) -> Workflow:
    method = (route.properties or {}).get("method") or "GET"
    path = (route.properties or {}).get("path") or "/"
    handler_id = (route.properties or {}).get("handler_id")
    if not handler_id:
        handling = [edge for edge in graph.out.get(route.id, []) if edge.type == "HANDLES"]
        handler_id = handling[0].target_id if handling else None
    steps: list[WorkflowStep] = []
    steps.append(_step(
        f"HTTP entry: {method} {path}",
        f"The {route.properties.get('framework', 'web')} framework declares this endpoint. "
        "A request matching this method and path reaches this route. "
        "The route declaration is a verified static fact, but whether it is mounted and reachable at runtime is not proven.",
        [route.id], graph=graph, db=db,
    ))
    visited_nodes = [route.id]
    visited_edges: list[str] = []
    if handler_id and handler_id in graph.nodes:
        handle_edge = next((edge for edge in graph.out.get(route.id, []) if edge.type == "HANDLES"), None)
        steps.append(_step(
            f"Handler: {graph.nodes[handler_id].name}",
            f"The route is wired to {graph.label(handler_id)}. {graph.description(handler_id)}",
            [handler_id], [handle_edge.id] if handle_edge else [], graph=graph, db=db,
        ))
        visited_nodes.append(handler_id)
        if handle_edge:
            visited_edges.append(handle_edge.id)
        layers = graph.walk(handler_id, FLOW_TYPES, 3, direction="out")
        for index, layer in enumerate(layers, start=1):
            node_names = [graph.nodes[item].name for item in layer["nodes"] if item in graph.nodes]
            types = sorted({edge.type for edge in layer["edges"]})
            steps.append(_step(
                f"Step {index + 1}: {', '.join(types).replace('_', ' ').title()}",
                "The handler's statically resolved interactions: " + ", ".join(node_names[:8]) + ". "
                "Only calls whose targets could be resolved are drawn; dynamic dispatch is omitted.",
                layer["nodes"], [edge.id for edge in layer["edges"]], graph=graph, db=db,
            ))
            visited_nodes.extend(layer["nodes"])
            visited_edges.extend(edge.id for edge in layer["edges"])
    else:
        steps.append(_step(
            "Handler could not be resolved",
            "The route declaration was verified, but the handler function could not be linked statically. "
            "Use the source location to inspect how this endpoint is wired.",
            [route.id], graph=graph, db=db, kind="limitation",
        ))

    data_edges = [edge for edge in graph.edges if edge.source_id in visited_nodes and edge.type in {"READS_FROM", "WRITES_TO"}]
    if data_edges:
        steps.append(_step(
            "Data access",
            "The reached code performs these statically detected data operations: " + ", ".join(
                f"{edge.type.replace('_FROM', '').replace('_TO', '').lower()} {graph.label(edge.target_id)}"
                for edge in data_edges[:6]
            ) + ".",
            [edge.target_id for edge in data_edges], [edge.id for edge in data_edges], graph=graph, db=db,
        ))
    request_edges = [edge for edge in graph.edges if edge.source_id in visited_nodes and edge.type == "REQUESTS"]
    if request_edges:
        steps.append(_step(
            "Outbound requests",
            "The reached code sends requests to external services: " + ", ".join(
                graph.label(edge.target_id) for edge in request_edges[:6]
            ) + ".",
            [edge.target_id for edge in request_edges], [edge.id for edge in request_edges], graph=graph, db=db,
        ))
    steps.append(_step(
        "What this walkthrough does not prove",
        "This is a static call path, not a runtime trace. Branches, loops, dynamic dispatch, dependency injection and "
        "framework middleware can change what actually executes.",
        kind="limitation",
    ))
    return Workflow(
        id=f"wf_route_{route.id}",
        title=f"Follow {method} {path}",
        summary=(
            f"Trace the statically resolved path from the {method} {path} route"
            + (f" through {graph.nodes[handler_id].name}" if handler_id in graph.nodes else "")
            + " to the code and data it reaches."
        ),
        steps=steps[:MAX_STEPS],
        node_ids=list(dict.fromkeys(visited_nodes))[:60],
        edge_ids=list(dict.fromkeys(visited_edges))[:80],
        origin="static",
        notes=["Derived from verified route, call and data edges. Execution order is not guaranteed."],
    )


def _lay_of_the_land_workflow(db: Session, project: Project, graph: _Graph) -> Workflow | None:
    systems = [node for node in graph.nodes.values() if node.type == "Module"]
    if not systems:
        return None
    project_node = next((node for node in graph.nodes.values() if node.type == "Project"), None)
    steps = [_step(
        "Project summary",
        (project_node.description if project_node else project.name) or project.name,
        [project_node.id] if project_node else [], graph=graph, db=db,
    )]
    for system in sorted(systems, key=lambda item: (-(item.properties or {}).get("file_count", 0), item.name))[:8]:
        file_count = (system.properties or {}).get("file_count", 0)
        steps.append(_step(
            f"{system.name} system",
            f"{system.description or system.name} This grouping is inferred; it is backed by {file_count} real files.",
            [system.id], graph=graph, db=db, kind="inference",
        ))
    return Workflow(
        id="wf_lay_of_the_land", title="Get the lay of the land",
        summary="A guided tour of the project's inferred systems, starting from measured file facts.",
        steps=steps, node_ids=[node.id for node in systems] + ([project_node.id] if project_node else []),
        edge_ids=[], origin="static",
        notes=["System grouping is a heuristic projection, not a runtime architecture."],
    )


def _tests_workflow(db: Session, project: Project, graph: _Graph) -> Workflow | None:
    tests = [node for node in graph.nodes.values() if node.type == "Test"]
    if not tests:
        return None
    test_edges = [edge for edge in graph.edges if edge.type == "TESTS"]
    steps = [_step(
        "Detected tests",
        f"{len(tests)} test declaration(s) were found. " + ", ".join(node.name for node in tests[:10]) + ".",
        [node.id for node in tests[:12]], graph=graph, db=db,
    )]
    for test in tests[:6]:
        targets = [edge for edge in graph.out.get(test.id, []) if edge.type == "TESTS"]
        if targets:
            steps.append(_step(
                f"{test.name} tests {len(targets)} element(s)",
                "Statically linked targets: " + ", ".join(graph.label(edge.target_id) for edge in targets[:6]) + ".",
                [edge.target_id for edge in targets], [edge.id for edge in targets], graph=graph, db=db,
            ))
        else:
            steps.append(_step(
                f"{test.name} has no resolved target",
                "The test declaration exists, but no tested symbol could be linked statically.",
                [test.id], graph=graph, db=db, kind="limitation",
            ))
    return Workflow(
        id="wf_tests", title="See what is covered by tests",
        summary="Test declarations and the production symbols they statically reference.",
        steps=steps[:MAX_STEPS], node_ids=[node.id for node in tests],
        edge_ids=[edge.id for edge in test_edges], origin="static",
        notes=["Static references indicate what a test touches; they do not prove coverage or that assertions pass."],
    )


def _api_workflow(db: Session, project: Project, graph: _Graph, api: Node) -> Workflow:
    callers = [edge for edge in graph.inn.get(api.id, []) if edge.type == "REQUESTS"]
    steps = [_step(
        f"External endpoint: {api.name}",
        api.description or f"An external endpoint referenced by source code: {api.name}.",
        [api.id], [edge.id for edge in callers], graph=graph, db=db,
    )]
    for edge in callers[:6]:
        caller = graph.nodes.get(edge.source_id)
        if caller is None:
            continue
        steps.append(_step(
            f"Request sent by {caller.name}",
            f"{graph.description(caller)} The request's method and URL are statically known from the call site.",
            [caller.id], [edge.id], graph=graph, db=db,
        ))
        for up in graph.inn.get(caller.id, [])[:4]:
            if up.type in CALL_TYPES and up.source_id in graph.nodes:
                steps.append(_step(
                    f"Reached from {graph.nodes[up.source_id].name}",
                    f"{graph.label(up.source_id)} calls {caller.name}.",
                    [up.source_id], [up.id], graph=graph, db=db,
                ))
    return Workflow(
        id=f"wf_api_{api.id}", title=f"Trace calls to {api.name}",
        summary=f"Which statically analyzed code sends requests to {api.name}.",
        steps=steps[:MAX_STEPS], node_ids=[api.id] + [edge.source_id for edge in callers],
        edge_ids=[edge.id for edge in callers], origin="static",
        notes=["URLs are extracted from source. No request is executed by Code Atlas."],
    )


def list_workflows(db: Session, project: Project) -> list[dict[str, Any]]:
    graph = _Graph(db, project)
    workflows: list[Workflow] = []
    lay_of_the_land = _lay_of_the_land_workflow(db, project, graph)
    if lay_of_the_land:
        workflows.append(lay_of_the_land)
    routes = [node for node in graph.nodes.values() if node.type == "Route"]
    for route in sorted(routes, key=lambda item: (item.file_path or "", item.start_line or 0))[:8]:
        workflows.append(_route_workflow(db, project, graph, route))
    apis = [node for node in graph.nodes.values() if node.type == "API" and (node.properties or {}).get("external")]
    for api in apis[:6]:
        workflows.append(_api_workflow(db, project, graph, api))
    tests = _tests_workflow(db, project, graph)
    if tests:
        workflows.append(tests)
    return [
        {"id": item.id, "title": item.title, "summary": item.summary, "step_count": len(item.steps)}
        for item in workflows[:MAX_WORKFLOWS]
    ]


def get_workflow(db: Session, project: Project, workflow_id: str) -> Workflow | None:
    graph = _Graph(db, project)
    if workflow_id == "wf_lay_of_the_land":
        return _lay_of_the_land_workflow(db, project, graph)
    if workflow_id == "wf_tests":
        return _tests_workflow(db, project, graph)
    if workflow_id.startswith("wf_route_"):
        node = graph.nodes.get(workflow_id[len("wf_route_"):])
        if node is not None and node.type == "Route" and node.project_id == project.id:
            return _route_workflow(db, project, graph, node)
        return None
    if workflow_id.startswith("wf_api_"):
        node = graph.nodes.get(workflow_id[len("wf_api_"):])
        if node is not None and node.type == "API" and node.project_id == project.id:
            return _api_workflow(db, project, graph, node)
        return None
    return None
