from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass
class RawSymbol:
    kind: str
    name: str
    qualname: str
    parent_qualname: str | None
    start_line: int
    end_line: int
    start_column: int = 0
    end_column: int = 0
    params: list[dict[str, Any]] = field(default_factory=list)
    returns: str | None = None
    docstring: str | None = None
    decorators: list[str] = field(default_factory=list)
    exported: bool = False
    is_async: bool = False
    properties: dict[str, Any] = field(default_factory=dict)


@dataclass
class RawImport:
    module: str
    names: list[dict[str, Any]]
    level: int = 0
    start_line: int = 0
    end_line: int = 0
    start_column: int = 0
    end_column: int = 0
    snippet: str = ""
    resolved_file: str | None = None
    is_type_only: bool = False
    is_reexport: bool = False
    is_dynamic: bool = False


@dataclass
class RawExport:
    name: str
    local_name: str
    kind: str = "symbol"
    start_line: int = 0
    end_line: int = 0
    start_column: int = 0
    end_column: int = 0
    source_module: str | None = None
    source_name: str | None = None


@dataclass
class RawCall:
    caller_qualname: str | None
    target_expr: str
    receiver: str | None
    name: str
    start_line: int
    end_line: int
    start_column: int = 0
    end_column: int = 0
    snippet: str = ""
    args: list[str] = field(default_factory=list)
    keywords: list[str] = field(default_factory=list)
    assigned_to: str | None = None
    awaited: bool = False
    resolved_file: str | None = None
    resolved_line: int | None = None
    resolved_name: str | None = None
    is_new: bool = False
    origin: str = "static"


@dataclass
class RawRef:
    """A non-call reference: JSX use, inheritance, implements, test mention."""

    source_qualname: str | None
    target_name: str
    kind: str
    start_line: int
    end_line: int
    start_column: int = 0
    end_column: int = 0
    snippet: str = ""
    receiver: str | None = None
    target_file: str | None = None
    target_line: int | None = None


@dataclass
class RawRoute:
    framework: str
    method: str
    path: str
    handler_name: str | None
    start_line: int
    end_line: int
    start_column: int = 0
    end_column: int = 0
    snippet: str = ""
    properties: dict[str, Any] = field(default_factory=dict)
    confidence: float = 0.95
    origin: str = "static"


@dataclass
class RawAPIRequest:
    caller_qualname: str | None
    method: str
    url: str
    library: str
    start_line: int
    end_line: int
    start_column: int = 0
    end_column: int = 0
    snippet: str = ""


@dataclass
class RawDBOperation:
    caller_qualname: str | None
    operation: str  # read|write|unknown
    table: str
    model: str | None
    start_line: int
    end_line: int
    start_column: int = 0
    end_column: int = 0
    snippet: str = ""
    confidence: float = 0.7
    origin: str = "heuristic"


@dataclass
class RawAssignment:
    scope_qualname: str | None
    target: str
    value_name: str | None
    start_line: int
    is_call: bool = False
    call_name: str | None = None


@dataclass
class RawVariable:
    name: str
    qualname: str
    parent_qualname: str | None
    scope: str  # module|class|function
    start_line: int
    end_line: int
    start_column: int = 0
    end_column: int = 0
    annotation: str | None = None
    value_preview: str | None = None


@dataclass
class RawFile:
    path: str
    language: str
    content_hash: str
    line_count: int
    engine: str
    symbols: list[RawSymbol] = field(default_factory=list)
    variables: list[RawVariable] = field(default_factory=list)
    imports: list[RawImport] = field(default_factory=list)
    # `import("…")` expressions contribute bindings and call targets, but they
    # are not file-level dependency edges. Keeping them separate preserves the
    # existing graph shape while letting the resolver follow lazy imports.
    dynamic_imports: list[RawImport] = field(default_factory=list)
    exports: list[RawExport] = field(default_factory=list)
    calls: list[RawCall] = field(default_factory=list)
    refs: list[RawRef] = field(default_factory=list)
    routes: list[RawRoute] = field(default_factory=list)
    api_requests: list[RawAPIRequest] = field(default_factory=list)
    db_operations: list[RawDBOperation] = field(default_factory=list)
    assignments: list[RawAssignment] = field(default_factory=list)
    module_docstring: str | None = None
    has_jsx: bool = False
    is_test_file: bool = False
    errors: list[str] = field(default_factory=list)
    properties: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "RawFile":
        return cls(
            path=data["path"], language=data["language"], content_hash=data.get("content_hash", ""),
            line_count=data.get("line_count", 0), engine=data.get("engine", "cached"),
            symbols=[RawSymbol(**item) for item in data.get("symbols", [])],
            variables=[RawVariable(**item) for item in data.get("variables", [])],
            imports=[RawImport(**item) for item in data.get("imports", [])],
            dynamic_imports=[RawImport(**item) for item in data.get("dynamic_imports", [])],
            exports=[RawExport(**item) for item in data.get("exports", [])],
            calls=[RawCall(**item) for item in data.get("calls", [])],
            refs=[RawRef(**item) for item in data.get("refs", [])],
            routes=[RawRoute(**item) for item in data.get("routes", [])],
            api_requests=[RawAPIRequest(**item) for item in data.get("api_requests", [])],
            db_operations=[RawDBOperation(**item) for item in data.get("db_operations", [])],
            assignments=[RawAssignment(**item) for item in data.get("assignments", [])],
            module_docstring=data.get("module_docstring"),
            has_jsx=data.get("has_jsx", False),
            is_test_file=data.get("is_test_file", False),
            errors=data.get("errors", []),
            properties=data.get("properties", {}),
        )
