from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..db import get_db
from ..schemas import SearchResult
from ..services.search import search_nodes
from .deps import get_project

router = APIRouter(prefix="/api/projects", tags=["search"])


@router.get("/{project_id}/search", response_model=list[SearchResult])
def search(
    project_id: str,
    q: str = Query("", max_length=200),
    limit: int = Query(40, ge=1, le=100),
    type: str | None = Query(None, alias="type"),
    db: Session = Depends(get_db),
) -> list[dict]:
    project = get_project(db, project_id)
    return search_nodes(db, project, q, limit=limit, node_type=type)
