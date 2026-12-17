from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


NodeType = Literal[
    "Project", "Directory", "File", "Module", "Function", "Method", "Class", "Interface",
    "Variable", "Input", "Output", "API", "Database", "Library", "ExternalService",
    "Component", "Route", "Event", "Condition", "Loop", "Error", "Test",
]  # noqa: E501

EdgeType = Literal[
    "CONTAINS", "IMPORTS", "CALLS", "RETURNS_TO", "PASSES_DATA_TO", "READS_FROM",
    "WRITES_TO", "EXTENDS", "IMPLEMENTS", "USES", "TRIGGERS", "HANDLES", "TESTS",
    "REQUESTS",
]  # noqa: E501

GraphView = Literal["overview", "architecture", "files", "callgraph", "dataflow", "execution", "dependencies", "impact"]


class NodeOut(BaseModel):
    id: str
    project_id: str
    type: str
    name: str
    qualified_name: str
    parent_id: str | None = None
    file_path: str | None = None
    language: str | None = None
    start_line: int | None = None
    end_line: int | None = None
    start_column: int | None = None
    end_column: int | None = None
    properties: dict[str, Any] = Field(default_factory=dict)
    metadata: dict[str, Any] = Field(default_factory=dict)
    description: str | None = None
    confidence: float = 1.0
    origin: str = "static"
    child_count: int = 0


class EdgeOut(BaseModel):
    id: str
    project_id: str
    source_id: str
    target_id: str
    type: str
    direction: str = "forward"
    label: str | None = None
    evidence_ids: list[str] = Field(default_factory=list)
    confidence: float = 1.0
    origin: str = "static"
    metadata: dict[str, Any] = Field(default_factory=dict)


class EvidenceOut(BaseModel):
    id: str
    kind: str
    file_path: str | None = None
    start_line: int | None = None
    end_line: int | None = None
    start_column: int | None = None
    end_column: int | None = None
    snippet: str | None = None
    origin: str = "static"
    verified: bool = True


class GraphResponse(BaseModel):
    project_id: str
    view: str
    nodes: list[NodeOut]
    edges: list[EdgeOut]
    focus_id: str | None = None
    breadcrumbs: list[dict[str, Any]] = Field(default_factory=list)
    capabilities: dict[str, Any] = Field(default_factory=dict)
    meta: dict[str, Any] = Field(default_factory=dict)
    notes: list[str] = Field(default_factory=list)


class GraphChildrenResponse(BaseModel):
    project_id: str
    parent_id: str
    parent: NodeOut | None = None
    nodes: list[NodeOut] = Field(default_factory=list)
    edges: list[EdgeOut] = Field(default_factory=list)
    child_count: int = 0
    total_children: int = 0
    truncated: bool = False
    notes: list[str] = Field(default_factory=list)


class ProjectCreate(BaseModel):
    path: str = Field(min_length=1, max_length=4096)
    name: str | None = Field(default=None, max_length=255)
    watch: bool = False
    # IDE/deep-link attach sets this False: register the folder without
    # starting work the user has not explicitly approved in that surface.
    analyze: bool = True

    @field_validator("path")
    @classmethod
    def strip_path(cls, value: str) -> str:
        return value.strip().strip('"')


class ProjectOut(BaseModel):
    id: str
    name: str
    root_path: str
    status: str
    created_at: datetime | None = None
    updated_at: datetime | None = None
    last_analyzed_at: datetime | None = None
    error: str | None = None
    stats: dict[str, Any] = Field(default_factory=dict)
    capabilities: dict[str, Any] = Field(default_factory=dict)
    watcher_enabled: bool = False
    analysis_version: int = 0


class TreeNode(BaseModel):
    name: str
    path: str
    type: Literal["directory", "file"]
    children: list["TreeNode"] = Field(default_factory=list)
    language: str | None = None
    is_source: bool = False
    analyzed: bool = False
    size: int | None = None
    symbol_count: int = 0
    node_id: str | None = None
    parse_status: str | None = None
    has_children: bool = False


class FileContentOut(BaseModel):
    path: str
    language: str
    content: str
    start_line: int
    end_line: int
    total_lines: int
    truncated: bool
    redactions: int = 0


class RelationSummary(BaseModel):
    edge: EdgeOut
    node: NodeOut | None = None


class NodeDetail(BaseModel):
    node: NodeOut
    evidence: list[EvidenceOut] = Field(default_factory=list)
    incoming: list[RelationSummary] = Field(default_factory=list)
    outgoing: list[RelationSummary] = Field(default_factory=list)
    source: EvidenceOut | None = None
    notes: list[str] = Field(default_factory=list)


class EdgeDetail(BaseModel):
    edge: EdgeOut
    source: NodeOut | None = None
    target: NodeOut | None = None
    evidence: list[EvidenceOut] = Field(default_factory=list)
    explanation: str | None = None
    notes: list[str] = Field(default_factory=list)


class SearchResult(BaseModel):
    id: str
    type: str
    name: str
    qualified_name: str
    file_path: str | None = None
    line: int | None = None
    description: str | None = None
    score: float = 0.0
    snippet: str | None = None


class Suggestion(BaseModel):
    id: str
    title: str
    question: str
    description: str
    focus_ids: list[str] = Field(default_factory=list)
    suggested_view: str = "architecture"
    evidence: list[str] = Field(default_factory=list)
    available: bool = True
    reason: str | None = None


class WorkflowStep(BaseModel):
    title: str
    description: str
    node_ids: list[str] = Field(default_factory=list)
    edge_ids: list[str] = Field(default_factory=list)
    evidence_ids: list[str] = Field(default_factory=list)
    kind: str = "fact"


class Workflow(BaseModel):
    id: str
    title: str
    summary: str
    steps: list[WorkflowStep] = Field(default_factory=list)
    node_ids: list[str] = Field(default_factory=list)
    edge_ids: list[str] = Field(default_factory=list)
    origin: str = "static"
    notes: list[str] = Field(default_factory=list)


class FsEntry(BaseModel):
    name: str
    path: str
    type: Literal["directory", "file"]
    is_project_hint: bool = False


class FsListing(BaseModel):
    path: str
    parent: str | None = None
    entries: list[FsEntry]
    roots: list[str] = Field(default_factory=list)
