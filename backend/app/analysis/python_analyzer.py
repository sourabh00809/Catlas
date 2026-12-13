from __future__ import annotations

import ast
import hashlib
import re
from typing import Any

from .facts import (
    RawAPIRequest,
    RawAssignment,
    RawCall,
    RawDBOperation,
    RawExport,
    RawFile,
    RawImport,
    RawRef,
    RawRoute,
    RawSymbol,
    RawVariable,
)

HTTP_METHODS = {"get", "post", "put", "patch", "delete", "head", "options", "trace"}
ROUTE_DECORATOR_METHODS = HTTP_METHODS | {"route", "api_route", "websocket"}
HTTP_LIBRARIES = {"requests", "httpx", "aiohttp", "urllib", "urllib3", "httplib"}
WRITE_DB_OPS = {"add", "add_all", "save", "create", "insert", "update", "delete", "bulk_create", "bulk_update", "merge"}


def _source_hash(source: str) -> str:
    return hashlib.sha256(source.encode("utf-8", errors="replace")).hexdigest()


def _snippet(lines: list[str], start: int | None, end: int | None, limit: int = 500) -> str:
    if not start:
        return ""
    start = max(1, start)
    end = max(start, end or start)
    text = "\n".join(lines[start - 1:min(end, len(lines))])
    if len(text) > limit:
        text = text[:limit].rstrip() + "…"
    return text


def _unparse(node: ast.AST | None) -> str | None:
    if node is None:
        return None
    try:
        value = ast.unparse(node)
    except Exception:
        return None
    value = " ".join(value.split())
    return value[:300] if value else None


def _last_name(text: str) -> str:
    cleaned = text.strip()
    for sep in ("(", "[", " "):
        cleaned = cleaned.split(sep, 1)[0]
    return cleaned.rsplit(".", 1)[-1]


def _receiver_of(text: str) -> str | None:
    if "." not in text:
        return None
    return text.rsplit(".", 1)[0]


def _decorator_name(node: ast.AST) -> str:
    if isinstance(node, ast.Call):
        return _unparse(node.func) or ""
    return _unparse(node) or ""


def _literal_str(node: ast.AST | None) -> str | None:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return None


def _framework_from_decorator(name: str) -> str | None:
    root = name.split(".")[0].lower()
    if root in {"app", "router", "blueprint", "bp", "api", "routes", "public", "admin", "v1", "v2"}:
        if name.split(".")[-1].lower() in ROUTE_DECORATOR_METHODS:
            return "FastAPI" if name.split(".")[-1].lower() in HTTP_METHODS else "Flask"
    return None


