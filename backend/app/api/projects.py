from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..analysis.pipeline import load_source_preview
from ..db import get_db
from ..jobs import manager
from ..schemas import FileContentOut, ProjectCreate, ProjectOut, TreeNode
from ..security import PathSecurityError
from ..services.projects import (
    build_tree,
    create_project,
    delete_project,
    list_project_files,
    project_out,
    toggle_watcher,
)
from .deps import bad_request, conflict, get_project

router = APIRouter(prefix="/api/projects", tags=["projects"])


class WatchToggle(BaseModel):
    enabled: bool


@router.get("", response_model=list[ProjectOut])
def list_projects(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    from sqlalchemy import select

    from ..models import Project

    projects = list(db.execute(select(Project).order_by(Project.updated_at.desc())).scalars())
    return [project_out(project) for project in projects]


@router.post("", status_code=201)
def create(payload: ProjectCreate, db: Session = Depends(get_db)) -> dict[str, Any]:
    try:
        project = create_project(db, payload.path, payload.name)
    except PathSecurityError as exc:
        raise bad_request(str(exc)) from exc
    except ValueError as exc:
        raise bad_request(str(exc)) from exc
    fresh = project.status in {"created", "error"} and project.analysis_version == 0
    job = None
    if fresh:
        job = manager.request(project.id, full=True, kind="full")
    if payload.watch:
        try:
            toggle_watcher(db, project, True)
        except Exception:
            pass
    db.refresh(project)
    return {"project": project_out(project), "job": job, "analyzed": not fresh}


@router.get("/{project_id}", response_model=ProjectOut)
def get_one(project_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    project = get_project(db, project_id)
    return project_out(project)


@router.delete("/{project_id}", status_code=204)
def delete(project_id: str, db: Session = Depends(get_db)) -> None:
    from ..analysis.watcher import watcher_manager

    project = get_project(db, project_id)
    watcher_manager.stop(project.id)
    manager.cancel(project.id)
    delete_project(db, project)


@router.post("/{project_id}/analyze")
def analyze(project_id: str, full: bool = Query(False), db: Session = Depends(get_db)) -> dict[str, Any]:
    project = get_project(db, project_id)
    result = manager.request(project.id, full=full, kind="full" if full else "incremental")
    if result.get("error"):
        raise bad_request(str(result["error"]))
    latest = manager.latest(project.id)
    return {"accepted": result.get("accepted", False), "reason": result.get("reason"), "job": latest}


@router.get("/{project_id}/job")
def latest_job(project_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    project = get_project(db, project_id)
    latest = manager.latest(project.id)
    if latest is None:
        return {"status": "idle", "project_id": project.id, "running": manager.is_running(project.id)}
    return {**latest, "running": manager.is_running(project.id)}


@router.post("/{project_id}/watch")
def watch(project_id: str, payload: WatchToggle, db: Session = Depends(get_db)) -> dict[str, Any]:
    project = get_project(db, project_id)
    try:
        enabled = toggle_watcher(db, project, payload.enabled)
    except Exception as exc:
        raise conflict(f"Could not update the file watcher: {exc}") from exc
    return {"enabled": enabled, "project_id": project.id}


@router.get("/{project_id}/watch")
def watch_status(project_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    from ..analysis.watcher import watcher_manager

    project = get_project(db, project_id)
    return {"enabled": watcher_manager.status(project.id), "requested": project.watcher_enabled}


@router.get("/{project_id}/tree", response_model=list[TreeNode])
def tree(project_id: str, path: str = Query(""), db: Session = Depends(get_db)) -> list[TreeNode]:
    project = get_project(db, project_id)
    try:
        return build_tree(db, project, path)
    except ValueError as exc:
        raise bad_request(str(exc)) from exc


@router.get("/{project_id}/file", response_model=FileContentOut)
def file_content(
    project_id: str,
    path: str = Query(..., min_length=1),
    start_line: int = Query(1, ge=1),
    end_line: int | None = Query(None, ge=1),
    db: Session = Depends(get_db),
) -> FileContentOut:
    from ..security import is_secret_path, safe_resolve

    project = get_project(db, project_id)
    normalized = path.replace("\\", "/").lstrip("/")
    if is_secret_path(normalized):
        raise bad_request("Secret or credential files are excluded from Code Atlas")
    record = list_project_files(db, project.id).get(normalized)
    if record is None:
        raise bad_request("This file is not part of the analyzed project")
    try:
        safe_resolve(project.root_path, normalized)
        return load_source_preview(project, normalized, start_line, end_line)
    except FileNotFoundError as exc:
        raise bad_request(str(exc)) from exc
    except (PathSecurityError, ValueError) as exc:
        raise bad_request(str(exc)) from exc


@router.get("/{project_id}/files")
def files(project_id: str, db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    project = get_project(db, project_id)
    records = list_project_files(db, project.id)
    return [
        {
            "path": record.path, "language": record.language, "is_source": record.is_source,
            "size": record.size, "symbol_count": record.symbol_count,
            "parse_status": record.parse_status, "error": record.error,
        }
        for record in sorted(records.values(), key=lambda item: item.path)
    ]
