from __future__ import annotations

from collections import Counter

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Edge, Node, Project

SYMBOL_TYPES = {"Function", "Method", "Component", "Class"}


def suggestions(db: Session, project: Project, limit: int = 8) -> list[dict]:
    nodes = list(db.execute(select(Node).where(Node.project_id == project.id)).scalars())
    edges = list(db.execute(select(Edge).where(Edge.project_id == project.id)).scalars())
    if not nodes:
        return []
    project_node = next((node for node in nodes if node.type == "Project"), None)
    systems = [node for node in nodes if node.type == "Module"]
    routes = [node for node in nodes if node.type == "Route"]
    databases = [node for node in nodes if node.type == "Database"]
    apis = [node for node in nodes if node.type == "API" and (node.properties or {}).get("external")]
    tests = [node for node in nodes if node.type == "Test"]
    call_edges = [edge for edge in edges if edge.type == "CALLS"]
    incoming_calls = Counter(edge.target_id for edge in call_edges)
    outgoing_calls = Counter(edge.source_id for edge in call_edges)
    items: list[dict] = []

    def add(suggestion_id: str, title: str, question: str, description: str, focus: list[str],
            view: str, evidence: list[str] | None = None, available: bool = True,
            reason: str | None = None) -> None:
        items.append({
            "id": suggestion_id, "title": title, "question": question,
            "description": description, "focus_ids": [item for item in focus if item],
            "suggested_view": view, "evidence": (evidence or [])[:6],
            "available": available, "reason": reason,
        })

    if project_node is not None:
        add(
            "start-overview", "Start with the big picture",
            "What is this project, and how is it organized?",
            project_node.description or "See the whole project as a small map of systems.",
            [project_node.id], "overview",
            [(project_node.properties or {}).get("languages") and
             "Languages: " + ", ".join(f"{k} ({v})" for k, v in (project_node.properties or {}).get("languages", {}).items())],
        )
    if systems:
        top = sorted(systems, key=lambda item: -(item.properties or {}).get("file_count", 0))[:4]
        add(
            "systems", "How is the app split into parts?",
            "Which systems exist, and which files belong to each?",
            "System grouping is inferred from frameworks, folders and routes — each group is backed by real files.",
            [item.id for item in top], "architecture",
            [f"{item.name}: {item.description}" for item in top],
        )
    if routes:
        route = sorted(routes, key=lambda item: (item.file_path or "", item.start_line or 0))[0]
        method = (route.properties or {}).get("method", "GET")
        path = (route.properties or {}).get("path") or "/"
        add(
            f"route-{route.id}", f"Follow {method} {path}",
            f"What happens when a request hits {method} {path}?",
            "Walk the statically resolved route → handler → calls → data path, step by step.",
            [route.id], "execution",
            [route.description or "Route declaration evidence"],
            reason="Static call path, not a runtime trace",
        )
        if len(routes) > 1:
            others = [item for item in routes if item.id != route.id][:3]
            add(
                "more-routes", f"{len(routes)} HTTP routes were detected",
                "Which endpoints does this project expose?",
                "Open the architecture or execution view and select another route to trace it.",
                [item.id for item in others] + [route.id], "execution",
                [f"{(item.properties or {}).get('method', '')} {(item.properties or {}).get('path', item.name)}" for item in routes[:5]],
            )
    if databases:
        db_node = databases[0]
        add(
            f"data-{db_node.id}", f"How is {db_node.name} used?",
            f"Where does the code read from and write to {db_node.name}?",
            "Data-flow edges are only drawn when a table and operation are statically detectable in the source.",
            [db_node.id], "dataflow",
            [db_node.description or db_node.name],
        )
    if apis:
        api = apis[0]
        add(
            f"api-{api.id}", f"Who calls {api.name}?",
            f"Which code sends requests to {api.name}, and what URL is used?",
            "URLs and callers come from static request call sites. No request is executed.",
            [api.id], "dataflow",
            [api.description or api.name],
        )
    if tests:
        add(
            "tests", "What do the tests touch?",
            "Which production code do the tests statically reference?",
            f"{len(tests)} test declaration(s) were detected. Static references do not prove coverage.",
            [item.id for item in tests[:6]], "callgraph",
            [f"{item.name} ({item.file_path})" for item in tests[:4]],
        )
    if incoming_calls:
        busiest_id, count = incoming_calls.most_common(1)[0]
        busiest = next((node for node in nodes if node.id == busiest_id), None)
        if busiest is not None and busiest.type in SYMBOL_TYPES:
            add(
                f"busiest-{busiest.id}", f"Who depends on {busiest.name}?",
                f"{busiest.name} is referenced by {count} resolved call edge(s). What could break if it changes?",
                "Use the impact view for statically resolved reverse dependencies.",
                [busiest.id], "impact",
                [busiest.description or busiest.name],
                reason="Static reverse dependencies, not a runtime guarantee",
            )
    if outgoing_calls:
        busy_source_id, count = outgoing_calls.most_common(1)[0]
        busy_source = next((node for node in nodes if node.id == busy_source_id), None)
        if busy_source is not None and busy_source.type in SYMBOL_TYPES:
            add(
                f"fanout-{busy_source.id}", f"What does {busy_source.name} orchestrate?",
                f"{busy_source.name} makes {count} statically resolved call(s). What is the flow?",
                "Start the execution view from this function to see its resolved outgoing path.",
                [busy_source.id], "execution",
                [busy_source.description or busy_source.name],
            )
    return items[:limit]
