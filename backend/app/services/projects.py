from __future__ import annotations

import ast
from pathlib import Path, PurePosixPath
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..analysis.pipeline import load_source_preview
from ..analysis.scanner import detect_language
from ..models import (
    AnalysisCache,
    AnalysisJob,
    Edge,
    Evidence,
    Explanation,
    FileRecord,
    Node,
    Project,
)
from ..schemas import TreeNode
from ..security import is_secret_path, safe_resolve, validate_project_root


def create_project(db: Session, raw_path: str, name: str | None = None) -> Project:
    root = validate_project_root(raw_path)
    existing = db.execute(select(Project).where(Project.root_path == str(root))).scalar_one_or_none()
    if existing is not None:
        if name:
            existing.name = name
            db.commit()
        return existing
    project = Project(
        name=(name or root.name or str(root))[:255],
        root_path=str(root),
        status="created", stats={}, capabilities={}, settings={},
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    return project


def project_out(project: Project) -> dict[str, Any]:
    return {
        "id": project.id, "name": project.name, "root_path": project.root_path,
        "status": project.status, "created_at": project.created_at,
        "updated_at": project.updated_at, "last_analyzed_at": project.last_analyzed_at,
        "error": project.error, "stats": project.stats or {},
        "capabilities": project.capabilities or {}, "watcher_enabled": project.watcher_enabled,
        "analysis_version": project.analysis_version,
    }


def delete_project(db: Session, project: Project) -> None:
    db.execute(delete(AnalysisJob).where(AnalysisJob.project_id == project.id))
    db.execute(delete(AnalysisCache).where(AnalysisCache.project_id == project.id))
    db.execute(delete(FileRecord).where(FileRecord.project_id == project.id))
    db.execute(delete(Evidence).where(Evidence.project_id == project.id))
    db.execute(delete(Edge).where(Edge.project_id == project.id))
    db.execute(delete(Node).where(Node.project_id == project.id))
    db.execute(delete(Explanation).where(Explanation.project_id == project.id))
    db.delete(project)
    db.commit()


def list_project_files(db: Session, project_id: str) -> dict[str, FileRecord]:
    return {
        record.path: record
        for record in db.execute(select(FileRecord).where(FileRecord.project_id == project_id)).scalars()
    }


def file_node_map(db: Session, project_id: str) -> dict[str, str]:
    return {
        node.file_path: node.id
        for node in db.execute(select(Node).where(Node.project_id == project_id, Node.type == "File")).scalars()
        if node.file_path
    }


def build_tree(db: Session, project: Project, path: str = "") -> list[TreeNode]:
    records = list_project_files(db, project.id)
    nodes = file_node_map(db, project.id)
    normalized = path.strip("/").replace("\\", "/")
    if normalized in {".", ".."} or ".." in PurePosixPath(normalized).parts:
        raise ValueError("Invalid folder path")
    prefix = f"{normalized}/" if normalized else ""
    directories: dict[str, dict[str, Any]] = {}
    files: dict[str, FileRecord] = {}
    for rel_path, record in records.items():
        if not rel_path.startswith(prefix):
            continue
        remainder = rel_path[len(prefix):]
        if not remainder:
            continue
        parts = remainder.split("/")
        if len(parts) == 1:
            files[rel_path] = record
        else:
            child = parts[0]
            child_path = f"{prefix}{child}"
            info = directories.setdefault(child_path, {"count": 0, "source": 0})
            info["count"] += 1
            if record.is_source:
                info["source"] += 1
    children: list[TreeNode] = []
    for directory_path, info in directories.items():
        has_children = any(
            rel.startswith(directory_path + "/") and rel != directory_path
            for rel in records
        )
        children.append(TreeNode(
            name=PurePosixPath(directory_path).name, path=directory_path, type="directory",
            children=[], is_source=info["source"] > 0, analyzed=info["source"] > 0,
            symbol_count=0, node_id=None, parse_status=None, size=None,
            has_children=has_children,
        ))
    for rel_path, record in files.items():
        children.append(TreeNode(
            name=PurePosixPath(rel_path).name, path=rel_path, type="file",
            children=[], language=record.language, is_source=record.is_source,
            analyzed=record.parse_status == "parsed", size=record.size,
            symbol_count=record.symbol_count, node_id=nodes.get(rel_path),
            parse_status=record.parse_status, has_children=False,
        ))
    children.sort(key=lambda item: (item.type != "directory", item.name.lower()))
    return children


def read_project_file(db: Session, project: Project, rel_path: str, start_line: int = 1,
                      end_line: int | None = None) -> Any:
    normalized = rel_path.replace("\\", "/").lstrip("/")
    record = db.execute(
        select(FileRecord).where(FileRecord.project_id == project.id, FileRecord.path == normalized)
    ).scalar_one_or_none()
    if record is None:
        raise FileNotFoundError("This file is not part of the analyzed project")
    if is_secret_path(normalized):
        raise PermissionError("Secret or credential files are excluded from Code Atlas")
    safe_path = safe_resolve(project.root_path, normalized)
    if not safe_path.is_file():
        raise FileNotFoundError("The file no longer exists on disk")
    return load_source_preview(project, normalized, start_line, end_line)


def toggle_watcher(db: Session, project: Project, enabled: bool) -> bool:
    project.watcher_enabled = enabled
    db.commit()
    from ..analysis.watcher import watcher_manager

    if enabled:
        watcher_manager.start(project.id, project.root_path)
    else:
        watcher_manager.stop(project.id)
    return enabled


def list_node_files(db: Session, project: Project) -> list[dict[str, Any]]:
    nodes = db.execute(
        select(Node).where(Node.project_id == project.id, Node.type == "File")
    ).scalars()
    return [
        {"id": node.id, "path": node.file_path, "name": node.name, "language": node.language}
        for node in nodes if node.file_path
    ]
