from __future__ import annotations

import re
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..models import Node, Project

TYPE_WEIGHT = {
    "Function": 14, "Method": 13, "Component": 14, "Class": 12, "Interface": 10,
    "Route": 16, "Database": 15, "API": 14, "File": 9, "Module": 8, "Directory": 6,
    "Test": 11, "Variable": 4, "Library": 7, "Project": 5,
}


def _score(node: Node, query: str, tokens: list[str], raw_query: str) -> float:
    name = (node.name or "").lower()
    qualname = (node.qualified_name or "").lower()
    path = (node.file_path or "").lower()
    description = (node.description or "").lower()
    score = 0.0
    matched = False
    if name == query:
        score += 120
        matched = True
    elif name.startswith(query):
        score += 90
        matched = True
    elif query in name:
        score += 70
        matched = True
    if qualname == query:
        score += 100
        matched = True
    elif query in qualname:
        score += 45
        matched = True
    if path and (path == query or path.endswith("/" + query)):
        score += 80
        matched = True
    elif path and query in path:
        score += 25
        matched = True
    if description and query in description:
        score += 10
        matched = True
    matched_tokens = 0
    for token in tokens:
        if token in name:
            score += 16
            matched_tokens += 1
        elif token in qualname:
            score += 8
            matched_tokens += 1
        elif token in path:
            score += 5
            matched_tokens += 1
    if tokens and matched_tokens == len(tokens):
        score += 20
    matched = matched or matched_tokens > 0
    # CamelCase / snake_case initials, e.g. "gup" -> get_user_profile.
    initials = "".join(part[0] for part in re.split(r"[_\-/\s]+|(?<=[a-z])(?=[A-Z])", node.name or "") if part)
    if len(raw_query) >= 2 and initials.lower().startswith(raw_query):
        score += 25
        matched = True
    if not matched:
        return 0.0
    score += TYPE_WEIGHT.get(node.type, 0)
    if node.confidence < 0.9:
        score -= 5
    return score


def search_nodes(db: Session, project: Project, query: str, limit: int = 40,
                 node_type: str | None = None) -> list[dict[str, Any]]:
    limit = max(1, min(100, limit))
    # Load only the columns scoring needs; node JSON blobs stay in the DB.
    columns = (Node.id, Node.type, Node.name, Node.qualified_name, Node.file_path,
               Node.description, Node.start_line, Node.confidence)
    stmt = select(*columns).where(Node.project_id == project.id)
    if node_type:
        stmt = stmt.where(Node.type == node_type)
    cleaned = " ".join((query or "").strip().lower().split())
    if not cleaned:
        nodes = list(db.execute(stmt).all())
        priority = ["Route", "Module", "Database", "API", "Component", "Function", "Class", "File"]
        ranked = sorted(
            nodes,
            key=lambda node: (
                priority.index(node.type) if node.type in priority else len(priority),
                -TYPE_WEIGHT.get(node.type, 0),
                node.name.lower(),
            ),
        )[:limit]
        return [_result(node, 0.0) for node in ranked]
    tokens = [token for token in re.split(r"[\s/._:\-]+", cleaned) if token]
    conditions = [
        func.lower(column).contains(token, autoescape=True)
        for token in tokens
        for column in (Node.name, Node.qualified_name, Node.file_path, Node.description)
    ]
    prefiltered = stmt.where(or_(*conditions)) if conditions else stmt
    scored: list[tuple[float, Any]] = []
    for attempt in (prefiltered, stmt):
        nodes = list(db.execute(attempt).all())
        scored = [
            (value, node)
            for node in nodes
            if (value := _score(node, cleaned, tokens, cleaned)) > 0
        ]
        if scored:
            break
        # No substring hits: initials-only matches (e.g. "gup") need the full scan.
    scored.sort(key=lambda item: (-item[0], item[1].name.lower()))
    return [_result(node, round(score, 1)) for score, node in scored[:limit]]


def _result(node: Node, score: float) -> dict[str, Any]:
    return {
        "id": node.id,
        "type": node.type,
        "name": node.name,
        "qualified_name": node.qualified_name,
        "file_path": node.file_path,
        "line": node.start_line,
        "description": node.description,
        "score": score,
        "snippet": None,
    }
