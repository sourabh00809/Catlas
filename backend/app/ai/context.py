from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import MAX_AI_CODE_CHARS
from ..models import Edge, Evidence, Node, Project
from ..security import is_secret_path, redact_secrets, safe_resolve

PROPERTY_KEYS = {
    "params", "returns", "routes", "unresolved_calls", "fields", "bases", "table",
    "read_ops", "write_ops", "system", "category", "reasons", "file_count",
    "framework_name", "version", "declared", "package", "url", "method", "module",
    "decorators", "is_async", "exported", "test_framework", "language",
}


@dataclass
class ContextBundle:
    subject_type: str
    subject_id: str
    text: str
    redactions: int = 0
    source_hash: str = ""
    stats: dict[str, Any] = field(default_factory=dict)

    @property
    def chars(self) -> int:
        return len(self.text)


class _Source:
    def __init__(self, project: Project):
        self.project = project
        self._cache: dict[str, list[str]] = {}

    def lines(self, rel_path: str | None) -> list[str]:
        if not rel_path or is_secret_path(rel_path):
            return []
        if rel_path in self._cache:
            return self._cache[rel_path]
        try:
            path = safe_resolve(self.project.root_path, rel_path)
            if not path.is_file() or path.stat().st_size > 2_000_000:
                self._cache[rel_path] = []
            else:
                self._cache[rel_path] = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except (OSError, ValueError):
            self._cache[rel_path] = []
        return self._cache[rel_path]

    def excerpt(self, rel_path: str | None, start: int | None, end: int | None,
                max_lines: int = 160, max_chars: int = 5000) -> str:
        lines = self.lines(rel_path)
        if not lines or not start:
            return ""
        start = max(1, start)
        end = min(len(lines), max(start, min(end or start + max_lines, start + max_lines)))
        text = "\n".join(lines[start - 1:end])
        if len(text) > max_chars:
            text = text[:max_chars].rstrip() + "\n… (truncated)"
        return text

    def snippet(self, rel_path: str | None, start: int | None, end: int | None) -> str:
        return self.excerpt(rel_path, start, end, max_lines=12, max_chars=1200)


def _node_label(node: Node | None) -> str:
    if node is None:
        return "unknown"
    location = f" ({node.file_path}:{node.start_line})" if node.file_path and node.start_line else ""
    return f"{node.type} {node.name}{location}"


def _selected_properties(node: Node) -> dict[str, Any]:
    props = node.properties or {}
    selected: dict[str, Any] = {}
    for key in PROPERTY_KEYS:
        if key not in props:
            continue
        value = props[key]
        if key == "params" and isinstance(value, list):
            selected[key] = [
                {k: item.get(k) for k in ("name", "type", "default", "annotation") if item.get(k) is not None}
                for item in value[:12] if isinstance(item, dict)
            ]
        elif key == "fields" and isinstance(value, list):
            selected[key] = [str(item)[:80] for item in value[:20]]
        elif key == "unresolved_calls" and isinstance(value, list):
            selected[key] = [
                {k: item.get(k) for k in ("name", "line", "reason") if item.get(k) is not None}
                for item in value[:10] if isinstance(item, dict)
            ]
        elif isinstance(value, (str, int, float, bool, list, dict)):
            selected[key] = value
    return selected


def _evidence_lines(db: Session, rows: list[Evidence], source: _Source, limit: int = 8,
                    redactions: list[int] | None = None) -> list[str]:
    lines: list[str] = []
    for item in rows[:limit]:
        snippet = item.snippet
        if not snippet:
            snippet = source.snippet(item.file_path, item.start_line, item.end_line)
        if not snippet:
            continue
        cleaned, count = redact_secrets(snippet)
        if redactions is not None:
            redactions[0] += count
        location = f"{item.file_path}:{item.start_line}" if item.file_path else item.kind
        flags = "verified" if item.verified else "inferred"
        lines.append(f"- [{flags} {item.kind}] {location}\n  {cleaned.strip()[:1200]}")
    return lines


def _relation_lines(db: Session, node_id: str, source: _Source, redactions: list[int]) -> list[str]:
    edges = list(db.execute(select(Edge).where(Edge.source_id == node_id)).scalars())
    incoming = list(db.execute(select(Edge).where(Edge.target_id == node_id)).scalars())
    ids = {edge.target_id for edge in edges} | {edge.source_id for edge in incoming}
    nodes: dict[str, Node] = {}
    if ids:
        nodes = {item.id: item for item in db.execute(select(Node).where(Node.id.in_(list(ids)))).scalars()}
    lines = []
    for edge in edges[:14]:
        target = nodes.get(edge.target_id)
        label = f" ({edge.label})" if edge.label else ""
        lines.append(f"- {edge.type}{label} -> {_node_label(target)} [origin={edge.origin}, confidence={edge.confidence:.2f}]")
        evidence = list(db.execute(select(Evidence).where(Evidence.edge_id == edge.id)).scalars())[:1]
        for line in _evidence_lines(db, evidence, source, limit=1, redactions=redactions):
            lines.append("  " + line.replace("\n", "\n  "))
    for edge in incoming[:14]:
        origin = nodes.get(edge.source_id)
        lines.append(f"- {_node_label(origin)} -> {edge.type} -> this element [origin={edge.origin}, confidence={edge.confidence:.2f}]")
    return lines


