from __future__ import annotations

import hashlib
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from sqlalchemy import delete, insert, select

from ..config import ANALYSIS_VERSION, MAX_PARALLEL_PARSE
from ..db import SessionLocal
from ..models import AnalysisCache, Evidence, FileRecord, Node, Edge, Project
from ..schemas import FileContentOut
from .facts import RawFile
from .graph_builder import GraphBuilder, GraphBuildResult
from .js_analyzer import analyze_js_ts
from .python_analyzer import analyze_python
from .scanner import ScanResult, ScannedFile, scan_project

ProgressFn = Callable[[str, float, str], None]


def _hash(source: str) -> str:
    return hashlib.sha256(source.encode("utf-8", errors="replace")).hexdigest()


def _noop(stage: str, fraction: float, message: str) -> None:
    return


def _parse_one(scanned: ScannedFile, source: str) -> RawFile:
    if scanned.language == "python":
        return analyze_python(scanned.rel_path, source)
    if scanned.language in {"javascript", "typescript", "tsx"}:
        return analyze_js_ts(scanned.rel_path, source, scanned.language)
    return RawFile(path=scanned.rel_path, language=scanned.language or "unknown",
                   content_hash=_hash(source), line_count=len(source.splitlines()),
                   engine="unsupported", errors=["Language is not deeply analyzed."])


def _save_graph(db, project: Project, result: GraphBuildResult, scan: ScanResult,
                raw_files: list[RawFile], caches: dict[str, AnalysisCache], job_message: ProgressFn) -> None:
    job_message("persisting", 0.86, "Saving validated graph…")
    # Replace the project's graph atomically.
    db.execute(delete(Evidence).where(Evidence.project_id == project.id))
    db.execute(delete(Edge).where(Edge.project_id == project.id))
    db.execute(delete(Node).where(Node.project_id == project.id))
    db.flush()

    node_columns = (
        "id", "project_id", "type", "name", "qualified_name", "parent_id", "file_path",
        "language", "start_line", "end_line", "start_column", "end_column", "properties",
        "metadata", "description", "confidence", "origin", "source_hash",
    )
    edge_columns = (
        "id", "project_id", "source_id", "target_id", "type", "direction", "label",
        "evidence_ids", "confidence", "origin", "metadata",
    )
    evidence_columns = (
        "id", "project_id", "node_id", "edge_id", "kind", "file_path", "start_line",
        "end_line", "start_column", "end_column", "snippet", "origin", "verified",
    )

    for start in range(0, len(result.nodes), 250):
        batch = [{key: item.get(key) for key in node_columns} for item in result.nodes[start:start + 250]]
        db.execute(insert(Node), batch)
    for start in range(0, len(result.edges), 250):
        batch = [{key: item.get(key) for key in edge_columns} for item in result.edges[start:start + 250]]
        db.execute(insert(Edge), batch)
    for start in range(0, len(result.evidence), 250):
        batch = [{key: item.get(key) for key in evidence_columns} for item in result.evidence[start:start + 250]]
        db.execute(insert(Evidence), batch)

    # File inventory
    existing_records = {item.path: item for item in db.execute(
        select(FileRecord).where(FileRecord.project_id == project.id)
    ).scalars()}
    scanned_by_path = {item.rel_path: item for item in scan.files}
    raws_by_path = {raw.path: raw for raw in raw_files}
    for path, scanned in scanned_by_path.items():
        record = existing_records.pop(path, None)
        raw = raws_by_path.get(path)
        if record is None:
            record = FileRecord(project_id=project.id, path=path)
            db.add(record)
        record.language = scanned.language
        record.is_source = scanned.is_source
        record.size = scanned.size
        record.mtime = scanned.mtime
        record.content_hash = raw.content_hash if raw else None
        record.parse_status = (
            "parsed" if raw and not raw.errors else ("failed" if raw else ("skipped" if scanned.too_large else "not_analyzed"))
        )
        record.symbol_count = len(raw.symbols) if raw else 0
        record.error = (raw.errors[0] if raw and raw.errors else scanned.read_error)
        record.analyzed_at = datetime.now(timezone.utc) if raw else None
    for stale in existing_records.values():
        db.delete(stale)

    # Parse cache (only changed files are rewritten)
    existing_caches = {item.path: item for item in db.execute(
        select(AnalysisCache).where(AnalysisCache.project_id == project.id)
    ).scalars()}
    for raw in raw_files:
        cache = existing_caches.pop(raw.path, None)
        payload = raw.to_dict()
        payload["properties"] = {
            key: value for key, value in payload.get("properties", {}).items() if key != "source_lines"
        }
        payload["properties"]["analysis_version"] = ANALYSIS_VERSION
        if cache is None:
            db.add(AnalysisCache(
                project_id=project.id, path=raw.path, language=raw.language,
                content_hash=raw.content_hash, raw_json=payload,
            ))
        else:
            cached_version = (cache.raw_json or {}).get("properties", {}).get("analysis_version")
            if cache.content_hash != raw.content_hash or cached_version != ANALYSIS_VERSION:
                cache.language = raw.language
                cache.content_hash = raw.content_hash
                cache.raw_json = payload
    for stale in existing_caches.values():
        db.delete(stale)

    project.stats = result.stats
    project.capabilities = result.capabilities
    project.status = "ready"
    project.error = None
    project.last_analyzed_at = datetime.now(timezone.utc)
    project.analysis_version = ANALYSIS_VERSION
    db.flush()


