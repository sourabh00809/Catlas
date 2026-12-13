from __future__ import annotations

import os
from pathlib import Path

from fastapi import APIRouter, Query

from ..schemas import FsEntry, FsListing
from ..security import fs_roots
from .deps import bad_request

router = APIRouter(prefix="/api", tags=["filesystem"])

PROJECT_HINTS = ("package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", ".git", "composer.json")
SKIP_DIRS = {
    "$Recycle.Bin",
    "$WINDOWS.~BT",
    "System Volume Information",
    "WpSystem",
    "WindowsApps",
    "Recovery",
    "node_modules",
    "__pycache__",
    ".git",
    ".venv",
    "venv",
}


def _is_project_hint(folder: Path) -> bool:
    for marker in PROJECT_HINTS:
        try:
            if (folder / marker).exists():
                return True
        except OSError:
            return False
    return False


@router.get("/fs", response_model=FsListing)
def browse(path: str = Query(""), show_hidden: bool = Query(False)) -> FsListing:
    raw = path.strip().strip('"')
    if not raw:
        target = Path.home()
    else:
        target = Path(os.path.expanduser(os.path.expandvars(raw)))
    try:
        target = target.resolve()
    except OSError as exc:
        raise bad_request(f"Could not resolve that folder: {exc}") from exc
    if not target.exists():
        raise bad_request("That folder does not exist")
    if not target.is_dir():
        raise bad_request("That path is a file, not a folder")
    entries: list[FsEntry] = []
    try:
        with os.scandir(target) as iterator:
            for entry in iterator:
                try:
                    is_dir = entry.is_dir(follow_symlinks=False)
                except OSError:
                    continue
                if not is_dir:
                    continue
                if entry.name in SKIP_DIRS:
                    continue
                if not show_hidden and entry.name.startswith("."):
                    continue
                child = Path(entry.path)
                hint = _is_project_hint(child)
                entries.append(FsEntry(name=entry.name, path=str(child), type="directory", is_project_hint=hint))
    except PermissionError as exc:
        raise bad_request("Permission denied for that folder") from exc
    except OSError as exc:
        raise bad_request(f"Could not read that folder: {exc}") from exc
    entries.sort(key=lambda item: (not item.is_project_hint, item.name.lower()))
    parent = str(target.parent) if target.parent != target else None
    return FsListing(path=str(target), parent=parent, entries=entries, roots=fs_roots())


@router.get("/fs/project-hints")
def project_hints(path: str = Query("")) -> dict:
    raw = path.strip().strip('"')
    target = Path(os.path.expanduser(os.path.expandvars(raw))) if raw else Path.home()
    if not target.is_dir():
        return {"path": str(target), "is_project": False, "markers": []}
    markers: list[str] = []
    for marker in PROJECT_HINTS:
        try:
            if (target / marker).exists():
                markers.append(marker)
        except OSError:
            continue
    return {"path": str(target.resolve()), "is_project": bool(markers), "markers": markers}