def analyze_python(path: str, source: str) -> RawFile:
    lines = source.splitlines()
    raw = RawFile(
        path=path,
        language="python",
        content_hash=_source_hash(source),
        line_count=len(lines),
        engine="python-ast",
    )
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        raw.errors.append(f"Syntax error at line {exc.lineno}: {exc.msg}")
        raw.properties["parse_failed"] = True
        return raw

    raw.module_docstring = (ast.get_docstring(tree) or "").strip()[:500] or None
    imported_modules: set[str] = set()
    declared_bases: set[str] = set()

    # Module-level string constants. Resolving `NOTIFICATION_ENDPOINT` to its
    # literal is still a verified static fact, and it makes real projects
    # (which rarely inline URLs) analysable.
    constant_strings: dict[str, str] = {}
    for statement in tree.body:
        targets: list[ast.AST] = []
        value: ast.AST | None = None
        if isinstance(statement, ast.Assign):
            targets = statement.targets
            value = statement.value
        elif isinstance(statement, ast.AnnAssign):
            targets = [statement.target]
            value = statement.value
        if value is None:
            continue
        literal = _literal_str(value)
        if literal is None:
            continue
        for target in targets:
            if isinstance(target, ast.Name):
                constant_strings[target.id] = literal

    def add_import(node: ast.Import | ast.ImportFrom) -> None:
        snippet = _snippet(lines, node.lineno, getattr(node, "end_lineno", node.lineno))
        if isinstance(node, ast.Import):
            names = [
                {
                    "name": alias.name,
                    "alias": alias.asname or alias.name.split(".")[0],
                    "kind": "module",
                }
                for alias in node.names
            ]
            imported_modules.update(alias.name.split(".")[0] for alias in node.names)
            raw.imports.append(RawImport(
                module="", names=names, level=0, start_line=node.lineno,
                end_line=getattr(node, "end_lineno", node.lineno),
                start_column=node.col_offset, end_column=getattr(node, "end_col_offset", node.col_offset),
                snippet=snippet,
            ))
        else:
            module = node.module or ""
            imported_modules.update(part for part in [module.split(".")[0]] if part)
            names = []
            for alias in node.names:
                names.append({
                    "name": alias.name,
                    "alias": alias.asname or alias.name,
                    "kind": "module" if alias.name == "*" else "symbol",
                })
            raw.imports.append(RawImport(
                module=module, names=names, level=node.level, start_line=node.lineno,
                end_line=getattr(node, "end_lineno", node.lineno),
                start_column=node.col_offset, end_column=getattr(node, "end_col_offset", node.col_offset),
                snippet=snippet,
            ))

    def add_symbol(node: ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef, parent: str | None, kind: str) -> RawSymbol:
        qualname = f"{parent}.{node.name}" if parent else node.name
        is_async = isinstance(node, ast.AsyncFunctionDef)
        docstring = (ast.get_docstring(node) or "").strip()[:600] or None
        decorators = [_decorator_name(item) for item in getattr(node, "decorator_list", [])]
        params: list[dict[str, Any]] = []
        returns = None
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            args = node.args
            positional = list(args.posonlyargs) + list(args.args)
            defaults = [None] * (len(positional) - len(args.defaults)) + list(args.defaults)
            for arg, default in zip(positional, defaults):
                if arg.arg in {"self", "cls"}:
                    continue
                params.append({
                    "name": arg.arg, "annotation": _unparse(arg.annotation),
                    "default": _unparse(default), "kind": "positional",
                })
            for arg, default in zip(args.kwonlyargs, args.kw_defaults):
                params.append({
                    "name": arg.arg, "annotation": _unparse(arg.annotation),
                    "default": _unparse(default), "kind": "keyword_only",
                })
            if args.vararg:
                params.append({"name": f"*{args.vararg.arg}", "annotation": _unparse(args.vararg.annotation), "default": None, "kind": "varargs"})
            if args.kwarg:
                params.append({"name": f"**{args.kwarg.arg}", "annotation": _unparse(args.kwarg.annotation), "default": None, "kind": "kwargs"})
            returns = _unparse(node.returns)
            if is_async:
                returns = f"Awaitable[{returns}]" if returns else "Awaitable"
        properties: dict[str, Any] = {}
        if isinstance(node, ast.ClassDef):
            bases = [_unparse(base) or "" for base in node.bases]
            properties["bases"] = bases
            declared_bases.update(_last_name(base) for base in bases if base)
        symbol = RawSymbol(
            kind=kind, name=node.name, qualname=qualname, parent_qualname=parent,
            start_line=node.lineno, end_line=getattr(node, "end_lineno", node.lineno),
            start_column=node.col_offset, end_column=getattr(node, "end_col_offset", node.col_offset),
            params=params, returns=returns, docstring=docstring, decorators=decorators,
            is_async=is_async, properties=properties,
        )
        raw.symbols.append(symbol)
        return symbol

    def detect_routes(node: ast.FunctionDef | ast.AsyncFunctionDef, qualname: str) -> None:
        for decorator in node.decorator_list:
            name = _decorator_name(decorator)
            if not name:
                continue
            parts = name.split(".")
            method = parts[-1].lower()
            if method not in ROUTE_DECORATOR_METHODS:
                continue
            route_path = None
            http_methods: list[str] = []
            framework = "FastAPI" if method in HTTP_METHODS and any(
                part in {"app", "router", "api", "v1", "v2"} for part in parts[:-1]
            ) else "Flask"
            if isinstance(decorator, ast.Call):
                if decorator.args:
                    route_path = _literal_str(decorator.args[0])
                for keyword in decorator.keywords:
                    if keyword.arg == "methods":
                        try:
                            values = ast.literal_eval(keyword.value)
                            if isinstance(values, (list, tuple)):
                                http_methods = [str(v).upper() for v in values]
                        except Exception:
                            pass
            if route_path is None:
                continue
            if method in HTTP_METHODS:
                http_methods = [method.upper()]
            if not http_methods:
                http_methods = ["GET"]
            for http_method in http_methods:
                raw.routes.append(RawRoute(
                    framework=framework, method=http_method, path=route_path,
                    handler_name=qualname, start_line=node.lineno,
                    end_line=getattr(node, "end_lineno", node.lineno),
                    start_column=node.col_offset, end_column=node.col_offset, snippet=_snippet(lines, node.lineno, node.lineno),
                    confidence=0.95, origin="static",
                ))
            raw.symbols[-1].properties["routes"] = [
                {"method": m, "path": route_path, "framework": framework} for m in http_methods
            ] if raw.symbols and raw.symbols[-1].qualname == qualname else raw.symbols[-1].properties.get("routes")

    class Collector(ast.NodeVisitor):
        def __init__(self, caller: str | None, class_name: str | None, params: list[dict[str, Any]]):
            self.caller = caller
            self.class_name = class_name
            self.params = params
            self._assign_stack: list[str | None] = []
            self._await_depth = 0

        def visit_Assign(self, node: ast.Assign) -> Any:
            target = _unparse(node.targets[0]) if node.targets else None
            self._assign_stack.append(target)
            self.visit(node.value)
            self._assign_stack.pop()
            if target:
                self._record_assignment(target, node.value, node.lineno)

        def visit_AnnAssign(self, node: ast.AnnAssign) -> Any:
            target = _unparse(node.target) if node.target else None
            self._assign_stack.append(target)
            if node.value:
                self.visit(node.value)
            self._assign_stack.pop()
            if target and node.value:
                self._record_assignment(target, node.value, node.lineno)

        def visit_AugAssign(self, node: ast.AugAssign) -> Any:
            self.generic_visit(node)

        def visit_Await(self, node: ast.Await) -> Any:
            self._await_depth += 1
            self.generic_visit(node)
            self._await_depth -= 1

        def visit_FunctionDef(self, node: ast.FunctionDef) -> Any:
            return  # handled by scope walker

        def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> Any:
            return

        def visit_ClassDef(self, node: ast.ClassDef) -> Any:
            return

        def visit_Lambda(self, node: ast.Lambda) -> Any:
            self.generic_visit(node)

        def visit_Call(self, node: ast.Call) -> Any:
            func_text = _unparse(node.func) or ""
            # Derive the callable name and receiver from the AST instead of
            # splitting the text. Text splitting gets chained calls wrong:
            # self.db.query(Task).filter(...).first() must be "first", not
            # "query" with an argument list.
            if isinstance(node.func, ast.Attribute):
                name = node.func.attr
                receiver = _unparse(node.func.value) or None
            elif isinstance(node.func, ast.Name):
                name = node.func.id
                receiver = None
            else:
                name = _last_name(func_text)
                receiver = _receiver_of(func_text)
            args = []
            for arg in node.args:
                if isinstance(arg, ast.Starred):
                    args.append(f"*{_unparse(arg.value)}")
                else:
                    args.append(_unparse(arg) or "")
            keywords = [kw.arg or "**" for kw in node.keywords]
            assigned_to = next((item for item in reversed(self._assign_stack) if item), None)
            raw.calls.append(RawCall(
                caller_qualname=self.caller, target_expr=func_text, receiver=receiver, name=name,
                start_line=node.lineno, end_line=getattr(node, "end_lineno", node.lineno),
                start_column=node.col_offset, end_column=getattr(node, "end_col_offset", node.col_offset),
                snippet=_snippet(lines, node.lineno, getattr(node, "end_lineno", node.lineno)),
                args=args, keywords=keywords, assigned_to=assigned_to,
                awaited=self._await_depth > 0,
            ))
            self._detect_db(node, func_text, name, receiver)
            self._detect_api(node, func_text, name, receiver)
            self.generic_visit(node)

        def _record_assignment(self, target: str, value: ast.AST, line: int) -> None:
            call_name = None
            is_call = isinstance(value, ast.Call)
            value_name: str | None = None
            if is_call:
                call_name = _unparse(value.func)
                value_name = _last_name(call_name)
            elif isinstance(value, ast.Name):
                value_name = value.id
            raw.assignments.append(RawAssignment(
                scope_qualname=self.caller, target=target, value_name=value_name,
                start_line=line, is_call=is_call, call_name=call_name,
            ))

        def _detect_db(self, node: ast.Call, func_text: str, name: str, receiver: str | None) -> None:
            table = None
            model = None
            operation = None
            confidence = 0.7
            origin = "heuristic"
            receiver_last = _last_name(receiver) if receiver else None
            # Require a database-ish receiver. Without this, any method named
            # update()/delete() (including repository wrappers) would be
            # misreported as a database operation.
            db_context = bool(receiver and re.search(
                r"(?i)(^|[.\[])(db|session|database|conn|connection|cursor|objects|queryset)([.\[]|$)",
                receiver,
            ))
            if name == "query" and node.args and db_context:
                model = _last_name(_unparse(node.args[0]) or "")
                table = model
                operation = "read"
            elif name == "execute" and node.args and db_context:
                sql = _literal_str(node.args[0])
                if sql:
                    match = re.search(r"(?is)\b(?:from|into|update|table)\s+[\"`\[]?([a-zA-Z_][\w.]*)", sql)
                    if match:
                        table = match.group(1).split(".")[-1]
                        first = sql.strip().split(None, 1)[0].lower()
                        operation = "write" if first in {"insert", "update", "delete", "create", "drop", "alter", "replace"} else "read"
                        confidence = 0.8
            elif receiver and ".objects." in f"{receiver}.{name}":
                model = receiver_last
                table = _snake_case(model) if model else None
                operation = "write" if name in WRITE_DB_OPS else "read"
            elif name in WRITE_DB_OPS and node.args and db_context:
                arg_text = _unparse(node.args[0]) or ""
                model = _last_name(arg_text)
                # session.add(task) refers to an instance; the graph builder
                # maps the instance name back to a known ORM model when it can.
                table = _snake_case(model) if model[:1].isupper() else model
                operation = "write"
            elif name in {"all", "first", "one", "one_or_none", "count", "scalar"} and receiver:
                match = re.search(r"query\(\s*([A-Za-z_][\w.]*)", receiver)
                if match:
                    model = _last_name(match.group(1))
                    table = _snake_case(model)
                    operation = "read"
                    confidence = 0.65
                elif db_context and receiver_last and receiver_last[:1].isupper():
                    model = receiver_last
                    table = _snake_case(model)
                    operation = "read"
                    confidence = 0.6
            if table and operation:
                raw.db_operations.append(RawDBOperation(
                    caller_qualname=self.caller, operation=operation, table=table, model=model,
                    start_line=node.lineno, end_line=getattr(node, "end_lineno", node.lineno),
                    start_column=node.col_offset, end_column=getattr(node, "end_col_offset", node.col_offset),
                    snippet=_snippet(lines, node.lineno, getattr(node, "end_lineno", node.lineno)),
                    confidence=confidence, origin=origin,
                ))

        def _detect_api(self, node: ast.Call, func_text: str, name: str, receiver: str | None) -> None:
            if not node.args:
                return
            first_arg = node.args[0]
            if isinstance(first_arg, ast.Name):
                url = constant_strings.get(first_arg.id)
            else:
                url = _literal_str(first_arg)
            if not url or not (url.startswith("http://") or url.startswith("https://")):
                return
            root = (receiver or func_text).split(".")[0].lower()
            if name not in HTTP_METHODS | {"request", "urlopen"}:
                return
            if root not in HTTP_LIBRARIES and not any(item in {"requests", "httpx", "aiohttp", "urllib"} for item in imported_modules):
                return
            method = name.upper() if name in HTTP_METHODS else "GET"
            for keyword in node.keywords:
                if keyword.arg == "method":
                    literal = _literal_str(keyword.value)
                    if literal:
                        method = literal.upper()
            raw.api_requests.append(RawAPIRequest(
                caller_qualname=self.caller, method=method, url=url, library=root,
                start_line=node.lineno, end_line=getattr(node, "end_lineno", node.lineno),
                start_column=node.col_offset, end_column=getattr(node, "end_col_offset", node.col_offset),
                snippet=_snippet(lines, node.lineno, getattr(node, "end_lineno", node.lineno)),
            ))

    def collect_calls(node_body: list[ast.stmt], caller: str | None, class_name: str | None, params: list[dict[str, Any]] | None = None) -> None:
        collector = Collector(caller, class_name, params or [])
        for stmt in node_body:
            collector.visit(stmt)

    def add_module_variables(body: list[ast.stmt], parent: str | None = None) -> None:
        for stmt in body:
            if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                continue
            targets: list[ast.AST] = []
            annotation = None
            value = None
            if isinstance(stmt, ast.Assign):
                targets = stmt.targets
                value = stmt.value
            elif isinstance(stmt, ast.AnnAssign):
                targets = [stmt.target]
                annotation = _unparse(stmt.annotation)
                value = stmt.value
            for target in targets:
                if isinstance(target, ast.Name):
                    raw.variables.append(RawVariable(
                        name=target.id, qualname=f"{parent}.{target.id}" if parent else target.id,
                        parent_qualname=parent, scope="module",
                        start_line=stmt.lineno, end_line=getattr(stmt, "end_lineno", stmt.lineno),
                        start_column=target.col_offset, end_column=getattr(target, "end_col_offset", target.col_offset),
                        annotation=annotation, value_preview=_unparse(value),
                    ))

    def walk_function(node: ast.FunctionDef | ast.AsyncFunctionDef, parent: str | None, class_name: str | None, kind: str) -> None:
        symbol = add_symbol(node, parent, kind)
        detect_routes(node, symbol.qualname)
        # Function-local imports are real static bindings (lazy imports are a
        # common pattern in services). Record them so calls resolve, while
        # skipping imports nested in inner functions/classes, which have their
        # own scopes.
        def collect_local_imports(body: list[ast.stmt]) -> None:
            for stmt in body:
                if isinstance(stmt, (ast.Import, ast.ImportFrom)):
                    add_import(stmt)
                elif isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                    continue
                else:
                    for _field, value in ast.iter_fields(stmt):
                        if isinstance(value, list):
                            nested = [
                                item for item in value
                                if isinstance(item, (ast.stmt, ast.excepthandler))
                            ]
                            if nested:
                                collect_local_imports(nested)
        collect_local_imports(node.body)
        collect_calls(node.body, symbol.qualname, class_name, symbol.params)
        for stmt in node.body:
            if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
                walk_function(stmt, symbol.qualname, class_name, "Function")
            elif isinstance(stmt, ast.ClassDef):
                walk_class(stmt, symbol.qualname)
        # nested variables are tracked for inference, not promoted to graph nodes

    def walk_class(node: ast.ClassDef, parent: str | None) -> None:
        symbol = add_symbol(node, parent, "Class")
        props = symbol.properties
        attrs: list[dict[str, Any]] = []
        for stmt in node.body:
            if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
                walk_function(stmt, symbol.qualname, symbol.name, "Method")
            elif isinstance(stmt, ast.ClassDef):
                walk_class(stmt, symbol.qualname)
            elif isinstance(stmt, (ast.Assign, ast.AnnAssign)):
                targets = stmt.targets if isinstance(stmt, ast.Assign) else [stmt.target]
                annotation = _unparse(stmt.annotation) if isinstance(stmt, ast.AnnAssign) else None
                value = stmt.value if isinstance(stmt, (ast.Assign, ast.AnnAssign)) else None
                for target in targets:
                    if isinstance(target, ast.Name):
                        raw.variables.append(RawVariable(
                            name=target.id, qualname=f"{symbol.qualname}.{target.id}",
                            parent_qualname=symbol.qualname, scope="class",
                            start_line=stmt.lineno, end_line=getattr(stmt, "end_lineno", stmt.lineno),
                            start_column=target.col_offset, end_column=getattr(target, "end_col_offset", target.col_offset),
                            annotation=annotation, value_preview=_unparse(value),
                        ))
                        attrs.append({"name": target.id, "type": annotation, "default": _unparse(value)})
                        if target.id == "__tablename__":
                            props["table_name"] = _literal_str(value) if value else None
        if attrs:
            props["fields"] = attrs
        base_names = {_last_name(base) for base in props.get("bases", [])}
        orm_bases = {"Base", "DeclarativeBase", "Model", "Document"}
        column_fields = [
            field for field in props.get("fields", [])
            if field.get("name") != "__tablename__"
            and re.search(r"\b(Column|mapped_column|Field)\s*\(", str(field.get("default") or ""))
        ]
        # `class Base(DeclarativeBase)` is the abstract base itself, not a table.
        if symbol.name not in {"Base", "DeclarativeBase"} and (
            "table_name" in props or (base_names & orm_bases and column_fields)
        ):
            props["orm_model"] = True
            props["table_name"] = props.get("table_name") or _snake_case(symbol.name)
            props["orm_confidence"] = 0.8
        # collect calls executed in class body (rare) as module-level
        collect_calls([s for s in node.body if not isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))], None, None)

    def walk_module(body: list[ast.stmt]) -> None:
        for stmt in body:
            if isinstance(stmt, ast.Import):
                add_import(stmt)
            elif isinstance(stmt, ast.ImportFrom):
                add_import(stmt)
            elif isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
                is_test = stmt.name.startswith("test_")
                walk_function(stmt, None, None, "Test" if is_test else "Function")
            elif isinstance(stmt, ast.ClassDef):
                walk_class(stmt, None)
        add_module_variables(body)
        collect_calls(body, None, None)

    walk_module(tree.body)

    # Exports: explicit __all__, otherwise public top-level definitions.
    all_names: set[str] = set()
    for stmt in tree.body:
        if isinstance(stmt, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "__all__" for t in stmt.targets):
            try:
                values = ast.literal_eval(stmt.value)
                if isinstance(values, (list, tuple)):
                    all_names = {str(v) for v in values}
            except Exception:
                pass
    top_level = [s for s in raw.symbols if s.parent_qualname is None]
    for symbol in top_level:
        if all_names:
            symbol.exported = symbol.name in all_names
        else:
            symbol.exported = not symbol.name.startswith("_")
        if symbol.exported:
            raw.exports.append(RawExport(
                name=symbol.name, local_name=symbol.qualname, kind=symbol.kind,
                start_line=symbol.start_line, end_line=symbol.end_line,
                start_column=symbol.start_column, end_column=symbol.end_column,
            ))
    for variable in raw.variables:
        if variable.scope == "module" and (not all_names or variable.name in all_names) and not variable.name.startswith("_"):
            raw.exports.append(RawExport(
                name=variable.name, local_name=variable.qualname, kind="variable",
                start_line=variable.start_line, end_line=variable.end_line,
                start_column=variable.start_column, end_column=variable.end_column,
            ))
    # inheritance refs
    for symbol in raw.symbols:
        if symbol.kind != "Class":
            continue
        for base in symbol.properties.get("bases", []):
            if not base:
                continue
            raw.refs.append(RawRef(
                source_qualname=symbol.qualname, target_name=_last_name(base), kind="extends",
                start_line=symbol.start_line, end_line=symbol.start_line,
                start_column=symbol.start_column, end_column=symbol.end_column,
                snippet=_snippet(lines, symbol.start_line, symbol.start_line),
                receiver=base,
            ))

    basename = path.rsplit("/", 1)[-1]
    raw.is_test_file = (
        basename.startswith("test_") or basename.endswith("_test.py") or "/tests/" in f"/{path}" or path.startswith("tests/")
    )
    raw.properties.update({
        "module": path[:-3].replace("/", ".") if path.endswith(".py") else path,
        "is_package": basename == "__init__.py",
        "has_main_guard": any(
            isinstance(stmt, ast.If) and "__name__" in (_unparse(stmt.test) or "") for stmt in tree.body
        ),
        "imported_modules": sorted(imported_modules),
    })
    # `.query(Task)` and the terminal `.first()` both describe the same read
    # on the same line. Keep one operation per (line, operation, table).
    seen_ops: set[tuple[int, str, str]] = set()
    unique_ops = []
    for operation in raw.db_operations:
        key = (operation.start_line, operation.operation, operation.table.lower())
        if key in seen_ops:
            continue
        seen_ops.add(key)
        unique_ops.append(operation)
    raw.db_operations = unique_ops
    return raw


def _snake_case(name: str) -> str:
    import re as _re

    value = _re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()
    return value