def run_analysis(
    project_id: str,
    full: bool = False,
    force_paths: set[str] | None = None,
    progress: ProgressFn | None = None,
) -> dict[str, Any]:
    progress = progress or _noop
    started = time.monotonic()
    with SessionLocal() as db:
        project = db.get(Project, project_id)
        if project is None:
            raise ValueError("Project not found")
        root = project.root_path
        progress("scanning", 0.02, "Scanning project files…")
        records = list(db.execute(select(FileRecord).where(FileRecord.project_id == project_id)).scalars())
        known = {
            item.path: {"mtime": item.mtime, "size": item.size, "content_hash": item.content_hash}
            for item in records
        } if not full else {}
        scan = scan_project(root, known=known, force_paths=force_paths or set())
        progress("scanning", 0.08, f"Found {len(scan.files)} files ({sum(1 for f in scan.files if f.is_source)} source files).")

        cache_rows = list(db.execute(select(AnalysisCache).where(AnalysisCache.project_id == project_id)).scalars())
        caches = {item.path: item for item in cache_rows}
        raw_files: dict[str, RawFile] = {}
        parse_tasks: list[tuple[ScannedFile, str | None]] = []
        for scanned in scan.files:
            if not scanned.is_source:
                continue
            cached = caches.get(scanned.rel_path)
            if cached is not None:
                try:
                    cached_raw = RawFile.from_dict(cached.raw_json)
                except Exception:
                    cached_raw = None
            else:
                cached_raw = None
            if (
                cached_raw is not None
                and cached_raw.properties.get("analysis_version") == ANALYSIS_VERSION
                and scanned.content is None
                and scanned.unchanged
                and cached.content_hash == scanned.known_hash
            ):
                raw_files[scanned.rel_path] = cached_raw
                continue
            source = scanned.content
            if source is None and not scanned.too_large:
                try:
                    source = Path(scanned.abs_path).read_text(encoding="utf-8", errors="replace")
                except OSError:
                    source = None
            if source is None:
                continue
            content_hash = _hash(source)
            if (
                cached_raw is not None
                and cached_raw.properties.get("analysis_version") == ANALYSIS_VERSION
                and cached.content_hash == content_hash
            ):
                raw_files[scanned.rel_path] = cached_raw
                continue
            parse_tasks.append((scanned, source))

        if parse_tasks:
            progress("parsing", 0.16, f"Parsing {len(parse_tasks)} changed source file(s)…")
            workers = min(MAX_PARALLEL_PARSE, max(1, len(parse_tasks)))
            completed_count = 0
            with ThreadPoolExecutor(max_workers=workers) as executor:
                futures = {
                    executor.submit(_parse_one, scanned, source): (scanned, source)
                    for scanned, source in parse_tasks
                }
                for future in as_completed(futures):
                    scanned, source = futures[future]
                    try:
                        raw = future.result()
                    except Exception as exc:  # defensive: keep the project analyzable
                        raw = RawFile(path=scanned.rel_path, language=scanned.language,
                                      content_hash=_hash(source), line_count=len(source.splitlines()),
                                      engine="failed", errors=[f"{type(exc).__name__}: {exc}"])
                    raw.properties["analysis_version"] = ANALYSIS_VERSION
                    raw_files[scanned.rel_path] = raw
                    completed_count += 1
                    if completed_count % 5 == 0 or completed_count == len(parse_tasks):
                        fraction = 0.16 + 0.34 * (completed_count / max(1, len(parse_tasks)))
                        progress("parsing", fraction, f"Parsed {completed_count}/{len(parse_tasks)} changed files")
        else:
            progress("parsing", 0.38, "No source changes detected; reusing cached analysis.")

        ordered_raw = sorted(raw_files.values(), key=lambda item: item.path)

        progress(
            "semantic", 0.55,
            "Resolving imports, calls and references with the static symbol table…",
        )

        progress("graph", 0.68, "Resolving imports, calls, inheritance, data and API relationships…")
        builder = GraphBuilder(project_id, scan, ordered_raw)
        result = builder.build()
        elapsed_graph = round(time.monotonic() - started, 2)
        result.stats["elapsed_seconds"] = elapsed_graph
        result.stats["changed_files"] = len(parse_tasks)
        result.stats["semantic"] = {
            "ok": True,
            "engine": "static-symbol-table",
            "typescript": None,
            "skipped": None,
            "error": None,
        }
        progress("persisting", 0.84, "Validating references and saving the graph…")
        _save_graph(db, project, result, scan, ordered_raw, caches, progress)
        db.commit()
        progress("done", 1.0, "Analysis complete")
        return {
            "project_id": project_id,
            "stats": result.stats,
            "capabilities": result.capabilities,
            "warnings": result.warnings[:50],
            "summary": result.project_summary,
            "elapsed_seconds": round(time.monotonic() - started, 2),
            "changed_files": len(parse_tasks),
            "parsed_files": [item[0].rel_path for item in parse_tasks],
            "semantic": result.stats.get("semantic"),
        }


def load_source_preview(project: Project, rel_path: str, start_line: int = 1, end_line: int | None = None,
                        max_chars: int = 400_000) -> FileContentOut:
    from ..security import safe_resolve

    path = safe_resolve(project.root_path, rel_path)
    if not path.is_file():
        raise FileNotFoundError("File not found")
    if path.stat().st_size > 2_000_000:
        raise ValueError("File is too large to preview")
    content = path.read_text(encoding="utf-8", errors="replace")
    lines = content.splitlines()
    total = len(lines)
    start = max(1, start_line)
    end = min(total, end_line or total)
    if end - start > 4000:
        end = start + 4000
    slice_text = "\n".join(lines[start - 1:end])
    truncated = len(slice_text) > max_chars
    if truncated:
        slice_text = slice_text[:max_chars]
    return FileContentOut(
        path=rel_path, language=_language_for_path(rel_path), content=slice_text,
        start_line=start, end_line=end, total_lines=total, truncated=truncated,
    )


def _language_for_path(path: str) -> str:
    from .scanner import detect_language

    return detect_language(Path(path).name)[0]
