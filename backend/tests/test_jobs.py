from __future__ import annotations

import time

import pytest


def test_request_start_failure_does_not_wedge_project():
    from app.jobs import AnalysisManager

    manager = AnalysisManager()

    def boom(*args, **kwargs):
        raise RuntimeError("database is locked")

    manager._start_thread = boom  # type: ignore[method-assign]
    with pytest.raises(RuntimeError, match="database is locked"):
        manager.request("proj_wedged")
    assert manager.is_running("proj_wedged") is False
    assert manager.active_count == 0


def test_cancel_stops_running_job_before_persist(tmp_path, monkeypatch):
    from app.db import SessionLocal
    from app.jobs import manager
    from app.services.projects import create_project

    project_dir = tmp_path / "cancel-me"
    project_dir.mkdir()
    (project_dir / "app.py").write_text("def main():\n    return 1\n")

    with SessionLocal() as db:
        project = create_project(db, str(project_dir))
        project_id = project.id

    def fake_run(project_id, full=False, force_paths=None, progress=None):
        manager.cancel(project_id)
        progress("parsing", 0.2, "should stop here")
        raise AssertionError("cancelled progress should have raised")

    monkeypatch.setattr("app.jobs.run_analysis", fake_run)
    manager.request(project_id, full=True)

    deadline = time.monotonic() + 10
    latest = None
    while time.monotonic() < deadline:
        latest = manager.latest(project_id)
        if latest and latest["status"] in {"cancelled", "failed", "completed"}:
            break
        time.sleep(0.05)
    assert latest is not None
    assert latest["status"] == "cancelled"
    assert manager.is_running(project_id) is False
