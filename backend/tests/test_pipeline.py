from __future__ import annotations

from sqlalchemy import select

from app.analysis.pipeline import run_analysis
from app.config import ANALYSIS_VERSION
from app.db import SessionLocal
from app.models import AnalysisCache


def test_incremental_analysis_reuses_cached_files(example_project_id):
    result = run_analysis(example_project_id, full=False)

    assert result["changed_files"] == 0
    assert result["stats"]["node_count"] > 100
    assert result["stats"]["edge_count"] > 100
    # Resolution is now a deterministic static pass, so an unchanged project
    # still reports the same semantic engine instead of a skipped helper.
    assert result["semantic"]["ok"] is True
    assert result["semantic"]["engine"] == "static-symbol-table"
    assert result["semantic"]["skipped"] is None


def test_stale_cache_version_is_repaired(example_project_id):
    """A cache written by an older analyzer must be rewritten, not trusted forever."""
    with SessionLocal() as db:
        caches = list(
            db.execute(
                select(AnalysisCache).where(AnalysisCache.project_id == example_project_id)
            ).scalars()
        )
        assert caches
        for cache in caches:
            payload = dict(cache.raw_json or {})
            properties = dict(payload.get("properties") or {})
            properties["analysis_version"] = 0
            payload["properties"] = properties
            cache.raw_json = payload
        db.commit()

    # The stale version forces a reparse, then the row is stored at the current version.
    first = run_analysis(example_project_id, full=False)
    assert first["changed_files"] > 0

    with SessionLocal() as db:
        versions = {
            (cache.raw_json or {}).get("properties", {}).get("analysis_version")
            for cache in db.execute(
                select(AnalysisCache).where(AnalysisCache.project_id == example_project_id)
            ).scalars()
        }
    assert versions == {ANALYSIS_VERSION}

    # Once repaired, an unchanged project reuses the cache again.
    second = run_analysis(example_project_id, full=False)
    assert second["changed_files"] == 0
