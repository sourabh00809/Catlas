from __future__ import annotations

import ast
from pathlib import Path, PurePosixPath
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..analysis.scanner import detect_language
from ..models import (
    AnalysisCache,
    AnalysisJob,
    Edge,
    Evidence,
    FileRecord,
    Node,
    Project,
)
from ..schemas import TreeNode
from ..security import validate_project_root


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
        # A directory only enters the map when a file beneath it was counted
        # above, so it always has children in this listing.
        has_children = True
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


def toggle_watcher(db: Session, project: Project, enabled: bool) -> bool:
    from ..analysis.watcher import watcher_manager

    # Start/stop the watcher before saving the flag: if starting fails, the
    # stored flag must not claim watch mode is on.
    if enabled:
        watcher_manager.start(project.id, project.root_path)
    else:
        watcher_manager.stop(project.id)
    project.watcher_enabled = enabled
    db.commit()
    return enabled
