from __future__ import annotations

import hashlib
import json
import posixpath
import re
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import PurePosixPath
from typing import Any
from urllib.parse import urlparse

from ..config import ANALYSIS_VERSION
from ..security import redact_secrets
from .facts import RawCall, RawFile, RawImport, RawRef
from .scanner import ScanResult, ScannedFile

PYTHON_STDLIB = set(getattr(sys, "stdlib_module_names", set())) | {
    "builtins", "typing", "typing_extensions", "collections", "dataclasses", "os", "sys",
    "re", "json", "math", "time", "datetime", "pathlib", "asyncio", "enum", "functools",
    "itertools", "logging", "uuid", "random", "hashlib", "base64", "hmac", "secrets",
    "sqlite3", "urllib", "http", "socket", "ssl", "subprocess", "threading", "copy", "abc",
}
# Python builtins are callable without an import, so they are not project symbols
# and must never be counted as unresolved internal calls.
PYTHON_BUILTIN_FUNCTIONS = {
    "abs", "aiter", "all", "anext", "any", "ascii", "bin", "bool", "breakpoint", "bytearray",
    "bytes", "callable", "chr", "classmethod", "compile", "complex", "delattr", "dict", "dir",
    "divmod", "enumerate", "eval", "exec", "filter", "float", "format", "frozenset", "getattr",
    "globals", "hasattr", "hash", "help", "hex", "id", "input", "int", "isinstance", "issubclass",
    "iter", "len", "list", "locals", "map", "max", "memoryview", "min", "next", "object", "oct",
    "open", "ord", "pow", "print", "property", "range", "repr", "reversed", "round", "set",
    "setattr", "slice", "sorted", "staticmethod", "str", "sum", "super", "tuple", "type", "vars",
    "zip", "__import__",
    # Built-in exception types are classes, but calling them is not an internal call.
    "ArithmeticError", "AssertionError", "AttributeError", "BaseException", "ConnectionError",
    "EOFError", "Exception", "FileNotFoundError", "FloatingPointError", "ImportError",
    "IndentationError", "IndexError", "KeyError", "LookupError", "MemoryError", "NameError",
    "NotImplementedError", "OSError", "OverflowError", "PermissionError", "RecursionError",
    "RuntimeError", "StopIteration", "SyntaxError", "SystemExit", "TimeoutError", "TypeError",
    "UnicodeError", "ValueError", "ZeroDivisionError",
}
JS_BUILTINS = {
    "console", "Math", "JSON", "Object", "Array", "String", "Number", "Boolean", "Promise",
    "Date", "RegExp", "Error", "Set", "Map", "WeakMap", "WeakSet", "Symbol", "Reflect",
    "Intl", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent",
    "setTimeout", "setInterval", "clearTimeout", "clearInterval", "structuredClone",
    "fetch", "alert", "confirm", "prompt", "queueMicrotask", "requestAnimationFrame",
    "cancelAnimationFrame", "btoa", "atob", "AbortController", "URL", "URLSearchParams",
}
# Universal container/string/path methods. If one of these could not be resolved,
# it belongs to a stdlib object (dict/list/str/Path) rather than an internal
# symbol, so it is not an omitted internal edge.
UNIVERSAL_METHODS = {
    "items", "keys", "values", "get", "setdefault", "pop", "popitem", "update", "append",
    "extend", "insert", "remove", "discard", "add", "clear", "copy", "sort", "reverse",
    "count", "index", "split", "rsplit", "splitlines", "join", "strip", "lstrip", "rstrip",
    "startswith", "endswith", "replace", "lower", "upper", "casefold", "format", "encode",
    "decode", "read", "write", "read_text", "write_text", "read_bytes", "write_bytes",
    "close", "exists", "is_file", "is_dir", "mkdir", "resolve", "stat", "iterdir", "glob",
    "rglob", "as_posix", "relative_to", "with_suffix", "with_name", "joinpath", "unlink",
    "rename", "chmod", "expanduser", "absolute",
}
DATABASE_NODE_TYPES = {"Database"}
CONFIDENCE_VERIFIED = 0.99
CONFIDENCE_STATIC = 0.95
CONFIDENCE_HEURISTIC = 0.7


def _sid(prefix: str, *parts: Any) -> str:
    raw = "|".join(str(part) for part in parts)
    return prefix + hashlib.sha1(raw.encode("utf-8", errors="replace")).hexdigest()[:22]


def _clean_snippet(text: str, limit: int = 600) -> str:
    redacted, _count = redact_secrets(text)
    if len(redacted) > limit:
        redacted = redacted[:limit].rstrip() + "…"
    return redacted


def _first(text: str | None, limit: int = 240) -> str | None:
    if not text:
        return None
    value = " ".join(text.split())
    return value[:limit] if value else None


ANNOTATION_WRAPPERS = {"Optional", "Union", "Annotated", "Final", "ClassVar"}
ANNOTATION_COLLECTIONS = {
    "list", "List", "dict", "Dict", "set", "Set", "tuple", "Tuple", "frozenset",
    "FrozenSet", "Sequence", "MutableSequence", "Iterable", "Iterator", "Awaitable",
    "AsyncIterator", "Generator", "AsyncGenerator", "Mapping", "MutableMapping",
    "Callable", "Type", "type",
}


def _split_top_level(text: str, separator: str) -> list[str]:
    parts: list[str] = []
    depth = 0
    current = ""
    for char in text:
        if char in "[(":
            depth += 1
        elif char in "])":
            depth = max(0, depth - 1)
        if char == separator and depth == 0:
            parts.append(current.strip())
            current = ""
        else:
            current += char
    if current.strip():
        parts.append(current.strip())
    return [part for part in parts if part]


def _pkg_of_module(module: str, language: str) -> str | None:
    if not module:
        return None
    if module.startswith("."):
        return None
    if language in {"typescript", "tsx", "javascript"}:
        if module.startswith("@"):
            parts = module.split("/")
            return "/".join(parts[:2]) if len(parts) >= 2 else module
        return module.split("/")[0]
    return module.split(".")[0]


@dataclass
class GraphBuildResult:
    nodes: list[dict[str, Any]] = field(default_factory=list)
    edges: list[dict[str, Any]] = field(default_factory=list)
    evidence: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    stats: dict[str, Any] = field(default_factory=dict)
    capabilities: dict[str, Any] = field(default_factory=dict)
    unresolved: int = 0
    project_summary: str | None = None


