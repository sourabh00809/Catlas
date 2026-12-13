from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..models import Project


def get_project(db: Session, project_id: str) -> Project:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def not_found(message: str = "Not found") -> HTTPException:
    return HTTPException(status_code=404, detail=message)


def bad_request(message: str) -> HTTPException:
    return HTTPException(status_code=400, detail=message)


def forbidden(message: str) -> HTTPException:
    return HTTPException(status_code=403, detail=message)


def conflict(message: str) -> HTTPException:
    return HTTPException(status_code=409, detail=message)
