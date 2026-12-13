from __future__ import annotations

from collections import Counter
from pathlib import Path

import pytest

from app.analysis.graph_builder import GraphBuilder
from app.analysis.pipeline import _parse_one
from app.analysis.scanner import scan_project


def _build_example(root: str) -> tuple[GraphBuilder, object]:
    scan = scan_project(root)
    raw_files = []
    for scanned in scan.files:
        if not scanned.is_source:
            continue
        source = scanned.content
        if source is None:
            source = Path(scanned.abs_path).read_text(encoding="utf-8", errors="replace")
        raw_files.append(_parse_one(scanned, source))
    builder = GraphBuilder("test-project", scan, raw_files)
    return builder, builder.build()


@pytest.fixture(scope="module")
def example_graph(example_root):
    _builder, result = _build_example(example_root)
    return result


def _find(nodes, name: str, file_suffix: str | None = None):
    return [
        node for node in nodes
        if node["name"] == name and (file_suffix is None or str(node.get("file_path") or "").endswith(file_suffix))
    ]


def test_example_graph_is_connected_and_evidence_backed(example_graph):
    result = example_graph
    node_ids = {node["id"] for node in result.nodes}
    assert len(result.nodes) > 100
    assert len(result.edges) > 100

    assert all(node["id"] == node["id"] for node in result.nodes)
    for edge in result.edges:
        assert edge["source_id"] in node_ids, edge
        assert edge["target_id"] in node_ids, edge
        if edge["type"] != "CONTAINS":
            assert edge["evidence_ids"], f"{edge['type']} edge without evidence: {edge}"
        assert 0 < edge["confidence"] <= 1

    types = Counter(edge["type"] for edge in result.edges)
    assert types["CALLS"] >= 40
    assert types["HANDLES"] >= 8
    assert types["CONTAINS"] > 0

    # Every declaration/file/route is under the project tree. External libraries and
    # inferred data/API nodes are deliberately attached as relationship targets only.
    contained = {edge["target_id"] for edge in result.edges if edge["type"] == "CONTAINS"}
    roots = [node for node in result.nodes if node["type"] == "Project"]
    assert len(roots) == 1
    structural_types = {"Directory", "File", "Class", "Function", "Method", "Component", "Test", "Variable", "Route"}
    for node in result.nodes:
        if node["type"] not in structural_types:
            continue
        assert node["id"] in contained, f"{node['type']} {node['name']} is not connected to the hierarchy"


def test_node_and_edge_ids_are_stable(example_root):
    _first_builder, first = _build_example(example_root)
    _second_builder, second = _build_example(example_root)
    assert {node["id"] for node in first.nodes} == {node["id"] for node in second.nodes}
    assert {edge["id"] for edge in first.edges} == {edge["id"] for edge in second.edges}


def test_annotation_based_calls_resolve_route_to_repository(example_graph):
    result = example_graph
    route_handler = _find(result.nodes, "create_task", "api/routes.py")
    service_method = _find(result.nodes, "create_task", "services/tasks.py")
    repository_method = _find(result.nodes, "create", "repository.py")
    assert route_handler and service_method and repository_method

    edges = {
        (edge["source_id"], edge["target_id"], edge["type"])
        for edge in result.edges
    }
    assert (route_handler[0]["id"], service_method[0]["id"], "CALLS") in edges
    assert (service_method[0]["id"], repository_method[0]["id"], "CALLS") in edges

    list_route = _find(result.nodes, "list_tasks", "api/routes.py")
    list_service = _find(result.nodes, "list_tasks", "services/tasks.py")
    list_repo = _find(result.nodes, "list", "repository.py")
    assert list_route and list_service and list_repo
    assert (list_route[0]["id"], list_service[0]["id"], "CALLS") in edges
    assert (list_service[0]["id"], list_repo[0]["id"], "CALLS") in edges

    # Calls through stored dependencies resolve too: service.repository.update(...).
    archive = _find(result.nodes, "archive_task", "dispatch.py")
    update = _find(result.nodes, "update", "repository.py")
    assert archive and update
    assert (archive[0]["id"], update[0]["id"], "CALLS") in edges


def test_builtins_external_imports_and_container_methods_are_not_unresolved(tmp_path):
    (tmp_path / "sample.py").write_text(
        "from pathlib import Path\n"
        "from fastapi import HTTPException\n"
        "\n"
        "def handler(items):\n"
        "    path = Path('x').resolve()\n"
        "    count = len(items)\n"
        "    return path, count\n"
        "\n"
        "def dynamic(fn):\n"
        "    return fn()\n"
        "\n"
        "def reject():\n"
        "    raise HTTPException(status_code=404)\n",
        encoding="utf-8",
    )
    scan = scan_project(str(tmp_path))
    raw_files = [
        _parse_one(scanned, Path(scanned.abs_path).read_text(encoding="utf-8"))
        for scanned in scan.files
        if scanned.is_source
    ]
    result = GraphBuilder("synthetic", scan, raw_files).build()

    handler = _find(result.nodes, "handler")[0]
    assert not (handler["properties"].get("unresolved_calls") or [])

    # A genuinely dynamic call must still be disclosed.
    dynamic = _find(result.nodes, "dynamic")[0]
    expressions = {
        item.get("expression") for item in (dynamic["properties"].get("unresolved_calls") or [])
    }
    assert "fn" in expressions


def test_dynamic_dispatch_stays_unresolved(example_graph):
    result = example_graph
    run_action = _find(result.nodes, "run_action", "dispatch.py")
    assert run_action
    unresolved = run_action[0]["properties"].get("unresolved_calls") or []
    expressions = {item.get("expression") for item in unresolved}
    assert "handler" in expressions
    assert not any(
        edge["source_id"] == run_action[0]["id"] and edge["type"] == "CALLS"
        and edge["label"] == "handler"
        for edge in result.edges
    )


def test_databases_routes_and_external_api_are_detected(example_graph):
    result = example_graph
    databases = {node["name"] for node in result.nodes if node["type"] == "Database"}
    assert databases == {"users", "projects", "tasks"}

    routes = {node["name"] for node in result.nodes if node["type"] == "Route"}
    assert "GET /" in routes
    assert "POST /" in routes
    assert "GET /{task_id}" in routes

    apis = [node for node in result.nodes if node["type"] == "API"]
    assert any("api.taskflow.example" in node["name"] for node in apis)

    systems = [node for node in result.nodes if node["type"] == "Module"]
    assert systems
    assert all(node["origin"] == "heuristic:system-grouping" for node in systems)
    aggregated = [edge for edge in result.edges if edge["origin"] == "heuristic:aggregation"]
    assert aggregated


def test_no_false_positive_database_or_builtin_nodes(example_graph):
    result = example_graph
    database_names = {node["name"].lower() for node in result.nodes if node["type"] == "Database"}
    assert "base" not in database_names
    assert "id" not in database_names
    assert "promise" not in database_names

    # Built-in calls (Promise.all, etc.) must not become CALLS edges.
    call_labels = {edge["label"] for edge in result.edges if edge["type"] == "CALLS"}
    assert "all" not in call_labels
    assert "println" not in call_labels
