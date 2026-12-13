from __future__ import annotations

from sqlalchemy import select

from app.analysis.views import SYMBOL_TYPES, GraphViews, edge_to_dict, import_cycles, node_to_dict
from app.db import SessionLocal
from app.models import Edge, Node, Project
from app.services.inspector import edge_detail, node_detail


VIEWS = ["overview", "architecture", "files", "callgraph", "dataflow", "dependencies", "execution"]


def _project(db, project_id: str) -> Project:
    project = db.get(Project, project_id)
    assert project is not None
    return project


def test_every_view_builds_with_nodes(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        for view in VIEWS:
            graph = GraphViews(db, project).build(view, focus_id=None, depth=2)
            assert graph["view"] == view
            assert graph["nodes"], f"{view} returned no nodes"
            assert all(node["project_id"] == project.id for node in graph["nodes"])

        impact = GraphViews(db, project).build("impact", focus_id=None, depth=2)
        assert impact["nodes"] == []
        assert impact["meta"]["view_meta"].get("need_focus") is True


def test_execution_view_reaches_database_with_default_depth(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        graph = GraphViews(db, project).build("execution", focus_id=None, depth=2)
        node_types = {node["type"] for node in graph["nodes"]}
        edge_types = {edge["type"] for edge in graph["edges"]}

        assert "Route" in node_types
        assert "Function" in node_types or "Method" in node_types
        assert "Database" in node_types
        assert {"CALLS", "HANDLES", "READS_FROM", "WRITES_TO"} & edge_types
        assert graph["meta"]["view_meta"]["static_path"] is True
        assert any("not a runtime trace" in note for note in graph["notes"])


def test_child_counts_and_optional_expansion(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        views = GraphViews(db, project)
        assert all("child_count" in node for node in views.nodes.values())

        nested_parent = next(
            (node for node in views.nodes.values()
             if node["type"] == "Function" and node["name"] == "make_service"),
            None,
        )
        assert nested_parent is not None
        assert nested_parent["child_count"] >= 1

        children = views.children(nested_parent["id"])
        assert children["parent"]["id"] == nested_parent["id"]
        assert children["child_count"] == len(children["nodes"])
        assert "notifier" in {node["name"] for node in children["nodes"]}
        assert all("child_count" in node for node in children["nodes"])
        contains_edges = [edge for edge in children["edges"] if edge["type"] == "CONTAINS"]
        assert contains_edges
        assert all(edge["source_id"] == nested_parent["id"] for edge in contains_edges)

        task_service = next(
            (node for node in views.nodes.values()
             if node["type"] == "Class" and node["name"] == "TaskService"),
            None,
        )
        assert task_service is not None
        class_children = views.children(task_service["id"])
        method_names = {
            node["name"] for node in class_children["nodes"] if node["type"] == "Method"
        }
        assert {"create_task", "update_task"} <= method_names


def test_contains_is_rendered_independently_of_view_traversal(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        graph = GraphViews(db, project).build("callgraph", focus_id=None, depth=2)
        rendered_ids = {node["id"] for node in graph["nodes"]}
        rendered_parents = {
            (node["parent_id"], node["id"])
            for node in graph["nodes"]
            if node["parent_id"] in rendered_ids
        }
        rendered_contains = {
            (edge["source_id"], edge["target_id"])
            for edge in graph["edges"]
            if edge["type"] == "CONTAINS"
            and edge["source_id"] in rendered_ids
            and edge["target_id"] in rendered_ids
        }

        assert rendered_parents
        assert rendered_contains
        assert rendered_parents & rendered_contains


def test_focus_keeps_child_visible_in_aggregate_views(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        views = GraphViews(db, project)
        tasks_file = next(
            (node for node in views.nodes.values()
             if node["type"] == "File" and node["name"] == "tasks.py"),
            None,
        )
        assert tasks_file is not None
        file_children = {
            node["id"] for node in views.children(tasks_file["id"])["nodes"]
        }
        assert file_children

        for view in ("overview", "architecture"):
            graph = views.build(view, focus_id=tasks_file["id"], depth=2)
            node_ids = {node["id"] for node in graph["nodes"]}
            assert tasks_file["id"] in node_ids, f"{view} dropped the focused file"
            assert file_children <= node_ids, f"{view} dropped the focused file's symbols"
            assert graph["focus_id"] == tasks_file["id"]
            assert any("Focused on" in note for note in graph["notes"])

        nested_parent = next(
            (node for node in views.nodes.values()
             if node["type"] == "Function" and node["name"] == "make_service"),
            None,
        )
        assert nested_parent is not None
        callgraph = views.build("callgraph", focus_id=nested_parent["id"], depth=2)
        callgraph_names = {node["name"] for node in callgraph["nodes"]}
        assert "make_service" in callgraph_names
        assert "notifier" in callgraph_names


def test_callgraph_directory_focus_reveals_contained_symbols(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        views = GraphViews(db, project)
        backend_dir = next(
            (node for node in views.nodes.values()
             if node["type"] == "Directory" and node["name"] == "backend"),
            None,
        )
        assert backend_dir is not None

        graph = views.build("callgraph", focus_id=backend_dir["id"], depth=1)
        names = {node["name"] for node in graph["nodes"]}
        # The folder must reveal the symbols inside its files, not just itself.
        assert "create_task" in names
        assert backend_dir["id"] in {node["id"] for node in graph["nodes"]}
        assert graph["meta"]["view_meta"]["call_depth"] == 1
        assert graph["edges"]


def test_focus_depth_changes_containment_context(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        views = GraphViews(db, project)
        backend_dir = next(
            (node for node in views.nodes.values()
             if node["type"] == "Directory" and node["name"] == "backend"),
            None,
        )
        assert backend_dir is not None
        direct_children = {
            node["id"] for node in views.children(backend_dir["id"])["nodes"]
        }
        # Pick a direct child that itself has children so depth 2 must reveal
        # something depth 1 does not.
        nested_child = next(
            (
                child["id"] for child in views.children(backend_dir["id"])["nodes"]
                if views.children(child["id"])["nodes"]
            ),
            None,
        )
        assert nested_child is not None
        grandchildren = {
            node["id"] for node in views.children(nested_child)["nodes"]
        }
        assert grandchildren

        for view in ("overview", "architecture"):
            shallow = views.build(view, focus_id=backend_dir["id"], depth=1)
            deep = views.build(view, focus_id=backend_dir["id"], depth=2)
            shallow_ids = {node["id"] for node in shallow["nodes"]}
            deep_ids = {node["id"] for node in deep["nodes"]}
            assert backend_dir["id"] in shallow_ids
            assert direct_children <= shallow_ids
            assert grandchildren & deep_ids, f"{view} depth 2 did not reveal nested children"
            assert len(deep_ids) > len(shallow_ids)
            assert deep["meta"]["view_meta"]["focus_depth"] == 2
            assert any("levels of containment" in note for note in deep["notes"])


def test_architecture_default_rolls_up_top_level_folders(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        views = GraphViews(db, project)
        graph = views.build("architecture", focus_id=None, depth=2)
        nodes = graph["nodes"]
        ids = {node["id"] for node in nodes}
        project_node_id = views._project_id()
        assert project_node_id

        assert any(node["type"] == "Project" for node in nodes)
        # System modules duplicated the folder cards; the default projection
        # must use the real folder hierarchy only.
        assert not any(node["type"] == "Module" for node in nodes)
        for node in nodes:
            if node["type"] != "Project":
                assert node["parent_id"] == project_node_id, node["name"]
        names = [node["name"] for node in nodes if node["type"] != "Project"]
        assert len(names) == len(set(names)), names
        # Compact by construction: a handful of folders, not hundreds of nodes.
        assert len(nodes) < 60
        for edge in graph["edges"]:
            assert edge["source_id"] in ids
            assert edge["target_id"] in ids


def test_default_views_start_from_parent_folders(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        views = GraphViews(db, project)
        project_node_id = views._project_id()
        assert project_node_id
        for view in ("callgraph", "dataflow", "dependencies"):
            graph = views.build(view, focus_id=None, depth=2)
            ids = {node["id"] for node in graph["nodes"]}
            assert graph["nodes"], view
            assert len(graph["nodes"]) < 80, view
            for node in graph["nodes"]:
                if node["type"] != "Project":
                    assert node["parent_id"] == project_node_id, (view, node["name"])
            for edge in graph["edges"]:
                assert edge["source_id"] in ids
                assert edge["target_id"] in ids


def test_rollup_edges_aggregate_child_calls_between_parents(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        views = GraphViews(db, project)
        top_dirs = sorted(views._top_level_dirs())

        def symbol_under(directory_id: str) -> str | None:
            return next(
                (
                    node_id for node_id, node in views.nodes.items()
                    if views._canonical_parent(node_id) == directory_id
                    and node["type"] in SYMBOL_TYPES
                    and node_id != directory_id
                ),
                None,
            )

        pairs = [(directory_id, symbol_under(directory_id)) for directory_id in top_dirs]
        pairs = [(directory_id, symbol) for directory_id, symbol in pairs if symbol]
        assert len(pairs) >= 2
        (source_dir, source_symbol), (target_dir, target_symbol) = pairs[0], pairs[1]

        for index in range(2):
            views.edges.append({
                "id": f"test-rollup-call-{index}",
                "project_id": project.id,
                "source_id": source_symbol,
                "target_id": target_symbol,
                "type": "CALLS",
                "direction": "forward",
                "label": None,
                "evidence_ids": [],
                "confidence": 1.0,
                "origin": "static",
                "metadata": {},
            })

        parent_map = views._rollup_parent_map()
        involved, rollups = views._rollup_edges(parent_map, {"CALLS"}, {"CALLS": "CALLS"})
        edge = next(
            item for item in rollups
            if item["source_id"] == source_dir and item["target_id"] == target_dir
        )
        assert involved >= {source_dir, target_dir}
        assert edge["metadata"]["count"] >= 2
        assert edge["label"].endswith("calls")
        members = edge["metadata"]["members"]
        assert edge["metadata"]["member_count"] == len(members)
        member = next(item for item in members if item["source_id"] == source_symbol)
        assert member["target_id"] == target_symbol
        assert member["count"] >= 2
        assert member["edge_id"]
        # Endpoints are symbols, but the arrow must be able to land on the
        # visible file/folder card after that parent is expanded.
        assert member["source_anchor"] != member["source_id"]
        assert views.nodes[member["source_anchor"]]["type"] in {
            "File", "Directory", "Module", "Project", "Library",
        }
        assert member["source_anchors"][0] == member["source_anchor"]
        # The full chain lets a one-level folder expansion re-anchor to the
        # revealed subfolder before the owning file itself is rendered.
        assert source_dir in member["source_anchors"]
        assert member["target_anchors"]
        assert views._canonical_parent(member["source_anchor"]) == source_dir


def test_import_cycles_use_static_import_edges():
    nodes = {name: {"id": name, "type": "File", "name": f"{name}.py"} for name in "abc"}
    edges = [
        {"type": "IMPORTS", "source_id": "a", "target_id": "b"},
        {"type": "IMPORTS", "source_id": "b", "target_id": "c"},
        {"type": "IMPORTS", "source_id": "c", "target_id": "a"},
    ]

    cycles = import_cycles(nodes, edges)

    assert cycles
    assert set(cycles[0]) == {"a", "b", "c"}
    # Non-import relationships must not invent cycles.
    assert import_cycles(nodes, [{**edges[0], "type": "CALLS"}]) == []


def test_graph_views_row_mapping_matches_orm(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        views = GraphViews(db, project)
        node_id, node_dict = next(iter(views.nodes.items()))
        orm_node = db.get(Node, node_id)
        assert orm_node is not None
        assert node_dict == {**node_to_dict(orm_node), "child_count": node_dict["child_count"]}

        edge_dict = views.edges[0]
        orm_edge = db.get(Edge, edge_dict["id"])
        assert orm_edge is not None
        assert edge_dict == edge_to_dict(orm_edge)


def test_files_view_focuses_a_directory(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        views = GraphViews(db, project)
        directory = next(
            (node for node in views.nodes.values() if node["type"] == "Directory"),
            None,
        )
        assert directory is not None

        graph = views.build("files", focus_id=directory["id"], depth=2)

        assert graph["focus_id"] == directory["id"]
        assert graph["nodes"]
        assert any("immediate contents" in note for note in graph["notes"])


def test_node_and_edge_inspector_expose_evidence(example_project_id):
    with SessionLocal() as db:
        project = _project(db, example_project_id)
        service = db.execute(
            select(Node).where(
                Node.project_id == project.id,
                Node.name == "create_task",
                Node.type == "Method",
            )
        ).scalars().first()
        assert service is not None

        detail = node_detail(db, project, service.id)
        assert detail["node"]["id"] == service.id
        assert detail["evidence"]
        assert detail["outgoing"] or detail["incoming"]
        assert detail["source"]
        assert "ai_available" in detail

        call_edge = db.execute(
            select(Edge).where(Edge.project_id == project.id, Edge.type == "CALLS")
        ).scalars().first()
        assert call_edge is not None
        edge_payload = edge_detail(db, project, call_edge.id)
        assert edge_payload["edge"]["id"] == call_edge.id
        assert edge_payload["evidence"]
        assert edge_payload["edge"]["origin"]
        assert edge_payload["explanation"]
        assert "ai_available" in edge_payload
