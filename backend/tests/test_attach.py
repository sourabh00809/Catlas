"""Attach-without-analyze: deep links register a folder without starting work."""

from __future__ import annotations


def test_attach_without_analyze_does_not_start_job(client, tmp_path):
    (tmp_path / "a.py").write_text("def a():\n    pass\n", encoding="utf-8")
    created = client.post(
        "/api/projects", json={"path": str(tmp_path), "analyze": False}
    )
    assert created.status_code == 201
    body = created.json()
    assert body["job"] is None
    assert body["project"]["status"] == "created"
    assert body["project"]["analysis_version"] == 0
