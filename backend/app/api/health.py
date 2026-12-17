from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import __version__
from ..config import ANALYSIS_VERSION, SCHEMA_VERSION
from ..db import get_db
from ..models import Edge, Node, Project
from ..jobs import manager

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/health")
def health(db: Session = Depends(get_db)) -> dict:
    counts = {}
    try:
        counts = {
            "projects": db.scalar(select(func.count()).select_from(Project)) or 0,
            "nodes": db.scalar(select(func.count()).select_from(Node)) or 0,
            "edges": db.scalar(select(func.count()).select_from(Edge)) or 0,
        }
        db.execute(select(1))
        database = "ok"
    except Exception as exc:  # pragma: no cover - defensive
        database = f"error: {type(exc).__name__}"
    return {
        "status": "ok" if database == "ok" else "degraded",
        "version": __version__,
        "schema_version": SCHEMA_VERSION,
        "analysis_version": ANALYSIS_VERSION,
        "database": database,
        "counts": counts,
        "active_analyses": manager.active_count,
        "local_only": True,
    }
