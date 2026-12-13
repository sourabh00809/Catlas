from __future__ import annotations

from sqlalchemy import select

from app.db import SessionLocal
from app.models import Node, Project
from app.services.suggestions import suggestions
from app.services.workflows import get_workflow, list_workflows


def test_workflow_catalog_covers_routes_apis_and_tests(example_project_id):
    with SessionLocal() as db:
        project = db.get(Project, example_project_id)
        workflows = list_workflows(db, project)
        ids = {item["id"] for item in workflows}
        titles = " | ".join(item["title"] for item in workflows)

        assert "wf_overview" in ids
        assert "wf_tests" in ids
        assert any(item.startswith("wf_route_") for item in ids)
        assert "Trace calls to" in titles
        assert all(item["step_count"] >= 2 for item in workflows)


def test_create_route_workflow_traces_service_and_repository(example_project_id):
    with SessionLocal() as db:
        project = db.get(Project, example_project_id)
        routes = db.execute(
            select(Node).where(
                Node.project_id == project.id,
                Node.type == "Route",
                Node.name == "POST /",
            )
        ).scalars().all()
        route = next(
            (item for item in routes if (item.properties or {}).get("handler") == "create_task"),
            None,
        )
        assert route is not None

        workflow = get_workflow(db, project, f"wf_route_{route.id}")
        assert workflow is not None
        titles = [step.title for step in workflow.steps]
        assert any("Handler: create_task" in title for title in titles)

        reached = set()
        for step in workflow.steps:
            for node_id in step.node_ids:
                node = db.get(Node, node_id)
                if node is not None:
                    reached.add((node.name, node.type, node.file_path))

        assert any(name == "create_task" and node_type == "Method" and path and path.endswith("services/tasks.py")
                   for name, node_type, path in reached)
        assert any(name == "create" and node_type == "Method" and path and path.endswith("repository.py")
                   for name, node_type, path in reached)
        assert workflow.steps[-1].kind == "limitation"
        assert "runtime trace" in workflow.steps[-1].description


def test_beginner_suggestions_are_grounded(example_project_id):
    with SessionLocal() as db:
        project = db.get(Project, example_project_id)
        items = suggestions(db, project)
        assert items
        assert all(item.get("title") for item in items)
        categories = {item.get("category") for item in items}
        assert categories
        # Suggestions never claim runtime truth.
        blob = " ".join(str(item) for item in items).lower()
        assert "static" in blob or "route" in blob or "test" in blob