class GraphBuilder:
    def __init__(self, project_id: str, scan: ScanResult, raw_files: list[RawFile], semantic: dict | None = None):
        self.project_id = project_id
        self.scan = scan
        self.raw_files = raw_files
        self.files = {raw.path: raw for raw in raw_files}
        self.semantic = semantic or {}
        self.scanned: dict[str, ScannedFile] = {item.rel_path: item for item in scan.files}
        self.nodes: dict[str, dict[str, Any]] = {}
        self.edges: dict[str, dict[str, Any]] = {}
        self.evidence: dict[str, dict[str, Any]] = {}
        self.warnings: list[str] = []
        self.project_node: str | None = None
        self.dir_nodes: dict[str, str] = {}
        self.file_nodes: dict[str, str] = {}
        self.symbol_nodes: dict[tuple[str, str], list[str]] = defaultdict(list)
        self.symbol_by_line: dict[tuple[str, int], list[str]] = defaultdict(list)
        self.variable_nodes: dict[tuple[str, str], list[str]] = defaultdict(list)
        self.class_methods: dict[str, dict[str, str]] = defaultdict(dict)
        self.import_bindings: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
        self.export_maps: dict[str, dict[str, str]] = defaultdict(dict)
        self.module_index: dict[str, list[str]] = defaultdict(list)
        self.libraries: dict[str, str] = {}
        self.database_nodes: dict[str, str] = {}
        self.route_nodes: list[dict[str, Any]] = []
        self.api_nodes: dict[str, str] = {}
        self.model_to_db: dict[str, str] = {}
        self.unresolved_count = 0
        self.ts_calls: dict[tuple[str, int, str], dict[str, Any]] = defaultdict(dict)
        self.ts_imports: dict[str, dict[int, str]] = defaultdict(dict)
        self._index_semantic()
        self._node_added = 0

    # =============================================================== utilities
    def _add_node(
        self, node_type: str, name: str, qualified_name: str, parent_id: str | None,
        file_path: str | None = None, language: str | None = None,
        start_line: int | None = None, end_line: int | None = None,
        start_column: int | None = None, end_column: int | None = None,
        properties: dict[str, Any] | None = None, description: str | None = None,
        confidence: float = 1.0, origin: str = "static", evidence: dict[str, Any] | None = None,
        source_hash: str | None = None,
    ) -> str:
        base = _sid("n_", self.project_id, node_type, file_path or "", qualified_name)
        node_id = base
        suffix = 1
        while node_id in self.nodes:
            # Same name in the same scope (property getter/setter, overloads). Keep both,
            # disambiguated by line number, never merged.
            node_id = _sid("n_", self.project_id, node_type, file_path or "", qualified_name, start_line or suffix)
            suffix += 1
            if suffix > 50:
                break
        record = {
            "id": node_id, "project_id": self.project_id, "type": node_type, "name": name,
            "qualified_name": qualified_name, "parent_id": parent_id, "file_path": file_path,
            "language": language, "start_line": start_line, "end_line": end_line,
            "start_column": start_column, "end_column": end_column,
            "properties": properties or {}, "metadata": {},
            "description": description, "confidence": confidence, "origin": origin,
            "source_hash": source_hash,
        }
        self.nodes[node_id] = record
        self._node_added += 1
        if evidence is not None:
            evidence["node_id"] = node_id
            self._store_evidence(evidence)
        return node_id

    def _add_evidence(
        self, kind: str, file_path: str | None, start_line: int | None, end_line: int | None,
        start_column: int | None = None, end_column: int | None = None, snippet: str | None = None,
        origin: str = "static", verified: bool = True, node_id: str | None = None,
        edge_id: str | None = None,
    ) -> str:
        snippet = _clean_snippet(snippet or "")
        record = {
            "id": _sid("ev_", self.project_id, kind, file_path or "", start_line or 0,
                       end_line or 0, node_id or "", edge_id or "", snippet[:80]),
            "project_id": self.project_id, "node_id": node_id, "edge_id": edge_id,
            "kind": kind, "file_path": file_path, "start_line": start_line,
            "end_line": end_line, "start_column": start_column, "end_column": end_column,
            "snippet": snippet or None, "origin": origin, "verified": verified,
        }
        existing = self.evidence.get(record["id"])
        if existing:
            if node_id and not existing.get("node_id"):
                existing["node_id"] = node_id
            if edge_id and not existing.get("edge_id"):
                existing["edge_id"] = edge_id
            return record["id"]
        self.evidence[record["id"]] = record
        return record["id"]

    def _store_evidence(self, record: dict[str, Any]) -> None:
        record = dict(record)
        record.setdefault("project_id", self.project_id)
        record.setdefault("id", _sid("ev_", self.project_id, record.get("kind"), record.get("file_path"),
                                     record.get("start_line"), record.get("end_line")))
        existing = self.evidence.get(record["id"])
        if existing:
            if record.get("node_id") and not existing.get("node_id"):
                existing["node_id"] = record["node_id"]
            if record.get("edge_id") and not existing.get("edge_id"):
                existing["edge_id"] = record["edge_id"]
            return
        self.evidence[record["id"]] = record

    def _add_edge(
        self, source_id: str, target_id: str, edge_type: str, label: str | None = None,
        evidence_ids: list[str] | None = None, confidence: float = 1.0,
        origin: str = "static", metadata: dict[str, Any] | None = None,
        direction: str = "forward",
    ) -> str | None:
        if source_id not in self.nodes or target_id not in self.nodes:
            self.warnings.append(f"Dropped {edge_type} edge with missing endpoint")
            return None
        if source_id == target_id and edge_type == "CONTAINS":
            return None
        key = _sid("e_", self.project_id, source_id, edge_type, target_id, label or "")
        existing = self.edges.get(key)
        if existing:
            for evidence_id in evidence_ids or []:
                if evidence_id not in existing["evidence_ids"]:
                    existing["evidence_ids"].append(evidence_id)
            existing["confidence"] = max(existing["confidence"], confidence)
            meta = existing.setdefault("metadata", {})
            incoming = metadata or {}
            for meta_key, value in incoming.items():
                if meta_key in {"call_sites", "ops", "references"} and isinstance(value, list):
                    current = meta.setdefault(meta_key, [])
                    for item in value:
                        if item not in current:
                            current.append(item)
                elif meta_key not in meta:
                    meta[meta_key] = value
            if origin in {"static", "static:typescript-compiler-api"}:
                existing["origin"] = origin
            # Attach evidence rows to the edge for reverse lookup.
            for evidence_id in evidence_ids or []:
                if evidence_id in self.evidence:
                    self.evidence[evidence_id]["edge_id"] = key
            return key
        record = {
            "id": key, "project_id": self.project_id, "source_id": source_id, "target_id": target_id,
            "type": edge_type, "direction": direction, "label": label,
            "evidence_ids": list(dict.fromkeys(evidence_ids or [])), "confidence": confidence,
            "origin": origin, "metadata": metadata or {},
        }
        self.edges[key] = record
        for evidence_id in evidence_ids or []:
            if evidence_id in self.evidence:
                self.evidence[evidence_id]["edge_id"] = key
        return key

    def _contains(self, parent_id: str | None, child_id: str, evidence_id: str | None = None) -> None:
        if parent_id:
            self._add_edge(parent_id, child_id, "CONTAINS", evidence_ids=[evidence_id] if evidence_id else [],
                           confidence=1.0, origin="structural", metadata={"hierarchy": True})

    # ================================================================== build
    def build(self) -> GraphBuildResult:
        self._build_hierarchy()
        self._build_symbols()
        self._build_python_modules()
        self._build_exports()
        self._resolve_imports()
        self._resolve_reexports()
        self._resolve_calls()
        self._resolve_refs()
        self._build_routes()
        self._resolve_databases()
        self._resolve_apis()
        self._resolve_tests()
        self._build_systems()
        self._finalize_descriptions()
        result = self._finalize()
        return result

    # -------------------------------------------------------------- hierarchy
    def _build_hierarchy(self) -> None:
        languages = Counter()
        analyzed = 0
        source_files = 0
        for file in self.scan.files:
            if file.is_source:
                languages[file.language] += 1
                analyzed += 1
            if file.is_source:
                source_files += 1
        frameworks = self.scan.frameworks
        summary = self._project_summary(languages, analyzed)
        project_props = {
            "root_path": self.scan.root,
            "name": PurePosixPath(self.scan.root.replace("\\", "/")).name,
            "languages": dict(languages),
            "frameworks": frameworks,
            "manifests": self.scan.manifests,
            "dependencies": self.scan.dependencies,
            "secrets_excluded": len(self.scan.secrets_excluded),
            "is_projection_root": True,
            "analysis_version": ANALYSIS_VERSION,
        }
        self.project_node = self._add_node(
            "Project", project_props["name"], "project", None,
            properties=project_props, description=summary, confidence=1.0, origin="static",
        )
        # Directories, shallowest first so parents exist.
        dir_paths: set[str] = set()
        for file in self.scan.files:
            parent = PurePosixPath(file.rel_path).parent.as_posix()
            while parent and parent != ".":
                dir_paths.add(parent)
                parent = PurePosixPath(parent).parent.as_posix()
        for directory in sorted(dir_paths, key=lambda item: (item.count("/"), item)):
            parent = PurePosixPath(directory).parent.as_posix()
            parent_id = self.project_node if parent == "." else self.dir_nodes.get(parent, self.project_node)
            dir_id = self._add_node(
                "Directory", PurePosixPath(directory).name, directory, parent_id,
                file_path=directory, properties={"path": directory}, confidence=1.0, origin="static",
                description=f"Folder at {directory}",
            )
            self.dir_nodes[directory] = dir_id
            self._contains(parent_id, dir_id)
        for file in self.scan.files:
            scanned = self.scanned.get(file.rel_path)
            if scanned is None:
                continue
            parent_dir = PurePosixPath(file.rel_path).parent.as_posix()
            parent_id = self.project_node if parent_dir == "." else self.dir_nodes.get(parent_dir, self.project_node)
            raw = self.files.get(file.rel_path)
            props = {
                "size": file.size,
                "language": file.language,
                "analyzed": bool(raw),
                "is_source": file.is_source,
                "is_config": file.is_config,
                "parse_status": "parsed" if raw and not raw.errors else ("failed" if raw else "not_analyzed"),
                "error": raw.errors[0] if raw and raw.errors else file.read_error,
                "line_count": raw.line_count if raw else None,
                "engine": raw.engine if raw else None,
                "is_test": raw.is_test_file if raw else False,
                "symbols": len(raw.symbols) if raw else 0,
                "imports": len(raw.imports) if raw else 0,
                "display_extension": PurePosixPath(file.rel_path).suffix,
            }
            if raw:
                f_count = sum(1 for symbol in raw.symbols if symbol.kind in {"Function", "Method", "Component", "Test"})
                c_count = sum(1 for symbol in raw.symbols if symbol.kind in {"Class", "Interface"})
                desc = f"{file.language.capitalize()} file"
                bits = []
                if f_count:
                    bits.append(f"{f_count} {'function' if f_count == 1 else 'functions'}")
                if c_count:
                    bits.append(f"{c_count} {'class/interface' if c_count == 1 else 'classes/interfaces'}")
                if raw.imports:
                    bits.append(f"{len(raw.imports)} imports")
                desc += " with " + ", ".join(bits) if bits else "."
            else:
                desc = f"{file.language.capitalize()} file (not deeply analyzed)."
            file_id = self._add_node(
                "File", PurePosixPath(file.rel_path).name, file.rel_path, parent_id,
                file_path=file.rel_path, language=file.language, properties=props,
                description=desc, confidence=1.0, origin="static",
                source_hash=raw.content_hash if raw else None,
            )
            self.file_nodes[file.rel_path] = file_id
            self._contains(parent_id, file_id)
        # Directory descriptions with real counts.
        for directory, dir_id in self.dir_nodes.items():
            files = [item for item in self.scan.files if item.rel_path.startswith(directory + "/")]
            code = sum(1 for item in files if item.is_source)
            self.nodes[dir_id]["description"] = f"Folder with {len(files)} files ({code} analyzed source files)."
            self.nodes[dir_id]["properties"].update({"file_count": len(files), "source_count": code})

    def _project_summary(self, languages: Counter, analyzed: int) -> str:
        parts = []
        if languages:
            lang_names = ", ".join(
                f"{name} ({count})" for name, count in languages.most_common(4)
            )
            parts.append(f"A project containing {analyzed} analyzed source file{'s' if analyzed != 1 else ''}: {lang_names}.")
        else:
            parts.append("No supported source files were found in this project.")
        if self.scan.frameworks:
            frameworks = ", ".join(item["name"] for item in self.scan.frameworks[:5])
            parts.append(f"Detected frameworks: {frameworks}.")
        if self.scan.dependencies:
            parts.append(f"{len(self.scan.dependencies)} declared dependencies were inventoried.")
        parts.append("All relationships below are derived from static source analysis, not from running the code.")
        return " ".join(parts)

    # ---------------------------------------------------------------- symbols
    def _build_symbols(self) -> None:
        for path, raw in self.files.items():
            file_id = self.file_nodes.get(path)
            if file_id is None:
                continue
            file_language = raw.language
            # Symbol pass 1: create nodes and remember keys so parents can be linked.
            for symbol in raw.symbols:
                parent_id = file_id
                if symbol.parent_qualname:
                    candidates = self.symbol_nodes.get((path, symbol.parent_qualname))
                    if candidates:
                        parent_id = candidates[0]
                node_props = {
                    "params": symbol.params,
                    "returns": symbol.returns,
                    "decorators": symbol.decorators,
                    "is_async": symbol.is_async,
                    "exported": symbol.exported,
                    **symbol.properties,
                }
                description = _symbol_description(symbol, raw.language)
                node_id = self._add_node(
                    symbol.kind, symbol.name, symbol.qualname, parent_id, file_path=path,
                    language=file_language, start_line=symbol.start_line, end_line=symbol.end_line,
                    start_column=symbol.start_column, end_column=symbol.end_column,
                    properties=node_props, description=description, confidence=1.0,
                    origin="static", source_hash=raw.content_hash,
                )
                evidence_id = self._add_evidence(
                    "declaration", path, symbol.start_line, symbol.end_line,
                    symbol.start_column, symbol.end_column,
                    snippet=_snippet_for(raw, symbol.start_line, symbol.end_line),
                    origin="static", verified=True, node_id=node_id,
                )
                self.symbol_nodes[(path, symbol.qualname)].append(node_id)
                self.symbol_by_line[(path, symbol.start_line)].append(node_id)
                if symbol.kind == "Class":
                    self.model_to_db.setdefault(symbol.name.lower(), node_id)
                self._contains(parent_id, node_id, evidence_id)
                if symbol.kind == "Class" and symbol.properties.get("orm_model"):
                    table = symbol.properties.get("table_name") or _snake(symbol.name)
                    db_id = self._ensure_database(table, model_class=symbol.qualname, fields=symbol.properties.get("fields", []),
                                                 confidence=0.8, origin="heuristic")
                    self.model_to_db.setdefault(symbol.name.lower(), db_id)
                    self.model_to_db.setdefault(table.lower(), db_id)
                    class_evidence = self._add_evidence(
                        "orm_mapping", path, symbol.start_line, symbol.end_line,
                        snippet=_snippet_for(raw, symbol.start_line, min(symbol.end_line, symbol.start_line + 4)),
                        origin="heuristic", verified=False, node_id=db_id,
                    )
                    self._add_edge(node_id, db_id, "USES", label="maps to table", evidence_ids=[class_evidence],
                                   confidence=0.8, origin="heuristic", metadata={"mapping": "orm_model"})
            # Variables (module level + class fields)
            for variable in raw.variables:
                if variable.name.startswith("__") and variable.name.endswith("__"):
                    continue
                parent_id = file_id
                if variable.parent_qualname:
                    candidates = self.symbol_nodes.get((path, variable.parent_qualname))
                    if candidates:
                        parent_id = candidates[0]
                    else:
                        continue
                description = (
                    f"Field on {variable.parent_qualname}."
                    if variable.scope == "class" else "Module-level variable."
                )
                node_id = self._add_node(
                    "Variable", variable.name, variable.qualname, parent_id, file_path=path,
                    language=file_language, start_line=variable.start_line, end_line=variable.end_line,
                    start_column=variable.start_column, end_column=variable.end_column,
                    properties={
                        "scope": variable.scope, "annotation": variable.annotation,
                        "value_preview": variable.value_preview,
                    },
                    description=description, confidence=1.0, origin="static", source_hash=raw.content_hash,
                )
                evidence_id = self._add_evidence(
                    "variable_declaration", path, variable.start_line, variable.end_line,
                    start_column=variable.start_column, end_column=variable.end_column,
                    snippet=_snippet_for(raw, variable.start_line, variable.end_line),
                    origin="static", verified=True, node_id=node_id,
                )
                self.variable_nodes[(path, variable.qualname)].append(node_id)
                self.symbol_by_line[(path, variable.start_line)].append(node_id)
                self._contains(parent_id, node_id, evidence_id)
            # Class method index
            for symbol in raw.symbols:
                if symbol.kind == "Method" and symbol.parent_qualname:
                    class_candidates = self.symbol_nodes.get((path, symbol.parent_qualname))
                    method_candidates = self.symbol_nodes.get((path, symbol.qualname))
                    if class_candidates and method_candidates:
                        self.class_methods[class_candidates[0]][symbol.name] = method_candidates[0]
            # Diagnostics become File properties, never graph edges.
            if raw.errors:
                self.nodes[file_id]["properties"]["analysis_errors"] = raw.errors[:5]

    # -------------------------------------------------------------- exports
    def _build_exports(self) -> None:
        for path, raw in self.files.items():
            exports = self.export_maps[path]
            # Local exports first.
            for item in raw.exports:
                if item.source_module:
                    continue
                candidates = (
                    self.symbol_nodes.get((path, item.local_name))
                    or self.variable_nodes.get((path, item.local_name))
                )
                if candidates:
                    exports[item.name] = candidates[0]
                else:
                    # Export of a name defined elsewhere in the same module (e.g. export {x})
                    by_name = self.symbol_nodes.get((path, item.local_name.split(".")[-1]))
                    if by_name:
                        exports[item.name] = by_name[0]
            # Fallback: top-level symbols readable by importers (Python marks these exported).
            if raw.language == "python":
                for symbol in raw.symbols:
                    if symbol.parent_qualname is None and symbol.exported:
                        cands = self.symbol_nodes.get((path, symbol.qualname))
                        if cands:
                            exports.setdefault(symbol.name, cands[0])
                for variable in raw.variables:
                    if variable.scope == "module":
                        cands = self.variable_nodes.get((path, variable.qualname))
                        if cands:
                            exports.setdefault(variable.name, cands[0])


    # --------------------------------------------------------- module index
    def _source_roots(self) -> list[str]:
        roots = [""]
        scan_paths = {file.rel_path for file in self.scan.files}
        direct = {path.split("/")[0] for path in scan_paths if "/" in path}
        for name in sorted(direct):
            if name in {"src", "backend", "server", "api", "app", "lib", "service", "services", "frontend"}:
                roots.append(name)
        if any(path.startswith("src/") for path in scan_paths):
            roots.append("src")
        ordered = []
        for root in roots:
            if root not in ordered:
                ordered.append(root)
        return ordered

    def _build_python_modules(self) -> None:
        roots = self._source_roots()
        for path, raw in self.files.items():
            if raw.language != "python":
                continue
            path_obj = PurePosixPath(path)
            for root in roots:
                prefix = f"{root}/" if root else ""
                if prefix and not path.startswith(prefix):
                    continue
                local = path[len(prefix):]
                if not local.endswith(".py"):
                    continue
                parts = list(PurePosixPath(local).with_suffix("").parts)
                if not parts:
                    continue
                if parts[-1] == "__init__":
                    parts = parts[:-1]
                if not parts:
                    continue
                module = ".".join(parts)
                self.module_index[module].append(path)
                # Also register each explicit source root mapping only when unique.
        for module, paths in list(self.module_index.items()):
            self.module_index[module] = list(dict.fromkeys(paths))

    def _python_package_candidates(self, path: str) -> list[tuple[str, list[str]]]:
        results = []
        for root in self._source_roots():
            prefix = f"{root}/" if root else ""
            if prefix and not path.startswith(prefix):
                continue
            local = path[len(prefix):]
            if not local.endswith(".py"):
                continue
            parts = list(PurePosixPath(local).with_suffix("").parts)
            is_init = parts and parts[-1] == "__init__"
            if is_init:
                parts = parts[:-1]
            else:
                parts = parts[:-1]
            if parts:
                results.append((root, parts))
        return results

    def _resolve_python_module_name(self, module: str, importer: str) -> str | None:
        candidates = self.module_index.get(module, [])
        if not candidates:
            return None
        if len(candidates) == 1:
            return candidates[0]
        # Prefer a module that lives under the same source root as the importer.
        importer_roots = {root for root, _parts in self._python_package_candidates(importer)}
        scored = []
        for candidate in candidates:
            roots = {root for root, _parts in self._python_package_candidates(candidate)}
            overlap = len(roots & importer_roots)
            scored.append((overlap, -len(candidate), candidate))
        scored.sort(reverse=True)
        return scored[0][2]

    def _resolve_python_relative(self, raw: RawFile, imp: RawImport) -> str | None:
        if imp.level <= 0:
            return None
        base_candidates = self._python_package_candidates(raw.path)
        for root, package_parts in base_candidates:
            # level 1 = current package, level 2 = parent package
            trim = imp.level - 1
            if trim > len(package_parts):
                continue
            base = package_parts[: len(package_parts) - trim] if trim else package_parts
            module_parts = list(base) + ([part for part in imp.module.split(".") if part] if imp.module else [])
            module = ".".join(module_parts)
            resolved = self._resolve_python_module_name(module, raw.path)
            if resolved:
                return resolved
        return None

    def _python_import_names(self, raw: RawFile, imp: RawImport, target_file: str | None) -> None:
        bindings = self.import_bindings[raw.path]
        for name in imp.names:
            imported = name.get("name") or ""
            alias = name.get("alias") or imported
            kind = name.get("kind") or "symbol"
            if imported == "*":
                bindings[alias] = {"kind": "star", "file": target_file}
                continue
            if kind == "module":
                module = imported
                if imp.module:
                    module = f"{imp.module}.{imported}" if imp.module else imported
                target = self._resolve_python_module_name(module, raw.path)
                bindings[alias.split(".")[0]] = {
                    "kind": "module", "module": module, "file": target, "local": alias,
                }
            else:
                bindings[alias] = {
                    "kind": "symbol", "name": imported, "file": target_file,
                    "module": (imp.module or ""), "local": alias,
                }

    # -------------------------------------------------------------- imports
    def _resolve_imports(self) -> None:
        for path, raw in self.files.items():
            file_id = self.file_nodes.get(path)
            if file_id is None:
                continue
            if raw.language == "python":
                self._resolve_python_imports(path, raw, file_id)
            else:
                self._resolve_js_imports(path, raw, file_id)

    def _resolve_python_imports(self, path: str, raw: RawFile, file_id: str) -> None:
        for imp in raw.imports:
            target_file = self._resolve_python_relative(raw, imp) if imp.level else None
            if imp.level == 0:
                module = imp.module
                if not module and imp.names:
                    module = imp.names[0].get("name", "")
                target_file = self._resolve_python_module_name(module, path) if module else None
                if target_file is None and imp.names:
                    for name in imp.names:
                        candidate = name.get("name")
                        if candidate and not candidate.startswith("*"):
                            target_file = self._resolve_python_module_name(candidate, path)
                            if target_file:
                                break
            evidence_id = self._add_evidence(
                "import", path, imp.start_line, imp.end_line, imp.start_column, imp.end_column,
                snippet=imp.snippet or _snippet_for(raw, imp.start_line, imp.end_line),
                origin="static", verified=True,
            )
            if target_file:
                target_id = self.file_nodes.get(target_file)
                if target_id:
                    imported_name = imp.module or (imp.names[0].get("name") if imp.names else "")
                    names = [item.get("name") for item in imp.names if item.get("name")]
                    self._add_edge(
                        file_id, target_id, "IMPORTS", label=imported_name or None,
                        evidence_ids=[evidence_id], confidence=CONFIDENCE_VERIFIED,
                        origin="static:python-ast",
                        metadata={"module": imported_name, "names": names, "relative_level": imp.level,
                                  "resolved_file": target_file},
                    )
                self._python_import_names(raw, imp, target_file)
                # `from pkg import submodule`
                for name in imp.names:
                    if name.get("kind") == "module" and imp.level == 0:
                        continue
                    submodule = f"{imp.module}.{name.get('name')}" if imp.module else name.get("name", "")
                    sub_file = self._resolve_python_module_name(submodule, path) if submodule and imp.level == 0 else None
                    if sub_file and sub_file != target_file:
                        sub_id = self.file_nodes.get(sub_file)
                        if sub_id:
                            self._add_edge(file_id, sub_id, "IMPORTS", label=submodule,
                                           evidence_ids=[evidence_id], confidence=CONFIDENCE_VERIFIED,
                                           origin="static:python-ast", metadata={"module": submodule})
                        self.import_bindings[path][name.get("alias", name.get("name"))] = {
                            "kind": "module", "module": submodule, "file": sub_file,
                        }
            else:
                first = imp.module.split(".")[0] if imp.module else (imp.names[0].get("name", "").split(".")[0] if imp.names else "")
                if imp.level:
                    self.warnings.append(f"Unresolved relative import in {path}:{imp.start_line} ({'.' * imp.level}{imp.module})")
                elif first:
                    is_stdlib = first in PYTHON_STDLIB
                    library_id = self._ensure_library(first, language="python", stdlib=is_stdlib)
                    self._add_edge(
                        file_id, library_id, "IMPORTS", label=imp.module or first,
                        evidence_ids=[evidence_id],
                        confidence=CONFIDENCE_VERIFIED if not is_stdlib else CONFIDENCE_STATIC,
                        origin="static:python-ast",
                        metadata={"module": imp.module or first, "external": True, "stdlib": is_stdlib},
                    )
                    # Bind every imported name, not just the first, so that calls to
                    # sibling imports (HTTPException, delete, ...) are recognized as
                    # external rather than counted as unresolved internal calls.
                    imported_names = imp.names or [{"name": first, "alias": first}]
                    for item in imported_names:
                        local = item.get("alias") or item.get("name") or first
                        self.import_bindings[path][local] = {
                            "kind": "external", "module": first,
                            "name": item.get("name") or first, "external": True,
                        }

    def _resolve_js_imports(self, path: str, raw: RawFile, file_id: str) -> None:
        semantic_imports = self.ts_imports.get(path, {})
        for imp in raw.imports:
            target_file = None
            if imp.resolved_file:
                target_file = _normalize_rel(imp.resolved_file)
            if target_file is None:
                resolved_hint = semantic_imports.get(imp.start_line)
                if resolved_hint:
                    target_file = _normalize_rel(resolved_hint)
            if target_file is None:
                target_file = self._resolve_js_module(path, imp.module)
            evidence_id = self._add_evidence(
                "import", path, imp.start_line, imp.end_line, imp.start_column, imp.end_column,
                snippet=imp.snippet or _snippet_for(raw, imp.start_line, imp.end_line),
                origin="static", verified=True,
            )
            if target_file and target_file in self.file_nodes:
                target_id = self.file_nodes[target_file]
                names = [item.get("name") for item in imp.names if item.get("name")]
                self._add_edge(
                    file_id, target_id, "IMPORTS", label=imp.module,
                    evidence_ids=[evidence_id], confidence=CONFIDENCE_VERIFIED,
                    origin="static:typescript-compiler-api" if imp.resolved_file or semantic_imports.get(imp.start_line) else "static:tree-sitter",
                    metadata={"module": imp.module, "names": names, "type_only": imp.is_type_only,
                              "reexport": imp.is_reexport, "resolved_file": target_file},
                )
                self._js_import_bindings(path, raw, imp, target_file)
            else:
                if imp.module.startswith((".", "/")):
                    self.warnings.append(f"Unresolved local import in {path}:{imp.start_line} ({imp.module})")
                    continue
                package = _pkg_of_module(imp.module, raw.language)
                if not package:
                    continue
                library_id = self._ensure_library(package, language=raw.language)
                self._add_edge(
                    file_id, library_id, "IMPORTS", label=imp.module,
                    evidence_ids=[evidence_id], confidence=CONFIDENCE_VERIFIED,
                    origin="static:tree-sitter",
                    metadata={"module": imp.module, "external": True, "type_only": imp.is_type_only},
                )
                self._js_import_bindings(path, raw, imp, None)

    def _js_import_bindings(self, path: str, raw: RawFile, imp: RawImport, target_file: str | None) -> None:
        bindings = self.import_bindings[path]
        external = target_file is None
        for name in imp.names:
            imported = name.get("name") or ""
            alias = name.get("alias") or imported
            kind = name.get("kind") or "named"
            if imported == "*" or kind == "namespace":
                bindings[alias] = {"kind": "namespace", "file": target_file, "module": imp.module,
                                   "external": external}
            elif kind == "default" or imported == "default":
                bindings[alias] = {"kind": "symbol", "name": "default", "file": target_file,
                                   "module": imp.module, "external": external}
            else:
                bindings[alias] = {"kind": "symbol", "name": imported, "file": target_file,
                                   "module": imp.module, "external": external}

    def _resolve_js_module(self, importer: str, specifier: str) -> str | None:
        if not specifier:
            return None
        importer_dir = PurePosixPath(importer).parent.as_posix()
        candidates: list[str] = []
        if specifier.startswith("."):
            base = posixpath.normpath(posixpath.join(importer_dir, specifier))
            candidates.append(base)
        else:
            alias = self._tsconfig_alias(specifier)
            if alias:
                candidates.append(alias)
            if not specifier.startswith("@"):
                candidates.append(specifier)
        extensions = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]
        indexes = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]
        for candidate in candidates:
            normalized = candidate.lstrip("./") if candidate.startswith("./") else candidate
            for ext in extensions:
                path = normalized + ext
                if path in self.file_nodes:
                    return path
            for index in indexes:
                path = posixpath.join(normalized, "index" + index)
                if path in self.file_nodes:
                    return path
        return None

    def _tsconfig_alias(self, specifier: str) -> str | None:
        config = self.scan.manifests.get("tsconfig") or {}
        paths = (config or {}).get("paths") if isinstance(config, dict) else None
        if not paths:
            return None
        base_url = (config.get("baseUrl") or "").strip("./")
        for pattern, targets in paths.items():
            if not isinstance(targets, list) or not targets:
                continue
            target_value = None
            if pattern.endswith("/*") and specifier.startswith(pattern[:-1]):
                suffix = specifier[len(pattern) - 1:]
                target_value = str(targets[0]).replace("*", suffix.lstrip("/"))
            elif pattern == specifier:
                target_value = str(targets[0])
            if target_value:
                value = target_value.lstrip("./")
                if base_url:
                    value = posixpath.normpath(posixpath.join(base_url, value))
                return value
        return None

    # ----------------------------------------------------------- re-exports
    def _resolve_reexports(self) -> None:
        for path, raw in self.files.items():
            for item in raw.exports:
                if not item.source_module:
                    continue
                target_file = self._resolve_python_module_name(item.source_module, path) if raw.language == "python" else self._resolve_js_module(path, item.source_module)
                if not target_file:
                    continue
                target_exports = self.export_maps.get(target_file, {})
                node_id = target_exports.get(item.source_name or "*")
                if node_id:
                    self.export_maps[path][item.name] = node_id
                elif (item.source_name or "") == "*":
                    for name, target_node in target_exports.items():
                        self.export_maps[path].setdefault(name, target_node)

    # --------------------------------------------------------------- calls
    def _index_semantic(self) -> None:
        for call in self.semantic.get("calls", []) or []:
            key = (call.get("file"), call.get("line"), call.get("name") or "")
            self.ts_calls[key] = call
        for path, info in (self.semantic.get("files") or {}).items():
            for imp in info.get("imports", []) or []:
                if imp.get("resolved"):
                    self.ts_imports[path][imp.get("line")] = imp["resolved"]

    def _node_for_target(self, target_file: str, target_line: int, target_name: str | None,
                         prefer_constructor: bool = False) -> str | None:
        if not target_file or not target_line:
            if target_file and target_name:
                return self._lookup_in_file(target_file, target_name)
            return None
        candidates = list(self.symbol_by_line.get((target_file, target_line), []))
        if not candidates:
            # LOCATION can differ by a line for variable declarations; search a small window.
            for delta in (1, -1, 2, -2):
                candidates.extend(self.symbol_by_line.get((target_file, target_line + delta), []))
        if not candidates and target_name:
            cands = self.symbol_nodes.get((target_file, target_name))
            if cands:
                candidates = list(cands)
        if prefer_constructor and candidates:
            for candidate in candidates:
                node = self.nodes[candidate]
                if node["type"] == "Class":
                    methods = self.class_methods.get(candidate, {})
                    ctor = methods.get("constructor") or methods.get("__init__")
                    if ctor:
                        return ctor
        candidates = [item for item in candidates if self.nodes[item]["type"] not in {"Variable"}]
        if not candidates:
            return None
        # Prefer executable declarations over classes when a line has several nodes.
        preference = {"Function": 0, "Method": 1, "Component": 2, "Test": 3, "Class": 4, "Interface": 5}
        candidates.sort(key=lambda item: preference.get(self.nodes[item]["type"], 9))
        return candidates[0]

    def _resolve_calls(self) -> None:
        for path, raw in self.files.items():
            file_id = self.file_nodes.get(path)
            if file_id is None:
                continue
            for call in raw.calls:
                source_id = self._source_for_caller(path, call.caller_qualname) or file_id
                target_id = None
                resolution = None
                if call.resolved_file:
                    target_file = _normalize_rel(call.resolved_file)
                    if call.resolved_line:
                        target_id = self._node_for_target(target_file, call.resolved_line, call.resolved_name, prefer_constructor=call.is_new)
                        resolution = "typescript-compiler-api"
                if target_id is None:
                    key = (path, call.start_line, call.name)
                    semantic = self.ts_calls.get(key)
                    if semantic:
                        target_id = self._node_for_target(_normalize_rel(semantic.get("target_file", "")),
                                                          int(semantic.get("target_line") or 0),
                                                          semantic.get("target_name"), prefer_constructor=call.is_new)
                        resolution = "typescript-compiler-api"
                if target_id is None:
                    target_id = self._resolve_call_fallback(path, raw, call, source_id)
                    resolution = "symbol-table"
                if target_id is None:
                    continue
                if target_id == source_id and call.caller_qualname is None and call.name == "":
                    continue
                evidence_id = self._add_evidence(
                    "call", path, call.start_line, call.end_line, call.start_column, call.end_column,
                    snippet=call.snippet or _snippet_for(raw, call.start_line, call.end_line),
                    origin="static", verified=True,
                )
                target_node = self.nodes[target_id]
                label = call.name
                self._add_edge(
                    source_id, target_id, "CALLS", label=label, evidence_ids=[evidence_id],
                    confidence=CONFIDENCE_VERIFIED if resolution == "typescript-compiler-api" else CONFIDENCE_STATIC,
                    origin="static:typescript-compiler-api" if resolution == "typescript-compiler-api" else "static:resolved",
                    metadata={
                        "call_sites": [{"line": call.start_line, "snippet": _clean_snippet(call.snippet, 200)}],
                        "receiver": call.receiver, "args": call.args[:12], "is_new": call.is_new,
                        "resolution": resolution,
                    },
                )
                # Data movement that is statically known from the call site.
                target_params = target_node.get("properties", {}).get("params") or []
                if target_params and call.args and target_node["type"] not in {"Class", "Database", "API", "Library"}:
                    mapping = []
                    for index, arg in enumerate(call.args[:8]):
                        if index < len(target_params) and isinstance(target_params[index], dict):
                            mapping.append({"parameter": target_params[index].get("name"), "argument": arg})
                    if mapping:
                        data_evidence = self._add_evidence(
                            "data_passing", path, call.start_line, call.end_line,
                            snippet=call.snippet or _snippet_for(raw, call.start_line, call.end_line),
                            origin="static", verified=True,
                        )
                        self._add_edge(
                            source_id, target_id, "PASSES_DATA_TO",
                            label=", ".join(f"{item['argument']} → {item['parameter']}" for item in mapping[:3]),
                            evidence_ids=[data_evidence], confidence=CONFIDENCE_STATIC,
                            origin="static:resolved",
                            metadata={"mapping": mapping, "call_line": call.start_line},
                        )
                if call.assigned_to and target_node["type"] not in {"Class", "Database", "API", "Library"}:
                    return_evidence = self._add_evidence(
                        "return_assignment", path, call.start_line, call.end_line,
                        snippet=call.snippet or _snippet_for(raw, call.start_line, call.end_line),
                        origin="static", verified=True,
                    )
                    self._add_edge(
                        target_id, source_id, "RETURNS_TO", label=call.assigned_to,
                        evidence_ids=[return_evidence], confidence=CONFIDENCE_STATIC,
                        origin="static:resolved",
                        metadata={"assigned_to": call.assigned_to, "call_line": call.start_line},
                    )

    def _source_for_caller(self, path: str, caller_qualname: str | None) -> str | None:
        if not caller_qualname:
            return None
        candidates = self.symbol_nodes.get((path, caller_qualname))
        if candidates:
            return candidates[0]
        # Route handler qualnames are synthesized and may include path characters.
        for (sym_path, qualname), ids in self.symbol_nodes.items():
            if sym_path == path and qualname.endswith(caller_qualname):
                return ids[0]
        return None

    def _resolve_call_fallback(self, path: str, raw: RawFile, call: RawCall, source_id: str) -> str | None:
        name = call.name
        if not name:
            return None
        builtin = name in (PYTHON_STDLIB if raw.language == "python" else JS_BUILTINS)
        if builtin and not call.receiver:
            return None
        receiver = call.receiver
        caller_node = self.nodes.get(source_id, {})
        caller_class = caller_node.get("properties", {}).get("class")
        # Constructor: Foo() maps to Class or its constructor.
        if call.is_new or (raw.language == "python" and not receiver and name[:1].isupper()):
            candidate = self._lookup_name(path, name, call.caller_qualname)
            if candidate and self.nodes[candidate]["type"] == "Class":
                return self._constructor_of(candidate)
            if call.is_new:
                return candidate
        if receiver:
            receiver = receiver.strip()
            if receiver in {"self", "cls", "this"}:
                class_id = self._class_of_caller(path, call.caller_qualname)
                if class_id:
                    method = self._find_method(class_id, name)
                    if method:
                        return method
                return None
            if receiver == "super":
                class_id = self._class_of_caller(path, call.caller_qualname)
                if class_id:
                    for base in self._base_class_ids(class_id):
                        method = self._find_method(base, name)
                        if method:
                            return method
                return None
            # Module/namespace alias: models.User, api.getUser
            root = receiver.split(".")[0]
            binding = self.import_bindings.get(path, {}).get(root)
            target_file = None
            if binding:
                target_file = binding.get("file")
                if binding.get("kind") == "module":
                    module = binding.get("module") or ""
                    if "." in receiver:
                        module = f"{module}.{receiver.split('.', 1)[1]}" if module else receiver
                        target_file = self._resolve_python_module_name(module, path) or target_file
            if target_file:
                if "." in receiver:
                    symbol_name = name
                    target_id = self._lookup_in_file(target_file, symbol_name)
                    if target_id:
                        return self._constructor_of(target_id) if call.is_new and self.nodes[target_id]["type"] == "Class" else target_id
                # method on a class exported by namespace
                target_id = self._lookup_in_file(target_file, name)
                if target_id:
                    return target_id
            # imported class instance / local variable type inference
            variable_class = self._infer_variable_class(raw, call.caller_qualname, receiver)
            if variable_class:
                method = self._find_method(variable_class, name)
                if method:
                    return method
            # base class name directly
            class_candidate = self._lookup_name(path, root, call.caller_qualname)
            if class_candidate and self.nodes[class_candidate]["type"] == "Class":
                method = self._find_method(class_candidate, name)
                if method:
                    return method
                if call.is_new:
                    return self._constructor_of(class_candidate)
            # imported symbol may be a class alias
            binding = self.import_bindings.get(path, {}).get(root)
            if binding and binding.get("kind") == "symbol" and binding.get("file"):
                node = self._lookup_in_file(binding["file"], binding.get("name") or root)
                if node and self.nodes[node]["type"] == "Class":
                    method = self._find_method(node, name)
                    if method:
                        return method
            if receiver[:1].isupper():
                class_candidate = self._lookup_name(path, receiver, call.caller_qualname)
                if class_candidate:
                    method = self._find_method(class_candidate, name)
                    if method:
                        return method
            self._record_unresolved(raw, source_id, call, "dynamic receiver or unresolved member")
            return None
        # plain call
        candidate = self._lookup_name(path, name, call.caller_qualname)
        if candidate:
            if self.nodes[candidate]["type"] == "Class":
                return self._constructor_of(candidate)
            return candidate
        # star import fallback
        bindings = self.import_bindings.get(path, {})
        for binding in bindings.values():
            if binding.get("kind") == "star" and binding.get("file"):
                target = self._lookup_in_file(binding["file"], name)
                if target:
                    return target
        if builtin:
            return None
        self._record_unresolved(raw, source_id, call, "no matching local, imported, or inherited symbol")
        return None

    def _lookup_name(self, path: str, name: str, caller_qualname: str | None, seen: set[str] | None = None) -> str | None:
        seen = seen or set()
        # Nested function in caller
        if caller_qualname:
            nested_ids = self.symbol_nodes.get((path, f"{caller_qualname}.{name}"))
            if nested_ids:
                return nested_ids[0]
            parent = caller_qualname.rsplit(".", 1)[0]
            if parent and parent != caller_qualname:
                found = self._lookup_name(path, name, parent, seen)
                if found:
                    return found
        binding = self.import_bindings.get(path, {}).get(name)
        if binding:
            if binding.get("kind") == "symbol" and binding.get("file"):
                node = self._lookup_in_file(binding["file"], binding.get("name") or name)
                if node:
                    return node
            if binding.get("kind") == "namespace" and binding.get("file"):
                return self.file_nodes.get(binding["file"])
            if binding.get("kind") == "module" and binding.get("file"):
                return self.file_nodes.get(binding["file"])
        candidates = self.symbol_nodes.get((path, name))
        if candidates:
            return candidates[0]
        return None

    def _lookup_in_file(self, path: str, name: str, seen: set[str] | None = None) -> str | None:
        seen = seen or set()
        key = f"{path}:{name}"
        if key in seen:
            return None
        seen.add(key)
        exported = self.export_maps.get(path, {}).get(name)
        if exported:
            return exported
        candidates = self.symbol_nodes.get((path, name))
        if candidates:
            return candidates[0]
        exports = self.export_maps.get(path, {})
        if name == "default" or name not in exports:
            candidates = self.symbol_nodes.get((path, name))
            if candidates:
                return candidates[0]
        # Re-exported through a barrel: names are in export map already.
        return None

    def _class_of_caller(self, path: str, caller_qualname: str | None) -> str | None:
        if not caller_qualname:
            return None
        parts = caller_qualname.split(".")
        for index in range(len(parts) - 1, 0, -1):
            candidate_qual = ".".join(parts[:index])
            candidates = self.symbol_nodes.get((path, candidate_qual))
            if candidates and self.nodes[candidates[0]]["type"] == "Class":
                return candidates[0]
        node = self.nodes.get(self._source_for_caller(path, caller_qualname) or "", {})
        class_name = node.get("properties", {}).get("class")
        if class_name:
            candidates = self.symbol_nodes.get((path, class_name))
            if candidates:
                return candidates[0]
        return None

    def _find_method(self, class_id: str, name: str, seen: set[str] | None = None) -> str | None:
        seen = seen or set()
        if class_id in seen:
            return None
        seen.add(class_id)
        method = self.class_methods.get(class_id, {}).get(name)
        if method:
            return method
        for base in self._base_class_ids(class_id):
            found = self._find_method(base, name, seen)
            if found:
                return found
        return None

    def _base_class_ids(self, class_id: str) -> list[str]:
        result = []
        for edge in self.edges.values():
            if edge["type"] == "EXTENDS" and edge["source_id"] == class_id:
                result.append(edge["target_id"])
        node = self.nodes.get(class_id, {})
        for base in node.get("properties", {}).get("bases", []) or []:
            simple = str(base).split(".")[-1]
            path = node.get("file_path") or ""
            candidate = self._lookup_name(path, simple, None)
            if candidate and candidate not in result:
                result.append(candidate)
        return result

    def _constructor_of(self, class_id: str) -> str:
        methods = self.class_methods.get(class_id, {})
        return methods.get("constructor") or methods.get("__init__") or class_id

    def _annotation_type_names(self, annotation: str | None) -> list[str]:
        """Extract the concrete instance type names from a Python annotation.

        Handles forward references, unions, and common wrappers such as
        ``Optional[TaskService]`` or ``TaskService | None``. Collection types
        (``list[TaskService]``) intentionally yield nothing because the receiver
        is the collection, not the element type.
        """
        if not annotation:
            return []
        text = annotation.strip().strip('"').strip("'").strip()
        if not text:
            return []
        union_parts = _split_top_level(text, "|")
        if len(union_parts) > 1:
            names: list[str] = []
            for part in union_parts:
                names.extend(self._annotation_type_names(part))
            return names
        match = re.match(r"^([A-Za-z_][\w.]*)\[(.*)\]$", text, re.S)
        if match:
            wrapper = match.group(1).split(".")[-1]
            inner = match.group(2)
            if wrapper in ANNOTATION_WRAPPERS:
                names = []
                for part in _split_top_level(inner, ","):
                    names.extend(self._annotation_type_names(part))
                return names
            return []
        if text.lower() in {"none", "any", "object", "self"}:
            return []
        if re.match(r"^[A-Za-z_][\w.]*$", text):
            return [text]
        return []

    def _resolve_type_reference(self, path: str, caller: str | None, type_name: str) -> str | None:
        """Resolve an annotated type name to a project class node, if known."""
        parts = [part for part in type_name.split(".") if part]
        if not parts:
            return None
        binding = self.import_bindings.get(path, {}).get(parts[0])
        if binding:
            if binding.get("kind") == "symbol" and binding.get("file"):
                node = self._lookup_in_file(binding["file"], binding.get("name") or parts[-1])
                if node and self.nodes[node]["type"] == "Class":
                    return node
            if binding.get("kind") == "module" and binding.get("file") and len(parts) > 1:
                module = binding.get("module") or ""
                target_file = binding.get("file")
                for part in parts[1:-1]:
                    module = f"{module}.{part}" if module else part
                    target_file = self._resolve_python_module_name(module, path) or target_file
                node = self._lookup_in_file(target_file or "", parts[-1])
                if node and self.nodes[node]["type"] == "Class":
                    return node
        node = self._lookup_name(path, parts[-1], caller)
        if node and self.nodes[node]["type"] == "Class":
            return node
        return None

    def _class_from_parameter(self, raw: RawFile, scope_qualname: str | None, param_name: str) -> str | None:
        """Infer a parameter's class from its type annotation."""
        if not scope_qualname or not param_name:
            return None
        candidates = self.symbol_nodes.get((raw.path, scope_qualname))
        if not candidates:
            return None
        params = self.nodes.get(candidates[0], {}).get("properties", {}).get("params") or []
        for param in params:
            if not isinstance(param, dict):
                continue
            if str(param.get("name") or "").lstrip("*") != param_name:
                continue
            for type_name in self._annotation_type_names(param.get("annotation")):
                resolved = self._resolve_type_reference(raw.path, scope_qualname, type_name)
                if resolved:
                    return resolved
        return None

    def _infer_direct_class(self, raw: RawFile, caller: str | None, name: str) -> str | None:
        """Infer a single identifier's class from assignments and annotations."""
        # Local assignments in the calling scope: `service = TaskService(...)`.
        for assignment in raw.assignments:
            if assignment.scope_qualname is not None and assignment.scope_qualname != caller and not (
                caller and assignment.scope_qualname and caller.startswith(assignment.scope_qualname)
            ):
                continue
            if assignment.target not in {name}:
                continue
            value = assignment.call_name or assignment.value_name
            if not value:
                continue
            class_name = value.split(".")[-1].split("(")[0].strip()
            candidate = self._lookup_name(raw.path, class_name, caller)
            if candidate and self.nodes[candidate]["type"] == "Class":
                return candidate
        # Parameter annotations: `service: TaskService`.
        return self._class_from_parameter(raw, caller, name)

    def _class_of_attribute(self, class_id: str, attr: str) -> str | None:
        """Resolve `self.attr` / `cls.attr` to a project class when statically known."""
        class_node = self.nodes.get(class_id)
        if not class_node:
            return None
        path = class_node.get("file_path") or ""
        # Class-level annotated fields: `repository: TaskRepository`.
        for field_value in class_node.get("properties", {}).get("fields", []) or []:
            if not isinstance(field_value, dict) or field_value.get("name") != attr:
                continue
            for type_name in self._annotation_type_names(field_value.get("type")):
                resolved = self._resolve_type_reference(path, class_node.get("qualified_name"), type_name)
                if resolved:
                    return resolved
        raw = self.files.get(path)
        if raw is None:
            return None
        for assignment in raw.assignments:
            if assignment.target not in {f"self.{attr}", f"this.{attr}", attr}:
                continue
            # Only accept assignments made inside this class's own methods.
            if self._class_of_caller(path, assignment.scope_qualname) != class_id:
                continue
            if assignment.call_name:
                class_name = assignment.call_name.split(".")[-1].split("(")[0].strip()
                candidate = self._lookup_name(path, class_name, assignment.scope_qualname)
                if candidate and self.nodes[candidate]["type"] == "Class":
                    return candidate
            if assignment.value_name:
                inferred = self._class_from_parameter(raw, assignment.scope_qualname, assignment.value_name)
                if inferred:
                    return inferred
        return None

    def _infer_variable_class(self, raw: RawFile, caller: str | None, receiver: str) -> str | None:
        receiver = (receiver or "").strip()
        if not receiver:
            return None
        # `self.repository.task` chains: start from the owning class.
        if receiver.startswith(("self.", "this.")):
            current = self._class_of_caller(raw.path, caller)
            if not current:
                return None
            for attr in receiver.split(".")[1:]:
                current = self._class_of_attribute(current, attr)
                if not current:
                    return None
            return current
        # `service.repository` chains: resolve the root, then follow attributes.
        if "." in receiver:
            parts = receiver.split(".")
            current = self._infer_direct_class(raw, caller, parts[0])
            for attr in parts[1:]:
                if not current:
                    return None
                current = self._class_of_attribute(current, attr)
            return current
        return self._infer_direct_class(raw, caller, receiver)

    def _record_unresolved(self, raw: RawFile, source_id: str, call: RawCall, reason: str) -> None:
        name = call.name or ""
        builtins = PYTHON_STDLIB if raw.language == "python" else JS_BUILTINS
        builtin_functions = PYTHON_BUILTIN_FUNCTIONS if raw.language == "python" else JS_BUILTINS
        noise_members = {
            "map", "filter", "forEach", "reduce", "then", "catch", "finally", "json", "text",
            "push", "pop", "shift", "unshift", "splice", "slice", "split", "join", "toString",
            "valueOf", "has", "get", "set", "add", "delete", "clear", "keys", "values", "entries",
            "includes", "indexOf", "lastIndexOf", "find", "findIndex", "some", "every", "flat",
            "flatMap", "sort", "reverse", "concat", "replace", "replaceAll", "match", "exec",
            "test", "search", "trim", "trimStart", "trimEnd", "padStart", "padEnd", "startsWith",
            "endsWith", "substring", "charAt", "charCodeAt", "toLowerCase", "toUpperCase",
            "toFixed", "toPrecision", "toLocaleString", "append", "prepend", "remove", "write",
            "read", "close", "bind", "call", "apply", "log", "warn", "error", "info", "debug",
            "addEventListener", "removeEventListener", "querySelector", "querySelectorAll",
            "getElementById", "createElement", "setAttribute", "getAttribute", "focus", "blur",
            "preventDefault", "stopPropagation", "resolve", "reject", "all", "race", "from",
            "isArray", "assign", "freeze", "stringify", "parse", "min", "max", "floor", "ceil",
            "round", "abs", "pow", "sqrt", "random", "now", "format", "encode", "decode",
        }
        if not name:
            return
        if not call.receiver and (name in builtins or name in builtin_functions):
            return
        if not call.receiver:
            binding = self.import_bindings.get(raw.path, {}).get(name)
            if binding and binding.get("external"):
                return
        if call.receiver:
            root = call.receiver.split(".")[0]
            if root in builtins or root in {
                "window", "document", "navigator", "location", "history", "localStorage",
                "sessionStorage", "process", "module", "exports", "React", "Math", "JSON",
                "Object", "Array", "Promise", "String", "Number", "Boolean", "Date", "RegExp",
                "Set", "Map", "WeakMap", "WeakSet", "Error", "Intl", "URL", "URLSearchParams",
                "Buffer", "crypto", "performance", "console", "os", "sys", "ctx",
            }:
                return
            binding = self.import_bindings.get(raw.path, {}).get(root)
            if binding and (binding.get("kind") == "external" or binding.get("external")):
                return
            if name in UNIVERSAL_METHODS:
                return
            if name in noise_members and not (root in {"self", "this", "cls"} or root[:1].isupper()):
                return
            if not (
                root in {"self", "this", "cls", "super"}
                or root[:1].isupper()
                or binding is not None
                or self.variable_nodes.get((raw.path, root))
            ):
                return
        self.unresolved_count += 1
        node = self.nodes.get(source_id)
        if node is None:
            return
        unresolved = node["properties"].setdefault("unresolved_calls", [])
        if len(unresolved) >= 40:
            return
        entry = {
            "expression": call.target_expr or call.name,
            "line": call.start_line,
            "reason": reason,
            "receiver": call.receiver,
        }
        if entry not in unresolved:
            unresolved.append(entry)

    # ---------------------------------------------------------------- refs
    def _resolve_refs(self) -> None:
        for path, raw in self.files.items():
            file_id = self.file_nodes.get(path)
            if file_id is None:
                continue
            candidate_map: dict[int, dict[str, Any]] = {}
            if raw.language != "python":
                for item in self.semantic.get("jsx", []) or []:
                    if item.get("file") == path:
                        candidate_map[item.get("line", 0)] = item
            for ref in raw.refs:
                source_id = self._source_for_caller(path, ref.source_qualname) or file_id
                target_id = None
                target_file = ref.target_file or (candidate_map.get(ref.start_line, {}) or {}).get("target_file")
                target_line = ref.target_line or (candidate_map.get(ref.start_line, {}) or {}).get("target_line")
                if target_file and target_line:
                    target_id = self._node_for_target(_normalize_rel(target_file), int(target_line), ref.target_name)
                if target_id is None:
                    binding = self.import_bindings.get(path, {}).get(ref.target_name)
                    if binding:
                        target_id = self._lookup_in_file(binding.get("file") or "", binding.get("name") or ref.target_name)
                    if target_id is None:
                        target_id = self._lookup_name(path, ref.target_name, ref.source_qualname)
                if target_id is None:
                    continue
                if ref.kind == "extends":
                    edge_type = "EXTENDS"
                elif ref.kind == "implements":
                    edge_type = "IMPLEMENTS"
                elif ref.kind == "jsx":
                    edge_type = "USES"
                else:
                    continue
                evidence_id = self._add_evidence(
                    "reference", path, ref.start_line, ref.end_line, ref.start_column, ref.end_column,
                    snippet=ref.snippet or _snippet_for(raw, ref.start_line, ref.end_line),
                    origin="static", verified=bool(target_file),
                )
                self._add_edge(
                    source_id, target_id, edge_type,
                    label="renders" if ref.kind == "jsx" else ref.target_name,
                    evidence_ids=[evidence_id],
                    confidence=CONFIDENCE_VERIFIED if target_file else CONFIDENCE_STATIC,
                    origin="static:typescript-compiler-api" if target_file else "static:resolved",
                    metadata={"reference": ref.kind, "target": ref.target_name},
                )

    # -------------------------------------------------------------- routes
    def _build_routes(self) -> None:
        for path, raw in self.files.items():
            file_id = self.file_nodes.get(path)
            if file_id is None:
                continue
            for route in raw.routes:
                display_path = route.path or "/"
                qualified = f"route:{route.method} {display_path}"
                handler_id = None
                if route.handler_name:
                    handler_id = (
                        self._source_for_caller(path, route.handler_name)
                        or self._lookup_name(path, route.handler_name, None)
                        or self._lookup_in_file(path, route.handler_name)
                    )
                evidence_id = self._add_evidence(
                    "route_declaration", path, route.start_line, route.end_line,
                    route.start_column, route.end_column,
                    snippet=route.snippet or _snippet_for(raw, route.start_line, route.end_line),
                    origin=route.origin, verified=route.confidence >= 0.9, node_id=None,
                )
                route_id = self._add_node(
                    "Route", f"{route.method} {display_path}", qualified, file_id, file_path=path,
                    language=raw.language, start_line=route.start_line, end_line=route.end_line,
                    start_column=route.start_column, end_column=route.end_column,
                    properties={
                        "method": route.method, "path": display_path, "framework": route.framework,
                        "handler": self.nodes[handler_id]["name"] if handler_id else None,
                        "handler_id": handler_id, **route.properties,
                    },
                    description=f"{route.framework} endpoint: {route.method} {display_path}." + (
                        f" Handled by {self.nodes[handler_id]['name']}." if handler_id else ""
                    ),
                    confidence=route.confidence, origin=route.origin,
                    source_hash=raw.content_hash,
                )
                self.evidence[evidence_id]["node_id"] = route_id
                self._contains(file_id, route_id, evidence_id)
                if handler_id:
                    self._add_edge(route_id, handler_id, "HANDLES", label=display_path,
                                   evidence_ids=[evidence_id], confidence=route.confidence,
                                   origin=route.origin, metadata={"method": route.method})
                self.route_nodes.append({"id": route_id, "method": route.method, "path": display_path,
                                         "file": path, "framework": route.framework})

    # ------------------------------------------------------------ databases
    def _ensure_database(self, table: str, model_class: str | None = None,
                         fields: list[dict[str, Any]] | None = None,
                         confidence: float = 0.7, origin: str = "heuristic") -> str:
        key = (model_class or table).lower()
        if key in self.database_nodes:
            existing = self.nodes[self.database_nodes[key]]
            if fields and not existing["properties"].get("fields"):
                existing["properties"]["fields"] = fields
            if model_class and not existing["properties"].get("model_class"):
                existing["properties"]["model_class"] = model_class
            return self.database_nodes[key]
        db_key = table.lower()
        if db_key in self.database_nodes:
            return self.database_nodes[db_key]
        node_id = self._add_node(
            "Database", table, f"db:{table}", self.project_node, properties={
                "table": table, "model_class": model_class, "fields": fields or [],
                "inferred": origin != "static", "read_ops": 0, "write_ops": 0,
            },
            description=f"Data table or model '{table}'." + (f" Mapped from {model_class}." if model_class else ""),
            confidence=confidence, origin=origin,
        )
        self.database_nodes[key] = node_id
        self.database_nodes[db_key] = node_id
        if model_class:
            self.database_nodes[model_class.split(".")[-1].lower()] = node_id
        return node_id

    def _resolve_databases(self) -> None:
        for path, raw in self.files.items():
            for op in raw.db_operations:
                table = op.table
                if not table:
                    continue
                source_id = self._source_for_caller(path, op.caller_qualname) or self.file_nodes.get(path)
                if not source_id:
                    continue
                db_id = self._ensure_database(table, model_class=op.model,
                                              confidence=op.confidence, origin=op.origin)
                node = self.nodes[db_id]
                if op.operation == "read":
                    node["properties"]["read_ops"] = int(node["properties"].get("read_ops", 0)) + 1
                    edge_type = "READS_FROM"
                else:
                    node["properties"]["write_ops"] = int(node["properties"].get("write_ops", 0)) + 1
                    edge_type = "WRITES_TO"
                evidence_id = self._add_evidence(
                    f"db_{op.operation}", path, op.start_line, op.end_line,
                    op.start_column, op.end_column,
                    snippet=op.snippet or _snippet_for(raw, op.start_line, op.end_line),
                    origin=op.origin, verified=op.confidence >= 0.9,
                )
                self._add_edge(
                    source_id, db_id, edge_type, label=table, evidence_ids=[evidence_id],
                    confidence=op.confidence, origin=op.origin,
                    metadata={"operation": op.operation, "table": table, "model": op.model,
                              "statically_detected": True},
                )

    # ----------------------------------------------------------------- APIs
    def _resolve_apis(self) -> None:
        for path, raw in self.files.items():
            for request in raw.api_requests:
                source_id = self._source_for_caller(path, request.caller_qualname) or self.file_nodes.get(path)
                if not source_id:
                    continue
                evidence_id = self._add_evidence(
                    "api_request", path, request.start_line, request.end_line,
                    request.start_column, request.end_column,
                    snippet=request.snippet or _snippet_for(raw, request.start_line, request.end_line),
                    origin="static", verified=True,
                )
                url = request.url
                if url.startswith("/"):
                    route_target = self._match_route(request.method, url)
                    if route_target:
                        self._add_edge(
                            source_id, route_target, "REQUESTS",
                            label=f"{request.method} {url}", evidence_ids=[evidence_id],
                            confidence=0.85, origin="static:path-match",
                            metadata={"url": url, "method": request.method, "library": request.library,
                                      "local_route_match": True},
                        )
                        continue
                    continue
                parsed = urlparse(url.replace("${", "{").replace("}", "}"))
                if not parsed.scheme or not parsed.netloc:
                    continue
                host = parsed.netloc
                route_path = parsed.path or "/"
                key = _sid("api", request.method, host, route_path)
                api_id = self.api_nodes.get(key)
                if api_id is None:
                    api_id = self._add_node(
                        "API", f"{request.method} {host}{route_path}", f"api:{request.method} {host}{route_path}",
                        self.project_node, properties={
                            "method": request.method, "host": host, "path": route_path,
                            "url": f"{parsed.scheme}://{host}{route_path}", "external": True,
                            "provider": guess_provider(host), "call_count": 0,
                        },
                        description=f"External API endpoint {request.method} {host}{route_path}.",
                        confidence=0.9, origin="heuristic",
                    )
                    self.api_nodes[key] = api_id
                self.nodes[api_id]["properties"]["call_count"] = int(self.nodes[api_id]["properties"].get("call_count", 0)) + 1
                self._add_edge(
                    source_id, api_id, "REQUESTS", label=f"{request.method} {host}",
                    evidence_ids=[evidence_id], confidence=0.95, origin="static",
                    metadata={"url": url, "method": request.method, "library": request.library,
                              "external": True},
                )

    def _match_route(self, method: str, url: str) -> str | None:
        path = url.split("?")[0]
        best = None
        for route in self.route_nodes:
            method_match = route["method"] == method or route["method"] in {"ALL", "ANY", "PAGE"}
            if not method_match:
                continue
            pattern = re.sub(r"\{[^}]+\}|:[A-Za-z_][\w]*|<[^>]+>", "[^/]+", route["path"])
            try:
                if re.fullmatch(pattern, path):
                    best = route["id"]
                    if route["path"] == path:
                        return best
            except re.error:
                continue
        return best

    # ----------------------------------------------------------------- tests
    def _resolve_tests(self) -> None:
        for path, raw in self.files.items():
            if not raw.is_test_file:
                continue
            test_functions = [symbol for symbol in raw.symbols if symbol.kind == "Test"]
            test_ids = []
            for symbol in test_functions:
                ids = self.symbol_nodes.get((path, symbol.qualname))
                if ids:
                    test_ids.append(ids[0])
            for test_id in test_ids:
                for edge in list(self.edges.values()):
                    if edge["type"] == "CALLS" and edge["source_id"] == test_id:
                        target = self.nodes[edge["target_id"]]
                        if target["type"] in {"Function", "Method", "Component", "Class", "Route"}:
                            self._add_edge(
                                test_id, target["id"], "TESTS", label=target["name"],
                                evidence_ids=edge["evidence_ids"][:2], confidence=0.9,
                                origin="static:call-graph",
                                metadata={"derived_from": "CALLS", "verified_by_source": True},
                            )

    # -------------------------------------------------------------- systems
    def _build_systems(self) -> None:
        if not self.project_node:
            return
        library_category: dict[str, str] = {}
        for package, node_id in self.libraries.items():
            category = self.nodes[node_id].get("properties", {}).get("category")
            if category:
                library_category[package] = category
        file_signals: dict[str, dict[str, Any]] = {}
        for path, raw in self.files.items():
            file_id = self.file_nodes.get(path)
            if file_id is None:
                continue
            imported_categories = set()
            for edge in self.edges.values():
                if edge["type"] != "IMPORTS" or edge["source_id"] != file_id:
                    continue
                target = self.nodes.get(edge["target_id"], {})
                category = target.get("properties", {}).get("category")
                if category:
                    imported_categories.add(category)
                if target.get("type") == "Library":
                    imported_categories.add("library")
            has_component = any(
                node["type"] in {"Component"} and node.get("file_path") == path
                for node in self.nodes.values()
            )
            has_route = any(node["type"] == "Route" and node.get("file_path") == path for node in self.nodes.values())
            has_db = any(node["type"] == "Database" and node.get("file_path") == path for node in self.nodes.values())
            db_ops = len(raw.db_operations)
            file_signals[path] = {
                "frontend": bool(raw.has_jsx or has_component or "frontend" in imported_categories),
                "backend": bool(has_route or "backend" in imported_categories),
                "database": bool(has_db or db_ops or "database" in imported_categories),
                "tests": raw.is_test_file,
                "language": raw.language,
            }
        system_files: dict[str, set[str]] = defaultdict(set)
        reasons: dict[str, list[str]] = defaultdict(list)
        categories: dict[str, str] = {}
        for path, signals in file_signals.items():
            file_id = self.file_nodes[path]
            if signals["tests"]:
                primary = "Tests"
                categories[primary] = "testing"
                reasons[primary].append(f"{path} is a test file")
            elif signals["frontend"]:
                primary = "Frontend"
                categories[primary] = "frontend"
                reasons[primary].append(f"{path} contains UI components or frontend imports")
            elif signals["backend"]:
                primary = "Backend"
                categories[primary] = "backend"
                reasons[primary].append(f"{path} contains routes or backend framework imports")
            elif signals["database"]:
                primary = "Database"
                categories[primary] = "database"
                reasons[primary].append(f"{path} contains database access")
            else:
                first = path.split("/")[0] if "/" in path else "Root"
                primary = f"{first}"
                categories.setdefault(primary, "structural")
                reasons[primary].append(f"{path} is grouped by its top-level folder")
            system_files[primary].add(path)
            if signals["database"] and primary != "Database":
                system_files["Database"].add(path)
                categories["Database"] = "database"
                reasons["Database"].append(f"{path} contains database access")
        # External service system from API nodes (not fabricated: nodes are backed by request evidence).
        api_node_ids = [
            node["id"] for node in self.nodes.values()
            if node["type"] == "API" and node.get("properties", {}).get("external")
        ]
        if api_node_ids:
            system_files.setdefault("External Services", set())
            categories["External Services"] = "integration"
            reasons["External Services"].append(f"{len(api_node_ids)} external endpoints called from source")
        db_node_ids = [node["id"] for node in self.nodes.values() if node["type"] == "Database"]
        if db_node_ids:
            system_files.setdefault("Database", set())
            categories.setdefault("Database", "database")
            reasons["Database"].append(f"{len(db_node_ids)} database tables/models detected")

        system_ids: dict[str, str] = {}
        file_to_primary: dict[str, str] = {}
        for path, signals in file_signals.items():
            if signals["tests"]:
                primary = "Tests"
            elif signals["frontend"]:
                primary = "Frontend"
            elif signals["backend"]:
                primary = "Backend"
            elif signals["database"]:
                primary = "Database"
            else:
                primary = path.split("/")[0] if "/" in path else "Root"
            file_to_primary[path] = primary

        for name in sorted(system_files):
            files = sorted(system_files[name])
            system_category = categories.get(name, "structural")
            representative = [
                reason for reason in reasons.get(name, []) if reason and len(reason) < 160
            ][:4]
            description = f"{name} system: {len(files)} file{'s' if len(files) != 1 else ''}"
            if representative:
                description += f". {representative[0]}"
            system_id = self._add_node(
                "Module", name, f"system:{name}", self.project_node,
                properties={
                    "system": True, "category": system_category, "inferred": True,
                    "file_count": len(files), "reasons": representative,
                    "member_file_ids": [self.file_nodes[path] for path in files][:500],
                },
                description=description, confidence=0.7, origin="heuristic:system-grouping",
            )
            system_ids[name] = system_id
            self._contains(self.project_node, system_id)
            for path in files:
                self._contains(system_id, self.file_nodes[path])
            top_dirs = {path.split("/")[0] for path in files if "/" in path}
            for directory in top_dirs:
                dir_id = self.dir_nodes.get(directory)
                if dir_id:
                    self._contains(system_id, dir_id)
            if name == "External Services":
                for api_id in api_node_ids:
                    self._contains(system_id, api_id)
            if name == "Database":
                for db_id in db_node_ids:
                    self._contains(system_id, db_id)
            if name == "Tests":
                for path in files:
                    for node in self.nodes.values():
                        if node.get("file_path") == path and node["type"] == "Test":
                            self._contains(system_id, node["id"])
            # System nodes have no code location.
            self.nodes[system_id]["file_path"] = None

        def primary_system_for_node(node_id: str) -> str | None:
            node = self.nodes.get(node_id, {})
            node_type = node.get("type")
            if node_type in {"Module", "Project", "Directory"}:
                return None
            if node_type == "Library":
                return None
            file_path = node.get("file_path")
            if node_type == "API":
                return system_ids.get("External Services")
            if node_type == "Database":
                return system_ids.get("Database")
            if file_path:
                primary = file_to_primary.get(file_path)
                if primary:
                    return system_ids.get(primary)
                # routes/variables use the nearest analyzed file
                if file_path in self.file_nodes and any(
                    node["type"] != "Module" for node in self.nodes.values()
                ):
                    return None
            return None

        # Aggregate semantic relationships between systems.
        aggregates: dict[tuple[str, str, str], dict[str, Any]] = {}
        for edge in list(self.edges.values()):
            if edge["type"] in {"CONTAINS"}:
                continue
            if edge["type"] in {"PASSES_DATA_TO", "RETURNS_TO"}:
                continue
            source_system = primary_system_for_node(edge["source_id"])
            target_system = primary_system_for_node(edge["target_id"])
            if not source_system or not target_system or source_system == target_system:
                continue
            bucket_type = "REQUESTS" if edge["type"] == "REQUESTS" else (
                "CALLS" if edge["type"] in {"CALLS", "HANDLES", "TESTS"} else (
                    "IMPORTS" if edge["type"] == "IMPORTS" else (
                        "USES" if edge["type"] in {"USES", "EXTENDS", "IMPLEMENTS"} else (
                            "DATA" if edge["type"] in {"READS_FROM", "WRITES_TO"} else "OTHER"
                        )
                    )
                )
            )
            key = (source_system, target_system, bucket_type)
            entry = aggregates.setdefault(key, {"count": 0, "evidence": [], "types": set()})
            entry["count"] += 1
            entry["types"].add(edge["type"])
            entry["evidence"].extend(edge["evidence_ids"][:2])
        for (source_system, target_system, bucket), data in aggregates.items():
            label = {
                "CALLS": f"{data['count']} calls", "IMPORTS": f"{data['count']} imports",
                "REQUESTS": f"{data['count']} requests", "USES": f"{data['count']} references",
                "DATA": f"{data['count']} data operations",
            }.get(bucket, f"{data['count']} relationships")
            edge_type = bucket if bucket in {"IMPORTS", "CALLS", "REQUESTS", "USES"} else "USES"
            self._add_edge(
                source_system, target_system, edge_type,
                label=label, evidence_ids=list(dict.fromkeys(data["evidence"]))[:10],
                confidence=0.7, origin="heuristic:aggregation",
                metadata={"aggregated": True, "count": data["count"], "source_types": sorted(data["types"]),
                          "explain": "Aggregated from verified lower-level relationships."},
            )

    # ------------------------------------------------------------ libraries
    def _ensure_library(self, package: str, language: str, stdlib: bool = False) -> str:
        key = package.lower()
        if key in self.libraries:
            return self.libraries[key]
        declared = next((dep for dep in self.scan.dependencies if dep["name"].lower() == key), None)
        framework = next(
            (item for item in self.scan.frameworks
             if str(item.get("package", "")).lower() == key or item.get("name", "").lower() == key),
            None,
        )
        props = {
            "package": package,
            "version": declared.get("version") if declared else None,
            "declared": bool(declared),
            "stdlib": stdlib,
            "language": language,
            "category": (framework or {}).get("category"),
            "framework_name": (framework or {}).get("name"),
        }
        description = (
            f"Python standard library module '{package}'."
            if stdlib else
            f"Package '{package}'" + (f" version {props['version']}" if props.get("version") else "") +
            (" declared in project manifests." if declared else " imported but not found in declared manifests.")
        )
        node_id = self._add_node(
            "Library", str(package), f"lib:{package}", self.project_node,
            properties=props, description=description,
            confidence=1.0 if declared or stdlib else 0.9,
            origin="static",
        )
        self.libraries[key] = node_id
        return node_id

    # ------------------------------------------------------------- finalize
    def _finalize_descriptions(self) -> None:
        counts_by_source: Counter = Counter()
        for edge in self.edges.values():
            if edge["type"] in {"CALLS", "REQUESTS", "READS_FROM", "WRITES_TO", "USES", "HANDLES"}:
                counts_by_source[edge["source_id"]] += 1
        for node in self.nodes.values():
            if node["description"]:
                continue
            node_type = node["type"]
            if node_type in {"Function", "Method", "Component", "Test"}:
                params = node["properties"].get("params") or []
                bits = []
                if params:
                    bits.append(f"takes {len(params)} input{'s' if len(params) != 1 else ''}")
                out_edges = counts_by_source[node["id"]]
                if out_edges:
                    bits.append(f"has {out_edges} verified outgoing interaction{'s' if out_edges != 1 else ''}")
                node["description"] = (
                    f"{node_type} " + ", ".join(bits) + "." if bits else f"{node_type} declaration."
                )
            elif node_type == "Class":
                methods = len(self.class_methods.get(node["id"], {}))
                node["description"] = f"Class with {methods} detected method{'s' if methods != 1 else ''}."
            elif node_type == "Library":
                node["description"] = f"Library or package '{node['name']}'."
            elif node_type == "Database":
                reads = node["properties"].get("read_ops", 0)
                writes = node["properties"].get("write_ops", 0)
                node["description"] = (
                    f"Data store '{node['name']}' with {reads} read and {writes} write operation"
                    f"{'s' if reads + writes != 1 else ''} detected."
                )
        # File-level unresolved calls are meaningful too.
        for node in self.nodes.values():
            unresolved = node["properties"].get("unresolved_calls")
            if unresolved and node["description"]:
                node["description"] += f" {len(unresolved)} dynamic call(s) could not be resolved statically."

    def _finalize(self) -> GraphBuildResult:
        # Validate every foreign-key reference before persistence.
        node_ids = set(self.nodes)
        project_id = self.project_node
        for node in self.nodes.values():
            parent = node.get("parent_id")
            if parent and parent not in node_ids:
                node["parent_id"] = project_id
        valid_edges = {}
        referenced_evidence: set[str] = set()
        for key, edge in self.edges.items():
            if edge["source_id"] not in node_ids or edge["target_id"] not in node_ids:
                self.warnings.append(f"Rejected edge {edge['type']} with missing endpoint")
                continue
            edge["evidence_ids"] = [item for item in edge["evidence_ids"] if item in self.evidence]
            referenced_evidence.update(edge["evidence_ids"])
            valid_edges[key] = edge
        self.edges = valid_edges
        edge_ids = set(self.edges)
        clean_evidence = {}
        for evidence_id, item in self.evidence.items():
            if item.get("node_id") and item["node_id"] not in node_ids:
                item["node_id"] = None
            if item.get("edge_id") and item["edge_id"] not in edge_ids:
                item["edge_id"] = None
            if not item.get("node_id") and not item.get("edge_id") and evidence_id not in referenced_evidence:
                continue
            clean_evidence[evidence_id] = item
        self.evidence = clean_evidence
        node_types = Counter(node["type"] for node in self.nodes.values())
        edge_types = Counter(edge["type"] for edge in self.edges.values())
        languages = Counter(node["language"] for node in self.nodes.values() if node.get("language"))
        analyzed_files = sum(1 for file in self.scan.files if file.is_source)
        symbol_count = sum(1 for node in self.nodes.values() if node["type"] in {
            "Function", "Method", "Component", "Test", "Class", "Interface", "Variable",
        })
        capabilities = {
            "views": {
                "overview": True,
                "architecture": True,
                "files": True,
                "callgraph": edge_types.get("CALLS", 0) > 0,
                "dataflow": sum(edge_types.get(item, 0) for item in ("PASSES_DATA_TO", "RETURNS_TO", "READS_FROM", "WRITES_TO", "REQUESTS")) > 0,
                "execution": edge_types.get("CALLS", 0) > 0,
                "dependencies": edge_types.get("IMPORTS", 0) > 0,
                "impact": edge_types.get("CALLS", 0) > 0,
            },
            "has_routes": bool(self.route_nodes),
            "has_database": bool(self.database_nodes),
            "has_external_apis": bool(self.api_nodes),
            "has_tests": any(raw.is_test_file for raw in self.files.values()),
            "has_data_flow": sum(edge_types.get(item, 0) for item in ("PASSES_DATA_TO", "RETURNS_TO")) > 0,
            "languages": sorted(languages.keys()),
            "frameworks": self.scan.frameworks,
            "semantic_engine": "typescript-compiler-api + python-ast + tree-sitter",
            "typescript_semantic": bool(self.semantic.get("ok")),
            "limitations": [
                "Static analysis cannot see runtime control flow, reflection, dependency injection, or dynamic dispatch.",
                "Execution Flow shows statically resolved call paths, not an execution trace.",
                "Data Flow includes statically known argument passing and returns only.",
            ],
        }
        stats = {
            "node_count": len(self.nodes),
            "edge_count": len(self.edges),
            "evidence_count": len(self.evidence),
            "node_types": dict(node_types),
            "edge_types": dict(edge_types),
            "symbols": symbol_count,
            "files_scanned": len(self.scan.files),
            "files_analyzed": analyzed_files,
            "secrets_excluded": len(self.scan.secrets_excluded),
            "unresolved_calls": self.unresolved_count,
            "languages": dict(languages),
            "frameworks": self.scan.frameworks,
            "dependencies": self.scan.dependencies,
            "manifests": self.scan.manifests,
            "scan_errors": self.scan.errors[:20],
            "warnings": self.warnings[:50],
            "truncated": self.scan.truncated,
            "scan_seconds": self.scan.elapsed_seconds,
            "analysis_version": ANALYSIS_VERSION,
            "files_skipped_large": len(self.scan.large_skipped),
            "binary_skipped": self.scan.binary_skipped,
        }
        return GraphBuildResult(
            nodes=list(self.nodes.values()), edges=list(self.edges.values()),
            evidence=list(self.evidence.values()), warnings=self.warnings,
            stats=stats, capabilities=capabilities, unresolved=self.unresolved_count,
            project_summary=self.nodes.get(self.project_node or "", {}).get("description"),
        )


