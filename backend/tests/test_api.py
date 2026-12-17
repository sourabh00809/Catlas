from __future__ import annotations

import time
from pathlib import Path

from sqlalchemy import select

from app.db import SessionLocal
from app.models import Edge, Node


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["local_only"] is True
    assert payload["database"] == "ok"


def test_projects_graph_search_and_guidance(client, example_project_id):
    projects = client.get("/api/projects")
    assert projects.status_code == 200
    assert any(item["id"] == example_project_id for item in projects.json())

    architecture = client.get(f"/api/projects/{example_project_id}/graph", params={"view": "architecture"})
    assert architecture.status_code == 200
    payload = architecture.json()
    assert payload["nodes"]
    assert payload["project_id"] == example_project_id

    # Removed views are rejected, not silently served.
    for removed_view in ("overview", "impact"):
        removed = client.get(f"/api/projects/{example_project_id}/graph", params={"view": removed_view})
        assert removed.status_code == 400

    execution = client.get(
        f"/api/projects/{example_project_id}/graph", params={"view": "execution", "depth": 2}
    )
    assert execution.status_code == 200
    assert any(node["type"] == "Database" for node in execution.json()["nodes"])

    invalid = client.get(f"/api/projects/{example_project_id}/graph", params={"view": "nope"})
    assert invalid.status_code == 400

    search = client.get(f"/api/projects/{example_project_id}/search", params={"q": "create_task"})
    assert search.status_code == 200
    results = search.json()
    assert results
    node_id = results[0]["id"]

    detail = client.get(f"/api/projects/{example_project_id}/nodes/{node_id}")
    assert detail.status_code == 200
    detail_payload = detail.json()
    assert detail_payload["node"]["id"] == node_id
    assert detail_payload["evidence"] or detail_payload["source"]

    suggestions = client.get(f"/api/projects/{example_project_id}/suggestions")
    assert suggestions.status_code == 404

    workflows = client.get(f"/api/projects/{example_project_id}/workflows")
    assert workflows.status_code == 200
    assert any(item["id"].startswith("wf_route_") for item in workflows.json())


def test_node_and_edge_endpoints(client, example_project_id):
    with SessionLocal() as db:
        node = db.execute(
            select(Node).where(Node.project_id == example_project_id, Node.type == "Function")
        ).scalars().first()
        edge = db.execute(
            select(Edge).where(Edge.project_id == example_project_id, Edge.type == "CALLS")
        ).scalars().first()
    assert node is not None and edge is not None

    node_response = client.get(f"/api/projects/{example_project_id}/nodes/{node.id}")
    assert node_response.status_code == 200
    edge_response = client.get(f"/api/projects/{example_project_id}/edges/{edge.id}")
    assert edge_response.status_code == 200
    assert edge_response.json()["edge"]["id"] == edge.id

    missing = client.get(f"/api/projects/{example_project_id}/nodes/n_missing")
    assert missing.status_code == 404


