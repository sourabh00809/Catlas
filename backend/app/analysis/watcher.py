from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import Any

from watchdog.events import FileSystemEventHandler, FileSystemEvent
from watchdog.observers import Observer

from ..db import SessionLocal
from ..events import broker
from ..models import Project
from ..security import is_secret_path
from .scanner import DEFAULT_IGNORED_DIRS


IGNORED_SUFFIXES = {
    ".pyc", ".pyo", ".swp", ".swx", ".tmp", ".temp", ".lock", ".log",
    ".sqlite", ".sqlite3", ".db-wal", ".db-shm", ".db",
}


class _Handler(FileSystemEventHandler):
    def __init__(self, watcher: "ProjectWatcher"):
        self.watcher = watcher

    def on_any_event(self, event: FileSystemEvent) -> None:
        if event.event_type in {"opened", "closed_no_write"}:
            return
        if getattr(event, "is_directory", False):
            if event.event_type in {"created", "deleted", "moved"}:
                self.watcher.schedule_scan()
            return
        paths = [event.src_path]
        dest = getattr(event, "dest_path", None)
        if dest:
            paths.append(dest)
        for path in paths:
            self.watcher.notify(path)


class ProjectWatcher:
    def __init__(self, project_id: str, root: str, loopback_only: bool = True):
        self.project_id = project_id
        self.root = Path(root).resolve()
        self.observer = Observer()
        self.handler = _Handler(self)
        self._timer: threading.Timer | None = None
        self._pending: set[str] = set()
        self._lock = threading.Lock()
        self._global_scan = False
        self.loopback_only = loopback_only

    def start(self) -> None:
        self.observer.schedule(self.handler, str(self.root), recursive=True)
        self.observer.daemon = True
        self.observer.start()
        broker.publish(self.project_id, {
            "type": "watcher_status", "project_id": self.project_id, "enabled": True,
        })

    def stop(self) -> None:
        try:
            self.observer.stop()
            self.observer.join(timeout=3)
        except Exception:
            pass
        with self._lock:
            if self._timer:
                self._timer.cancel()
                self._timer = None
        broker.publish(self.project_id, {
            "type": "watcher_status", "project_id": self.project_id, "enabled": False,
        })

    def _ignored(self, path: str) -> bool:
        try:
            relative = Path(path).resolve().relative_to(self.root)
        except ValueError:
            return True
        parts = relative.parts
        if any(part in DEFAULT_IGNORED_DIRS or part.startswith(".git") for part in parts):
            return True
        if is_secret_path(relative.as_posix()):
            return True
        suffix = Path(path).suffix.lower()
        if suffix in IGNORED_SUFFIXES:
            return True
        name = Path(path).name
        if name.startswith((".~", "#")) or name.endswith("~"):
            return True
        return False

    def notify(self, raw_path: str) -> None:
        if self._ignored(raw_path):
            return
        try:
            relative = Path(raw_path).resolve().relative_to(self.root).as_posix()
        except ValueError:
            return
        with self._lock:
            self._pending.add(relative)
        self._arm()

    def schedule_scan(self) -> None:
        with self._lock:
            self._global_scan = True
        self._arm()

    def _arm(self) -> None:
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
            self._timer = threading.Timer(0.9, self._flush)
            self._timer.daemon = True
            self._timer.start()

    def _flush(self) -> None:
        with self._lock:
            paths = set(self._pending)
            self._pending.clear()
            global_scan = self._global_scan
            self._global_scan = False
            self._timer = None
        if not paths and not global_scan:
            return
        from ..jobs import manager

        broker.publish(self.project_id, {
            "type": "change_detected", "project_id": self.project_id,
            "files": sorted(paths)[:50], "full": global_scan,
        })
        manager.request(
            self.project_id, full=False, force_paths=paths,
            kind="watcher",
        )


class WatcherManager:
    def __init__(self) -> None:
        self._watchers: dict[str, ProjectWatcher] = {}
        self._lock = threading.Lock()

    def start(self, project_id: str, root: str) -> None:
        with self._lock:
            if project_id in self._watchers:
                return
            watcher = ProjectWatcher(project_id, root)
            self._watchers[project_id] = watcher
        try:
            watcher.start()
        except Exception:
            with self._lock:
                self._watchers.pop(project_id, None)
            raise

    def stop(self, project_id: str) -> None:
        with self._lock:
            watcher = self._watchers.pop(project_id, None)
        if watcher:
            watcher.stop()

    def stop_all(self) -> None:
        with self._lock:
            watchers = list(self._watchers.values())
            self._watchers.clear()
        for watcher in watchers:
            watcher.stop()

    def status(self, project_id: str) -> bool:
        with self._lock:
            return project_id in self._watchers

    def resume_enabled(self) -> None:
        with SessionLocal() as db:
            from sqlalchemy import select

            projects = list(db.execute(select(Project).where(Project.watcher_enabled.is_(True))).scalars())
            for project in projects:
                if Path(project.root_path).is_dir():
                    try:
                        self.start(project.id, project.root_path)
                    except Exception:
                        continue


watcher_manager = WatcherManager()