def _symbol_description(symbol, language: str) -> str:
    if symbol.docstring:
        return _first(symbol.docstring, 260) or f"{symbol.kind} {symbol.name}."
    if symbol.kind in {"Function", "Method", "Component", "Test"}:
        bits = []
        if symbol.params:
            bits.append(f"{len(symbol.params)} input{'s' if len(symbol.params) != 1 else ''}")
        if symbol.returns:
            bits.append(f"returns {symbol.returns}")
        if symbol.is_async:
            bits.append("asynchronous")
        routes = symbol.properties.get("routes") or []
        if routes:
            bits.append("handles " + ", ".join(f"{r['method']} {r['path']}" for r in routes[:2]))
        suffix = ", ".join(bits)
        return f"{symbol.kind}{' (' + suffix + ')' if suffix else ''}."
    if symbol.kind == "Class":
        methods = symbol.properties.get("fields") or []
        bases = symbol.properties.get("bases") or []
        bits = []
        if bases:
            bits.append("extends " + ", ".join(base.split(".")[-1] for base in bases[:3]))
        if methods:
            bits.append(f"{len(methods)} field{'s' if len(methods) != 1 else ''}")
        return f"Class {symbol.name}" + (f" ({'; '.join(bits)})." if bits else ".")
    if symbol.kind == "Interface":
        fields = symbol.properties.get("fields") or []
        return f"Type definition {symbol.name} with {len(fields)} member{'s' if len(fields) != 1 else ''}."
    return f"{symbol.kind} {symbol.name}."


