from __future__ import annotations

from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..analysis.views import edge_to_dict, node_to_dict
from ..models import Edge, Evidence, Explanation, Node, Project
from ..security import is_secret_path, redact_secrets, safe_resolve

EDGE_PHRASES = {
    "CONTAINS": "{source} structurally contains {target}.",
    "IMPORTS": "{source} imports {target}. This is a module dependency verified from an import statement.",
    "CALLS": "{source} calls {target}.",
    "RETURNS_TO": "{source} returns a value used by {target}.",
    "PASSES_DATA_TO": "{source} passes data into {target}.",
    "READS_FROM": "{source} reads from {target}.",
    "WRITES_TO": "{source} writes to {target}.",
    "EXTENDS": "{source} extends {target}.",
    "IMPLEMENTS": "{source} implements {target}.",
    "USES": "{source} references or uses {target}.",
    "TRIGGERS": "{source} triggers {target}.",
    "HANDLES": "{source} is handled by {target}.",
    "TESTS": "{source} tests {target}.",
    "REQUESTS": "{source} sends a request to {target}.",
}


class _SourceCache:
    def __init__(self, project: Project):
        self.project = project
        self.cache: dict[str, list[str]] = {}

    def lines(self, rel_path: str | None) -> list[str]:
        if not rel_path or is_secret_path(rel_path):
            return []
        if rel_path in self.cache:
            return self.cache[rel_path]
        try:
            path = safe_resolve(self.project.root_path, rel_path)
            if not path.is_file() or path.stat().st_size > 2_000_000:
                self.cache[rel_path] = []
                return []
            self.cache[rel_path] = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except (OSError, ValueError):
            self.cache[rel_path] = []
        return self.cache[rel_path]

    def snippet(self, rel_path: str | None, start: int | None, end: int | None, limit: int = 500) -> str | None:
        lines = self.lines(rel_path)
        if not lines or not start:
            return None
        start = max(1, start)
        end = min(len(lines), max(start, end or start))
        text = "\n".join(lines[start - 1:end])
        redacted, _count = redact_secrets(text)
        return redacted[:limit] + ("…" if len(redacted) > limit else "")


def _evidence_out(evidence: Evidence, source: _SourceCache) -> dict[str, Any]:
    snippet = evidence.snippet
    if not snippet:
        snippet = source.snippet(evidence.file_path, evidence.start_line, evidence.end_line)
    return {
        "id": evidence.id, "kind": evidence.kind, "file_path": evidence.file_path,
        "start_line": evidence.start_line, "end_line": evidence.end_line,
        "start_column": evidence.start_column, "end_column": evidence.end_column,
        "snippet": snippet, "origin": evidence.origin, "verified": evidence.verified,
    }


def _static_edge_explanation(edge: Edge, source: dict[str, Any], target: dict[str, Any]) -> str:
    template = EDGE_PHRASES.get(edge.type, "{source} is connected to {target}.")
    text = template.format(source=source.get("name", "source"), target=target.get("name", "target"))
    meta = edge.meta or {}
    if edge.type == "CALLS" and meta.get("call_sites"):
        sites = ", ".join(str(item.get("line")) for item in meta["call_sites"][:4] if item.get("line"))
        if sites:
            text += f" Resolved at line{'s' if ',' in sites else ''} {sites}."
    if edge.type == "PASSES_DATA_TO" and meta.get("mapping"):
        mappings = ", ".join(f"{item.get('argument')} → {item.get('parameter')}" for item in meta["mapping"][:4])
        text += f" Statically known arguments: {mappings}."
    if edge.type in {"READS_FROM", "WRITES_TO"} and meta.get("table"):
        text += f" Detected operation on table '{meta['table']}'."
    if edge.type == "REQUESTS" and meta.get("url"):
        text += f" Endpoint: {meta.get('method', '')} {meta['url']}."
    if edge.type == "IMPORTS" and meta.get("module"):
        text += f" Module: {meta['module']}."
    if meta.get("aggregated"):
        text += f" This overview arrow aggregates {meta.get('count', 'several')} verified lower-level relationships."
    return text


