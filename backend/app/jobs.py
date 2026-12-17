from __future__ import annotations

import gc
import threading
import time
from datetime import datetime, timezone
from typing import Any

from .db import SessionLocal
from .events import broker
from .models import AnalysisJob, Project
from .analysis.pipeline import run_analysis

TERMINAL = {"completed", "failed", "cancelled"}


class _AnalysisCancelled(Exception):
    """Raised by the progress callback when a project is deleted mid-analysis."""


class AnalysisManager:
    def __init__(self) -> None:
        self._running: set[str] = set()
        self._pending: dict[str, set[str]] = {}
        self._pending_full: set[str] = set()
        self._cancelled: set[str] = set()
        self._lock = threading.Lock()

    def _is_cancelled(self, project_id: str) -> bool:
        with self._lock:
            return project_id in self._cancelled

    def cancel(self, project_id: str) -> None:
        with self._lock:
            self._cancelled.add(project_id)
            self._pending.pop(project_id, None)
            self._pending_full.discard(project_id)

    def request(self, project_id: str, full: bool = False, force_paths: set[str] | None = None,
                kind: str = "full") -> dict[str, Any]:
        with self._lock:
            if project_id in self._running:
                if full:
                    self._pending_full.add(project_id)
                if force_paths:
                    self._pending.setdefault(project_id, set()).update(force_paths)
                latest = self.latest(project_id)
                return {"accepted": False, "reason": "already_running", "job": latest}
            self._running.add(project_id)
            self._cancelled.discard(project_id)
        try:
            job_payload = self._start_thread(project_id, full, force_paths or set(), kind)
        except Exception:
            with self._lock:
                self._running.discard(project_id)
            raise
        return {"accepted": True, **job_payload}

    def _start_thread(self, project_id: str, full: bool, force_paths: set[str], kind: str) -> dict[str, Any]:
        with SessionLocal() as db:
            project = db.get(Project, project_id)
            if project is None:
                with self._lock:
                    self._running.discard(project_id)
                return {"error": "Project not found"}
            job = AnalysisJob(
                project_id=project_id, kind=kind, status="running", progress=0.02,
                stage="queued", message="Starting analysis…", started_at=datetime.now(timezone.utc),
            )
            db.add(job)
            project.status = "scanning"
            project.error = None
            db.commit()
            job_id = job.id
        thread = threading.Thread(
            target=self._run, args=(project_id, job_id, full, force_paths), daemon=True,
            name=f"analysis-{project_id[-6:]}",
        )
        thread.start()
        return {"job_id": job_id, "status": "running"}

    def _update_job(self, job_id: str, **fields) -> None:
        with SessionLocal() as db:
            job = db.get(AnalysisJob, job_id)
            if job is None:
                return
            for key, value in fields.items():
                setattr(job, key, value)
            db.commit()

    def _run(self, project_id: str, job_id: str, full: bool, force_paths: set[str]) -> None:
        last_emit = 0.0
        last_stage = ""

        def progress(stage: str, fraction: float, message: str) -> None:
            nonlocal last_emit, last_stage
            if self._is_cancelled(project_id):
                raise _AnalysisCancelled()
            now = time.monotonic()
            if now - last_emit < 0.35 and stage == last_stage and fraction < 0.99:
                return
            last_emit = now
            last_stage = stage
            self._update_job(job_id, stage=stage, progress=round(fraction, 3), message=message, status="running")
            broker.publish(project_id, {
                "type": "job_progress", "project_id": project_id, "job_id": job_id,
                "stage": stage, "progress": round(fraction, 3), "message": message,
            })

        try:
            result = run_analysis(project_id, full=full, force_paths=force_paths, progress=progress)
            with SessionLocal() as db:
                job = db.get(AnalysisJob, job_id)
                project = db.get(Project, project_id)
                if job:
                    job.status = "completed"
                    job.progress = 1.0
                    job.stage = "done"
                    job.message = "Analysis complete"
                    job.stats = {
                        "nodes": result["stats"].get("node_count"),
                        "edges": result["stats"].get("edge_count"),
                        "changed_files": result.get("changed_files", 0),
                    }
                    job.finished_at = datetime.now(timezone.utc)
                if project:
                    stats = dict(project.stats or {})
                    stats["last_changed_files"] = result.get("parsed_files", [])[:200]
                    stats["last_semantic"] = result.get("semantic")
                    project.stats = stats
                db.commit()
            broker.publish(project_id, {
                "type": "analysis_complete", "project_id": project_id, "job_id": job_id,
                "stats": result["stats"], "warnings": result.get("warnings", []),
                "changed_files": result.get("parsed_files", [])[:200],
                "elapsed_seconds": result.get("elapsed_seconds"),
            })
            broker.publish(project_id, {
                "type": "graph_updated", "project_id": project_id,
                "changed_files": result.get("parsed_files", [])[:200],
                "node_count": result["stats"].get("node_count"),
                "edge_count": result["stats"].get("edge_count"),
            })
        except _AnalysisCancelled:
            self._update_job(job_id, status="cancelled", stage="cancelled",
                             message="Analysis cancelled",
                             finished_at=datetime.now(timezone.utc))
            broker.publish(project_id, {
                "type": "analysis_cancelled", "project_id": project_id, "job_id": job_id,
            })
        except Exception as exc:
            message = f"{type(exc).__name__}: {exc}"
            self._update_job(job_id, status="failed", stage="failed", message=message,
                             error=message, finished_at=datetime.now(timezone.utc))
            with SessionLocal() as db:
                project = db.get(Project, project_id)
                if project:
                    project.status = "error"
                    project.error = message[:2000]
                    db.commit()
            broker.publish(project_id, {
                "type": "analysis_failed", "project_id": project_id, "job_id": job_id,
                "error": message,
            })
        finally:
            with self._lock:
                cancelled = project_id in self._cancelled
                self._cancelled.discard(project_id)
                self._running.discard(project_id)
                pending = set() if cancelled else self._pending.pop(project_id, set())
                pending_full = False if cancelled else project_id in self._pending_full
                self._pending_full.discard(project_id)
            if pending or pending_full:
                # Coalesced follow-up from the watcher.
                time.sleep(0.1)
                self.request(project_id, full=pending_full, force_paths=pending, kind="incremental")
            else:
                # Analysis builds a large transient object graph (parsed files,
                # raw ASTs, edge lists). Sweep the young generations so the
                # desktop app returns toward its idle footprint between runs,
                # but skip the full stop-the-world collect: its pause grows
                # with the heap, and older cycles are reclaimed automatically.
                gc.collect(1)

    def latest(self, project_id: str) -> dict[str, Any] | None:
        from sqlalchemy import select

        with SessionLocal() as db:
            job = db.execute(
                select(AnalysisJob).where(AnalysisJob.project_id == project_id)
                .order_by(AnalysisJob.created_at.desc()).limit(1)
            ).scalar_one_or_none()
            if job is None:
                return None
            return {
                "id": job.id, "project_id": job.project_id, "kind": job.kind,
                "status": job.status, "progress": job.progress, "stage": job.stage,
                "message": job.message, "error": job.error, "stats": job.stats,
                "created_at": job.created_at, "started_at": job.started_at,
                "finished_at": job.finished_at,
            }

    def is_running(self, project_id: str) -> bool:
        with self._lock:
            return project_id in self._running

    @property
    def active_count(self) -> int:
        with self._lock:
            return len(self._running)



manager = AnalysisManager()