def test_graph_children_endpoint_expands_one_level(client, example_project_id):
    with SessionLocal() as db:
        directory = db.execute(
            select(Node).where(
                Node.project_id == example_project_id,
                Node.type == "Directory",
            )
        ).scalars().first()
    assert directory is not None

    response = client.get(
        f"/api/projects/{example_project_id}/graph/children",
        params={"parent_id": directory.id},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["parent_id"] == directory.id
    assert payload["child_count"] == len(payload["nodes"])
    assert payload["nodes"]
    assert all(node["child_count"] >= 0 for node in payload["nodes"])
    assert payload["edges"]

    missing = client.get(
        f"/api/projects/{example_project_id}/graph/children",
        params={"parent_id": "n_missing"},
    )
    assert missing.status_code == 400


def test_file_content_is_sandboxed_and_secret_safe(client, example_project_id):
    ok = client.get(
        f"/api/projects/{example_project_id}/file",
        params={"path": "backend/app/api/routes.py"},
    )
    assert ok.status_code == 200
    assert "create_task" in ok.json()["content"]

    traversal = client.get(
        f"/api/projects/{example_project_id}/file",
        params={"path": "../../../../Windows/win.ini"},
    )
    assert traversal.status_code == 400

    secret = client.get(
        f"/api/projects/{example_project_id}/file",
        params={"path": ".env"},
    )
    assert secret.status_code == 400
    assert "secret" in secret.json()["detail"].lower()


def test_file_preview_redacts_embedded_secrets(client, tmp_path):
    from app.analysis.pipeline import run_analysis
    from app.services.projects import create_project

    project_dir = tmp_path / "secret-project"
    project_dir.mkdir()
    fake_key = "sk-" + "Ab3-" * 8
    (project_dir / "config.py").write_text(
        f'API_KEY = "{fake_key}"\nLABEL = "totally-normal"\nprint(LABEL)\n'
    )
    with SessionLocal() as db:
        project = create_project(db, str(project_dir))
        project_id = project.id
    run_analysis(project_id, full=True)

    response = client.get(
        f"/api/projects/{project_id}/file", params={"path": "config.py"}
    )
    assert response.status_code == 200
    body = response.json()
    assert fake_key not in body["content"]
    assert "redacted" in body["content"]
    assert body["redactions"] >= 1
    assert "totally-normal" in body["content"]


def test_search_matches_substring_initials_and_rejects_nonsense(client, tmp_path):
    from app.analysis.pipeline import run_analysis
    from app.services.projects import create_project

    project_dir = tmp_path / "search-project"
    project_dir.mkdir()
    (project_dir / "app.py").write_text(
        "def get_user_profile(user_id):\n    return user_id\n"
    )
    with SessionLocal() as db:
        project = create_project(db, str(project_dir))
        project_id = project.id
    run_analysis(project_id, full=True)

    def names(query):
        response = client.get(f"/api/projects/{project_id}/search", params={"q": query})
        assert response.status_code == 200
        return [item["name"] for item in response.json()]

    assert "get_user_profile" in names("profile")
    assert "get_user_profile" in names("gup")
    assert names("zzzz") == []


def test_spa_fallback_never_serves_files_outside_dist(client):
    import pytest

    from app.config import FRONTEND_DIST_DIR

    if not FRONTEND_DIST_DIR.is_dir():
        pytest.skip("frontend dist not built")
    version_text = (FRONTEND_DIST_DIR.parent.parent / "VERSION").read_text().strip()
    response = client.get("/%2e%2e%2f%2e%2e%2fVERSION")
    assert response.status_code == 200
    assert response.text.strip() != version_text
    assert "<html" in response.text.lower()


def test_filesystem_browser_lists_example_project(client, example_root):
    response = client.get("/api/fs", params={"path": example_root})
    assert response.status_code == 200
    payload = response.json()
    names = {entry["name"] for entry in payload["entries"]}
    assert {"backend", "frontend"} <= names
    assert payload["roots"]

    missing = client.get("/api/fs", params={"path": str(Path(example_root) / "does-not-exist")})
    assert missing.status_code == 400


def test_create_project_runs_analysis_and_can_be_deleted(client, tmp_path):
    project_dir = tmp_path / "tiny-project"
    (project_dir / "app").mkdir(parents=True)
    (project_dir / "app" / "main.py").write_text(
        "def greet(name):\n    return f'hello {name}'\n\n\ndef run():\n    return greet('world')\n",
        encoding="utf-8",
    )
    (project_dir / "README.md").write_text("# Tiny project\n", encoding="utf-8")

    created = client.post("/api/projects", json={"path": str(project_dir), "name": "Tiny"})
    assert created.status_code == 201
    payload = created.json()
    project_id = payload["project"]["id"]
    assert payload["job"]

    deadline = time.monotonic() + 60
    status = None
    while time.monotonic() < deadline:
        job = client.get(f"/api/projects/{project_id}/job").json()
        status = job.get("status")
        if status in {"completed", "failed"}:
            break
        time.sleep(0.2)
    assert status == "completed"

    graph = client.get(f"/api/projects/{project_id}/graph", params={"view": "callgraph"})
    assert graph.status_code == 200
    graph_payload = graph.json()
    names = {node["name"] for node in graph_payload["nodes"]}
    # The default call graph is a parent-folder roll-up, not every symbol.
    assert "app" in names
    assert "greet" not in names
    assert {"Directory", "Project"} & {node["type"] for node in graph_payload["nodes"]}

    results = client.get(f"/api/projects/{project_id}/search", params={"q": "greet"}).json()
    greet_node = next(item for item in results if item["name"] == "greet")
    focused = client.get(
        f"/api/projects/{project_id}/graph",
        params={"view": "callgraph", "focus": greet_node["id"]},
    )
    assert focused.status_code == 200
    focused_names = {node["name"] for node in focused.json()["nodes"]}
    assert "greet" in focused_names

    deleted = client.delete(f"/api/projects/{project_id}")
    assert deleted.status_code == 204
    assert client.get(f"/api/projects/{project_id}").status_code == 404


def test_invalid_project_path_is_rejected(client, tmp_path):
    missing = client.post("/api/projects", json={"path": str(tmp_path / "does-not-exist")})
    assert missing.status_code == 400


def test_unknown_project_returns_404(client):
    assert client.get("/api/projects/proj_missing").status_code == 404
    assert client.get("/api/projects/proj_missing/graph").status_code == 404
