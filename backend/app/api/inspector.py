from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..db import get_db
from ..schemas import EdgeDetail, NodeDetail
from ..services.inspector import edge_detail, node_detail
from .deps import get_project, not_found

router = APIRouter(prefix="/api/projects", tags=["inspector"])


@router.get("/{project_id}/nodes/{node_id}", response_model=NodeDetail)
def node(project_id: str, node_id: str, db: Session = Depends(get_db)) -> dict:
    project = get_project(db, project_id)
    try:
        return node_detail(db, project, node_id)
    except FileNotFoundError as exc:
        raise not_found(str(exc)) from exc


@router.get("/{project_id}/edges/{edge_id}", response_model=EdgeDetail)
def edge(project_id: str, edge_id: str, db: Session = Depends(get_db)) -> dict:
    project = get_project(db, project_id)
    try:
        return edge_detail(db, project, edge_id)
    except FileNotFoundError as exc:
        raise not_found(str(exc)) from exc