def node_detail(db: Session, project: Project, node_id: str) -> dict[str, Any]:
    node = db.get(Node, node_id)
    if node is None or node.project_id != project.id:
        raise FileNotFoundError("Node not found")
    source = _SourceCache(project)
    evidence = list(db.execute(select(Evidence).where(Evidence.node_id == node_id)).scalars())
    outgoing = list(db.execute(select(Edge).where(Edge.source_id == node_id)).scalars())
    incoming = list(db.execute(select(Edge).where(Edge.target_id == node_id)).scalars())
    related_ids = {edge.target_id for edge in outgoing} | {edge.source_id for edge in incoming}
    related: dict[str, Node] = {}
    if related_ids:
        related = {
            item.id: item for item in db.execute(select(Node).where(Node.id.in_(list(related_ids)))).scalars()
        }
    outgoing_out = []
    for edge in sorted(outgoing, key=lambda item: (item.type, item.target_id))[:160]:
        target = related.get(edge.target_id)
        outgoing_out.append({
            "edge": edge_to_dict(edge),
            "node": node_to_dict(target) if target else None,
        })
    incoming_out = []
    for edge in sorted(incoming, key=lambda item: (item.type, item.source_id))[:160]:
        origin = related.get(edge.source_id)
        incoming_out.append({
            "edge": edge_to_dict(edge),
            "node": node_to_dict(origin) if origin else None,
        })
    evidence_out = [_evidence_out(item, source) for item in evidence[:12]]
    primary_source = evidence_out[0] if evidence_out else None
    if primary_source is None and node.file_path:
        primary_source = {
            "id": "derived", "kind": "source", "file_path": node.file_path,
            "start_line": node.start_line, "end_line": node.end_line,
            "start_column": node.start_column, "end_column": node.end_column,
            "snippet": source.snippet(node.file_path, node.start_line, node.end_line),
            "origin": "static", "verified": True,
        }
    notes: list[str] = []
    if node.origin.startswith("heuristic"):
        notes.append("This node is inferred from static heuristics, not a direct declaration.")
    if node.confidence < 0.9:
        notes.append(f"Confidence {int(node.confidence * 100)}%. Treat this relationship as an inference.")
    unresolved = (node.properties or {}).get("unresolved_calls") or []
    if unresolved:
        notes.append(
            f"{len(unresolved)} call(s) could not be resolved statically. They are not drawn as graph edges."
        )
    if node.type == "Route":
        notes.append("Routes are detected from framework syntax. Static analysis does not prove they are reachable at runtime.")
    if node.type == "Database":
        notes.append("Database reads and writes are detected from ORM/SQL usage patterns and marked with their confidence.")
    explanation = db.execute(
        select(Explanation).where(
            Explanation.project_id == project.id, Explanation.subject_type == "node",
            Explanation.subject_id == node_id,
        ).order_by(Explanation.created_at.desc()).limit(1)
    ).scalar_one_or_none()
    settings = get_ai_settings(db)
    return {
        "node": node_to_dict(node),
        "evidence": evidence_out,
        "incoming": incoming_out,
        "outgoing": outgoing_out,
        "source": primary_source,
        "notes": notes,
        "ai_available": bool(settings.get("enabled")),
        "explanation_cached": explanation is not None,
    }


def edge_detail(db: Session, project: Project, edge_id: str) -> dict[str, Any]:
    edge = db.get(Edge, edge_id)
    if edge is None or edge.project_id != project.id:
        raise FileNotFoundError("Edge not found")
    source_node = db.get(Node, edge.source_id)
    target_node = db.get(Node, edge.target_id)
    source = _SourceCache(project)
    evidence_rows = list(db.execute(select(Evidence).where(Evidence.edge_id == edge_id)).scalars())
    if not evidence_rows and edge.evidence_ids:
        evidence_rows = list(db.execute(select(Evidence).where(Evidence.id.in_(edge.evidence_ids))).scalars())
    evidence_out = [_evidence_out(item, source) for item in evidence_rows[:12]]
    source_dict = node_to_dict(source_node) if source_node else {}
    target_dict = node_to_dict(target_node) if target_node else {}
    explanation = _static_edge_explanation(edge, source_dict, target_dict)
    notes = []
    if edge.origin.startswith("heuristic"):
        notes.append("This relationship is inferred by a static heuristic.")
    if edge.confidence < 0.9:
        notes.append(f"Confidence {int(edge.confidence * 100)}%. It is shown as inferred, not verified.")
    if not evidence_out:
        notes.append("No code snippet was available for this relationship; use the source location to inspect it.")
    settings = get_ai_settings(db)
    return {
        "edge": edge_to_dict(edge), "source": source_dict or None,
        "target": target_dict or None, "evidence": evidence_out,
        "explanation": explanation, "notes": notes,
        "ai_available": bool(settings.get("enabled")),
    }


def get_ai_settings(db: Session) -> dict[str, Any]:
    from ..ai.service import load_ai_settings

    return load_ai_settings(db)