def build_context(db: Session, project: Project, subject_type: str, subject_id: str,
                  max_chars: int = 14000) -> ContextBundle:
    source = _Source(project)
    redactions = [0]
    sections: list[str] = []
    stats: dict[str, Any] = {}

    def add(title: str, body: str | None) -> None:
        if body and body.strip():
            sections.append(f"## {title}\n{body.strip()}")

    if subject_type == "node":
        node = db.get(Node, subject_id)
        if node is None or node.project_id != project.id:
            raise FileNotFoundError("Node not found")
        add("Subject", f"This is a {node.type} named `{node.name}` in project `{project.name}`.")
        add("Identity", "\n".join([
            f"- type: {node.type}",
            f"- qualified name: {node.qualified_name}",
            f"- file: {node.file_path or 'not a code declaration'}",
            f"- lines: {node.start_line or '?'}-{node.end_line or '?'}",
            f"- origin: {node.origin} (static facts are verified; heuristic means inferred)",
            f"- confidence: {node.confidence:.2f}",
        ]))
        add("Description", node.description)
        props = _selected_properties(node)
        if props:
            add("Declared properties", "\n".join(f"- {key}: {value}" for key, value in props.items()))
        if node.file_path and node.start_line:
            excerpt = source.excerpt(node.file_path, node.start_line - 2, node.end_line or node.start_line + 20)
            if excerpt:
                cleaned, count = redact_secrets(excerpt)
                redactions[0] += count
                add("Source excerpt", f"```{node.language or ''}\n{cleaned}\n```")
        evidence = list(db.execute(select(Evidence).where(Evidence.node_id == node.id)).scalars())
        add("Declaration evidence", "\n".join(_evidence_lines(db, evidence, source, redactions=redactions)) or None)
        add("Relationships from the static graph", "\n".join(_relation_lines(db, node.id, source, redactions)) or None)
        parent = db.get(Node, node.parent_id) if node.parent_id else None
        if parent is not None:
            add("Contained in", _node_label(parent))
        stats = {"evidence": len(evidence), "file_path": node.file_path}

    elif subject_type == "edge":
        edge = db.get(Edge, subject_id)
        if edge is None or edge.project_id != project.id:
            raise FileNotFoundError("Relationship not found")
        source_node = db.get(Node, edge.source_id)
        target_node = db.get(Node, edge.target_id)
        add("Subject", f"A `{edge.type}` relationship between two statically analyzed elements in project `{project.name}`.")
        add("Relationship", "\n".join([
            f"- source: {_node_label(source_node)}",
            f"- target: {_node_label(target_node)}",
            f"- label: {edge.label or '(none)'}",
            f"- origin: {edge.origin}",
            f"- confidence: {edge.confidence:.2f}",
            f"- direction: {edge.direction}",
        ]))
        if edge.meta:
            safe_meta = {key: value for key, value in edge.meta.items()
                         if key in {"call_sites", "mapping", "url", "method", "table", "module", "count",
                                    "source_types", "aggregated", "explain", "framework", "ops"}}
            if safe_meta:
                add("Edge metadata", "\n".join(f"- {key}: {value}" for key, value in safe_meta.items()))
        evidence = list(db.execute(select(Evidence).where(Evidence.edge_id == edge.id)).scalars())
        if not evidence and edge.evidence_ids:
            evidence = list(db.execute(select(Evidence).where(Evidence.id.in_(edge.evidence_ids))).scalars())
        add("Evidence", "\n".join(_evidence_lines(db, evidence, source, redactions=redactions)) or None)
        for label, node in (("Source element", source_node), ("Target element", target_node)):
            if node is None:
                continue
            add(label, "\n".join([
                f"- {_node_label(node)}",
                f"- description: {node.description or '(none)'}",
                f"- properties: {_selected_properties(node)}",
            ]))
        stats = {"evidence": len(evidence)}

    elif subject_type == "project":
        add("Subject", f"Project `{project.name}`. {project.last_analyzed_at and 'It has been analyzed.' or ''}".strip())
        summary = db.execute(
            select(Node).where(Node.project_id == project.id, Node.type == "Project")
        ).scalar_one_or_none()
        add("Analysis summary", summary.description if summary else None)
        analysis_stats = project.stats or {}
        safe_stats = {
            "files_scanned": analysis_stats.get("files_scanned"),
            "files_analyzed": analysis_stats.get("files_analyzed"),
            "symbols": analysis_stats.get("symbols"),
            "unresolved_calls": analysis_stats.get("unresolved_calls"),
            "languages": analysis_stats.get("languages"),
            "frameworks": [item.get("name") for item in analysis_stats.get("frameworks") or []],
            "node_types": analysis_stats.get("node_types"),
            "edge_types": analysis_stats.get("edge_types"),
            "secrets_excluded": analysis_stats.get("secrets_excluded"),
        }
        add("Measured facts", "\n".join(f"- {key}: {value}" for key, value in safe_stats.items() if value is not None))
        systems = list(db.execute(
            select(Node).where(Node.project_id == project.id, Node.type == "Module")
        ).scalars())
        add("Inferred systems", "\n".join(
            f"- {item.name} (inferred, confidence {item.confidence:.2f}): {item.description}" for item in systems
        ) or None)
        routes = list(db.execute(select(Node).where(Node.project_id == project.id, Node.type == "Route")).scalars())
        add("Detected routes", "\n".join(
            f"- {item.properties.get('method', '')} {item.properties.get('path', item.name)} -> {item.description or ''}"
            for item in routes[:30]
        ) or None)
        databases = list(db.execute(select(Node).where(Node.project_id == project.id, Node.type == "Database")).scalars())
        add("Detected data stores", "\n".join(f"- {item.name}: {item.description}" for item in databases[:20]) or None)
        apis = list(db.execute(select(Node).where(Node.project_id == project.id, Node.type == "API")).scalars())
        add("External endpoints", "\n".join(f"- {item.name}: {item.description}" for item in apis[:20]) or None)
        tests = list(db.execute(select(Node).where(Node.project_id == project.id, Node.type == "Test")).scalars())
        add("Tests", "\n".join(f"- {item.name} ({item.file_path})" for item in tests[:20]) or None)
        limitations = (project.capabilities or {}).get("limitations") or []
        add("Known limitations", "\n".join(f"- {item}" for item in limitations) or None)
        stats = {"systems": len(systems), "routes": len(routes), "databases": len(databases), "apis": len(apis)}

    elif subject_type == "workflow":
        from ..services.workflows import get_workflow

        workflow = get_workflow(db, project, subject_id)
        if workflow is None:
            raise FileNotFoundError("Workflow not found")
        add("Subject", f"A guided walkthrough titled `{workflow.title}` in project `{project.name}`.")
        add("Summary", workflow.summary)
        step_lines = []
        node_cache: dict[str, Node] = {}
        for index, step in enumerate(workflow.steps, start=1):
            step_lines.append(f"{index}. {step.title} [{step.kind}] — {step.description}")
            for node_id in step.node_ids[:6]:
                node = node_cache.get(node_id) or db.get(Node, node_id)
                if node is not None:
                    node_cache[node_id] = node
                    step_lines.append(f"   - {_node_label(node)}: {node.description or ''}")
            evidence = []
            if step.evidence_ids:
                evidence = list(db.execute(select(Evidence).where(Evidence.id.in_(step.evidence_ids[:3]))).scalars())
            for line in _evidence_lines(db, evidence, source, limit=3, redactions=redactions):
                step_lines.append("   " + line.replace("\n", "\n   "))
        add("Steps", "\n".join(step_lines))
        add("Important note", "\n".join(workflow.notes) or None)
        stats = {"steps": len(workflow.steps)}

    else:
        raise ValueError("Unsupported subject type")

    text = "# Code Atlas grounded context\n\n" + "\n\n".join(sections)
    notes = [
        "\n## Grounding rules",
        "Only use the context above. Do not invent files, functions, calls, or runtime behavior.",
        "Verified static facts and inferred heuristic relationships are labelled. Preserve that distinction.",
        "If the context is insufficient, say what is unknown instead of guessing.",
    ]
    text += "\n".join(notes)
    if len(text) > max_chars:
        text = text[:max_chars].rstrip() + "\n\n… context truncated to fit the configured budget."
    digest = hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest()
    return ContextBundle(
        subject_type=subject_type, subject_id=subject_id, text=text,
        redactions=redactions[0], source_hash=digest, stats=stats,
    )


def max_context_chars(config: dict[str, Any]) -> int:
    value = int(config.get("max_context_chars") or 14000)
    return max(2000, min(60000, min(value, MAX_AI_CODE_CHARS + 30000)))