def _snake(name: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


def _snippet_for(raw: RawFile, start: int, end: int, limit: int = 500) -> str:
    # Parsed snippets are already stored on calls/imports; for declarations we only have
    # line numbers and the source was intentionally not retained in the raw cache.
    # Re-read is avoided; pipeline passes source lines via raw.properties["source_lines"]
    # only for freshly parsed files. This is filled by the pipeline for active files.
    lines = raw.properties.get("source_lines")
    if isinstance(lines, list):
        text = "\n".join(str(item) for item in lines[max(0, start - 1):min(end, len(lines))])
        return _clean_snippet(text, limit)
    return ""


def _normalize_rel(path: str) -> str:
    return path.replace("\\", "/").lstrip("./") if path and not path.startswith("../") else path.replace("\\", "/")


def guess_provider(host: str) -> str | None:
    host = host.lower()
    mapping = {
        "api.openai.com": "OpenAI", "api.anthropic.com": "Anthropic", "api.stripe.com": "Stripe",
        "api.github.com": "GitHub", "api.twilio.com": "Twilio", "api.sendgrid.com": "SendGrid",
        "api.aws": "AWS", "s3.amazonaws.com": "AWS S3", "firebaseio.com": "Firebase",
        "supabase.co": "Supabase", "api.cloudinary.com": "Cloudinary", "api.mapbox.com": "Mapbox",
    }
    for suffix, name in mapping.items():
        if host.endswith(suffix):
            return name
    return None
