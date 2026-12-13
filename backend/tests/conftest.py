from __future__ import annotations

import os
import shutil
import tempfile
from pathlib import Path

# The application reads configuration at import time, so isolate the database
# before any `app.*` module is imported by a test module.
_TEST_ROOT = Path(tempfile.mkdtemp(prefix="code-atlas-tests-"))
os.environ["CODE_ATLAS_DATA_DIR"] = str(_TEST_ROOT / "data")
os.environ["CODE_ATLAS_DB"] = str(_TEST_ROOT / "data" / "test.sqlite3")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLE_ROOT = REPO_ROOT / "examples" / "taskflow"

# Projects created by session-scoped fixtures must survive the per-test cleanup.
_SHARED_PROJECT_IDS: set[str] = set()


@pytest.fixture(scope="session", autouse=True)
def _app():
    from app.db import init_db
    from app.main import app

    init_db()
    yield app

    from app.db import engine

    engine.dispose()
    shutil.rmtree(_TEST_ROOT, ignore_errors=True)


@pytest.fixture()
def client(_app):
    with TestClient(_app) as test_client:
        yield test_client


@pytest.fixture(scope="session")
def example_root() -> str:
    return str(EXAMPLE_ROOT)


@pytest.fixture(scope="session")
def example_project_id(_app, example_root) -> str:
    """Analyze the real example project once and share it across tests."""
    from app.analysis.pipeline import run_analysis
    from app.db import SessionLocal
    from app.services.projects import create_project

    with SessionLocal() as db:
        project = create_project(db, example_root, "TaskFlow Example")
    run_analysis(project.id, full=True)
    _SHARED_PROJECT_IDS.add(project.id)
    return project.id


@pytest.fixture(autouse=True)
def _isolate(_app):
    """After every test, drop projects created by that test and reset AI settings."""
    yield

    from sqlalchemy import delete, select

    from app import models
    from app.db import SessionLocal

    with SessionLocal() as db:
        extra = [
            project.id
            for project in db.execute(select(models.Project)).scalars()
            if project.id not in _SHARED_PROJECT_IDS
        ]
        for project_id in extra:
            db.execute(delete(models.Explanation).where(models.Explanation.project_id == project_id))
            db.execute(delete(models.Evidence).where(models.Evidence.project_id == project_id))
            db.execute(delete(models.Edge).where(models.Edge.project_id == project_id))
            db.execute(delete(models.Node).where(models.Node.project_id == project_id))
            db.execute(delete(models.AnalysisCache).where(models.AnalysisCache.project_id == project_id))
            db.execute(delete(models.FileRecord).where(models.FileRecord.project_id == project_id))
            db.execute(delete(models.AnalysisJob).where(models.AnalysisJob.project_id == project_id))
            db.execute(delete(models.Project).where(models.Project.id == project_id))
        db.execute(delete(models.AppSettings))
        db.commit()
