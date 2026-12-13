from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..analysis.views import GraphViews
from ..db import get_db
from ..schemas import GraphChildrenResponse, GraphResponse
from .deps import bad_request, get_project

router = APIRouter(prefix="/api/projects", tags=["graph"])

VALID_VIEWS = {"overview", "architecture", "files", "callgraph", "dataflow", "dependencies", "execution", "impact"}


@router.get("/{project_id}/graph", response_model=GraphResponse)
def graph(
    project_id: str,
    view: str = Query("overview"),
    focus: str | None = Query(None),
    depth: int = Query(2, ge=1, le=8),
    node_limit: int = Query(600, ge=20, le=2500),
    edge_limit: int = Query(1400, ge=20, le=5000),
    db: Session = Depends(get_db),
) -> dict:
    project = get_project(db, project_id)
    if view not in VALID_VIEWS:
        raise bad_request(f"Unknown view '{view}'")
    if project.status not in {"ready", "scanning"} and project.analysis_version == 0:
        return {
            "project_id": project.id, "view": view, "nodes": [], "edges": [],
            "focus_id": focus, "breadcrumbs": [], "capabilities": project.capabilities or {},
            "meta": {"status": project.status, "empty": True},
            "notes": ["This project has not been analyzed yet. Start an analysis to build the graph."],
        }
    views = GraphViews(db, project, node_limit=node_limit, edge_limit=edge_limit)
    return views.build(view, focus_id=focus, depth=depth)


@router.get("/{project_id}/graph/children", response_model=GraphChildrenResponse)
def graph_children(
    project_id: str,
    parent_id: str = Query(..., min_length=1),
    limit: int = Query(400, ge=1, le=1000),
    db: Session = Depends(get_db),
) -> dict:
    project = get_project(db, project_id)
    views = GraphViews(db, project)
    if parent_id not in views.nodes:
        raise bad_request("Unknown parent node")
    return views.children(parent_id, limit=limit)
