from __future__ import annotations

import hashlib
import re
from functools import lru_cache
from typing import Any

from tree_sitter import Language, Node, Parser

import tree_sitter_javascript as tsj
import tree_sitter_typescript as tst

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

JS_HTTP_METHODS = {"get", "post", "put", "patch", "delete", "head", "options"}
EXPRESS_RECEIVERS = {"app", "router", "server", "api", "routes", "fastify"}
HTTP_CLIENT_ROOTS = {"fetch", "axios", "http", "https", "got", "ky", "superagent", "request", "ofetch", "useSWR"}
PRISMA_READ = {"findMany", "findUnique", "findFirst", "findFirstOrThrow", "findUniqueOrThrow", "findAll", "count", "aggregate", "groupBy"}
PRISMA_WRITE = {"create", "createMany", "update", "updateMany", "upsert", "delete", "deleteMany", "deleteMany"}
AGGREGATE_READ = {"find", "findOne", "findAll", "findMany", "findById", "select", "all", "get", "count", "query"}
AGGREGATE_WRITE = {"create", "save", "insert", "insertMany", "update", "updateOne", "updateMany", "delete", "deleteOne", "deleteMany", "upsert", "bulkCreate"}
FUNCTION_VALUE_TYPES = {"arrow_function", "function_expression"}
DECLARATION_TYPES = {"function_declaration", "class_declaration", "lexical_declaration", "interface_declaration", "type_alias_declaration", "ambient_declaration", "enum_declaration"}


@lru_cache(maxsize=4)
def _language(kind: str) -> Language:
    if kind == "tsx":
        return Language(tst.language_tsx())
    if kind == "typescript":
        return Language(tst.language_typescript())
    return Language(tsj.language_javascript())


def _parser_for(language: str) -> Parser:
    kind = "tsx" if language in {"tsx", "javascript", "jsx"} else "typescript"
    return Parser(_language(kind))


def _text(node: Node | None) -> str:
    if node is None:
        return ""
    try:
        return node.text.decode("utf-8", errors="replace")
    except Exception:
        return ""


def _short(text: str, limit: int = 300) -> str:
    cleaned = " ".join(text.split())
    return cleaned[:limit]


def _string_value(node: Node | None) -> str | None:
    if node is None:
        return None
    if node.type == "string":
        text = _text(node)
        if len(text) >= 2 and text[0] in "\"'`" and text[-1] == text[0]:
            return text[1:-1]
        return text
    if node.type == "template_string":
        text = _text(node)
        return text[1:-1] if text.startswith("`") else text
    return None


def _named_children(node: Node | None) -> list[Node]:
    if node is None:
        return []
    return [child for child in node.children if child.is_named]


def _child_of_type(node: Node | None, *types: str) -> Node | None:
    if node is None:
        return None
    for child in node.children:
        if child.type in types:
            return child
    return None


def _descendant_of_type(node: Node | None, *types: str) -> Node | None:
    if node is None:
        return None
    stack = [node]
    while stack:
        current = stack.pop()
        if current.type in types:
            return current
        stack.extend(current.children)
    return None


def _source_hash(source: str) -> str:
    return hashlib.sha256(source.encode("utf-8", errors="replace")).hexdigest()


def _char_column(lines_bytes: list[bytes], row: int, byte_col: int) -> int:
    if row < 0 or row >= len(lines_bytes):
        return byte_col
    return len(lines_bytes[row][:byte_col].decode("utf-8", errors="replace"))


def _loc(node: Node, lines_bytes: list[bytes]) -> dict[str, int]:
    return {
        "start_line": node.start_point[0] + 1,
        "end_line": node.end_point[0] + 1,
        "start_column": _char_column(lines_bytes, node.start_point[0], node.start_point[1]),
        "end_column": _char_column(lines_bytes, node.end_point[0], node.end_point[1]),
    }


def _snippet(lines: list[str], start: int, end: int, limit: int = 500) -> str:
    text = "\n".join(lines[max(0, start - 1):min(end, len(lines))])
    if len(text) > limit:
        text = text[:limit].rstrip() + "…"
    return text


def _param_name(pattern: Node) -> str:
    text = _short(_text(pattern), 120)
    if text.startswith("{") or text.startswith("["):
        text = text.replace("\n", " ")
    return text or "param"


def _type_text(node: Node | None) -> str | None:
    if node is None:
        return None
    text = _short(_text(node), 200)
    if text.startswith(":"):
        text = text[1:].strip()
    return text or None


def _pattern_names(pattern: Node | None) -> list[dict[str, Any]]:
    """Names bound by a `const`/callback pattern from a dynamic import."""
    if pattern is None:
        return []
    if pattern.type == "identifier":
        return [{"name": "*", "alias": _text(pattern), "kind": "namespace"}]
    names: list[dict[str, Any]] = []
    if pattern.type == "object_pattern":
        for child in _named_children(pattern):
            if child.type == "shorthand_property_identifier_pattern":
                text = _text(child)
                names.append({"name": text, "alias": text, "kind": "named"})
            elif child.type == "pair_pattern":
                key = child.child_by_field_name("key") or (_named_children(child) or [None])[0]
                value = child.child_by_field_name("value") or (_named_children(child) or [None])[-1]
                if key is None or value is None:
                    continue
                alias = _text(value) if value.type == "identifier" else _text(key)
                names.append({"name": _text(key), "alias": alias, "kind": "named"})
    return names


def _parameter_pattern(formal: Node | None) -> Node | None:
    children = _named_children(formal)
    if not children:
        return None
    child = children[0]
    if child.type in {"required_parameter", "optional_parameter"}:
        for named in _named_children(child):
            if named.type in {"identifier", "object_pattern", "array_pattern"}:
                return named
        return None
    return child


def _extract_params(formal: Node | None) -> list[dict[str, Any]]:
    params = []
    for child in _named_children(formal):
        if child.type not in {"required_parameter", "optional_parameter"}:
            if child.type == "identifier":
                params.append({"name": _text(child), "annotation": None, "default": None, "kind": "positional"})
            continue
        named = _named_children(child)
        pattern = named[0] if named else None
        if pattern is None:
            continue
        if pattern.type == "decorator" and len(named) > 1:
            pattern = named[1]
        annotation = _child_of_type(child, "type_annotation")
        default = None
        for index, node in enumerate(named):
            if node.type == "=" and index + 1 < len(named):
                default = _short(_text(named[index + 1]), 100)
                break
            if node.type not in {"decorator", "type_annotation", "?"} and index > 0 and node.type not in {"object_pattern", "array_pattern"}:
                pass
        params.append({
            "name": _param_name(pattern),
            "annotation": _type_text(annotation),
            "default": default,
            "kind": "optional" if child.type == "optional_parameter" else "positional",
        })
    for child in _named_children(formal):
        if child.type == "rest_pattern":
            params.append({"name": _short(_text(child), 80), "annotation": None, "default": None, "kind": "rest"})
    return params


def _leading_comment(lines: list[str], start_line: int) -> str | None:
    index = start_line - 2
    collected: list[str] = []
    while index >= 0 and len(collected) < 14:
        line = lines[index].strip()
        if not line:
            if collected:
                break
            index -= 1
            continue
        if line.startswith("//") or line.startswith("*") or line.startswith("/*") or line.endswith("*/"):
            collected.insert(0, line)
            index -= 1
            continue
        break
    if not collected:
        return None
    text = "\n".join(collected)
    text = re.sub(r"^/\*\*?", "", text).replace("*/", "")
    text = re.sub(r"^//\s?", "", text, flags=re.MULTILINE)
    text = re.sub(r"^\*\s?", "", text, flags=re.MULTILINE)
    cleaned = " ".join(text.split())
    return cleaned[:500] or None


def _pascal_case(name: str) -> str:
    value = re.sub(r"[^A-Za-z0-9]+", " ", name).strip()
    return "".join(part[:1].upper() + part[1:] for part in value.split()) or "DefaultExport"


def _snake_case(name: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


def _default_export_name(path: str) -> str:
    stem = path.rsplit("/", 1)[-1].split(".")[0]
    if stem.lower() in {"index", "route", "page", "layout", "main", "app", "default"}:
        parent = path.rsplit("/", 2)[-2] if "/" in path else stem
        stem = parent if parent not in {"src", "app", "pages"} else stem
    return _pascal_case(stem)


def _is_jsx(node: Node | None) -> bool:
    return _descendant_of_type(node, "jsx_element", "jsx_self_closing_element", "jsx_fragment") is not None


def _is_component(name: str, value: Node | None) -> bool:
    if not name or not name[0].isupper() or name.startswith("use"):
        return False
    if value is None:
        return False
    if _is_jsx(value):
        return True
    if _descendant_of_type(value, "call_expression") is not None:
        text = _text(value)
        if "createElement" in text or "React.createElement" in text:
            return True
    return False


def _route_handler_name(method: str, path: str, line: int) -> str:
    return f"{method.upper()} {path} handler"


class JsTsAnalyzer:
    def __init__(self, path: str, source: str, language: str):
        self.path = path
        self.source = source
        self.language = language
        self.lines = source.splitlines()
        self.lines_bytes = [line.encode("utf-8", errors="replace") for line in self.lines]
        self.raw = RawFile(
            path=path,
            language=language,
            content_hash=_source_hash(source),
            line_count=len(self.lines),
            engine="tree-sitter:" + ("tsx" if language in {"tsx", "javascript"} else "typescript"),
        )
        self.names_by_node: dict[int, str] = {}
        self.exported_flag_nodes: set[int] = set()
        self.is_test_file = (
            ".test." in path or ".spec." in path or "/__tests__/" in f"/{path}" or path.startswith("__tests__/")
        )
        self.raw.is_test_file = self.is_test_file
        self._route_call_nodes: set[int] = set()
        self._symbol_nodes: dict[int, RawSymbol] = {}
        self.imported_modules: set[str] = set()

    # ------------------------------------------------------------------ entries
    def analyze(self) -> RawFile:
        parser = _parser_for(self.language)
        tree = parser.parse(self.source.encode("utf-8", errors="replace"))
        root = tree.root_node
        if root.has_error:
            self.raw.errors.append("Parser reported syntax errors; extraction may be partial.")
        self._walk_top_level(root)
        # Routes first: inline route handlers are synthesized as real Function symbols so
        # calls inside them are attributed to the handler, not to the whole module.
        self._collect_routes(root)
        self._collect_calls(root)
        self._collect_jsx(root)
        self._nextjs_routes()
        self._finish_exports()
        self.raw.properties.update({
            "parser_errors": root.has_error,
            "ts_semantic": False,
            "has_jsx": self.raw.has_jsx,
        })
        return self.raw

    # ------------------------------------------------------------- declarations
    def _walk_top_level(self, root: Node) -> None:
        for child in _named_children(root):
            self._statement(child, parent=None, exported=False, class_ctx=None)

    def _statement(self, node: Node, parent: str | None, exported: bool, class_ctx: str | None) -> None:
        node_type = node.type
        if node_type == "import_statement":
            self._parse_import(node)
        elif node_type == "export_statement":
            self._parse_export(node, parent, class_ctx)
        elif node_type == "function_declaration":
            self._function(node, parent, exported, class_ctx)
        elif node_type == "class_declaration":
            self._class(node, parent, exported)
        elif node_type == "interface_declaration":
            self._interface(node, parent, exported)
        elif node_type == "type_alias_declaration":
            self._type_alias(node, parent, exported)
        elif node_type == "lexical_declaration" or node_type == "variable_declaration":
            self._lexical(node, parent, exported, class_ctx)
        elif node_type == "expression_statement":
            expression = _named_children(node)[0] if _named_children(node) else None
            if expression is not None:
                self._statement(expression, parent, exported, class_ctx)
        elif node_type in {"assignment_expression", "call_expression", "new_expression"}:
            # CommonJS exports are handled separately.
            pass
        elif node_type in {"ambient_declaration", "enum_declaration"}:
            inner = _child_of_type(node, "function_declaration", "class_declaration", "lexical_declaration", "identifier")
            if inner is not None and inner.type != "identifier":
                self._statement(inner, parent, exported, class_ctx)

    def _parse_export(self, node: Node, parent: str | None, class_ctx: str | None) -> None:
        is_default = any(child.type == "default" for child in node.children)
        declaration = None
        for child in node.children:
            if child.type in DECLARATION_TYPES:
                declaration = child
                break
        string_node = _child_of_type(node, "string")
        clause = _child_of_type(node, "export_clause")
        if clause is not None:
            specs = []
            for spec in _named_children(clause):
                if spec.type != "export_specifier":
                    continue
                identifiers = [item for item in _named_children(spec) if item.type == "identifier"]
                if not identifiers:
                    continue
                local = _text(identifiers[0])
                alias = _text(identifiers[1]) if len(identifiers) > 1 else local
                if string_node is not None:
                    module = _string_value(string_node) or ""
                    self.raw.exports.append(RawExport(
                        name=alias, local_name=alias, kind="reexport",
                        source_module=module, source_name=local,
                        **{k: v for k, v in _loc(node, self.lines_bytes).items()},
                    ))
                    specs.append({"name": local, "alias": local, "kind": "symbol"})
                else:
                    self.raw.exports.append(RawExport(
                        name=alias, local_name=local, kind="local",
                        **{k: v for k, v in _loc(node, self.lines_bytes).items()},
                    ))
            if string_node is not None:
                module = _string_value(string_node) or ""
                self.imported_modules.add(module.split("/")[0])
                self.raw.imports.append(RawImport(
                    module=module, names=specs, is_reexport=True,
                    **{k: v for k, v in _loc(node, self.lines_bytes).items()},
                    snippet=_snippet(self.lines, node.start_point[0] + 1, node.end_point[0] + 1),
                ))
            return
        if string_node is not None:
            module = _string_value(string_node) or ""
            self.imported_modules.add(module.split("/")[0])
            self.raw.imports.append(RawImport(
                module=module, names=[{"name": "*", "alias": "*", "kind": "namespace"}], is_reexport=True,
                **{k: v for k, v in _loc(node, self.lines_bytes).items()},
                snippet=_snippet(self.lines, node.start_point[0] + 1, node.end_point[0] + 1),
            ))
            return
        if declaration is not None:
            if declaration.type == "function_declaration":
                symbol = self._function(declaration, parent, True, class_ctx)
                if symbol is not None:
                    symbol.properties["default_export"] = is_default
                if is_default and symbol:
                    self._add_export("default", symbol.qualname, symbol.kind, node)
            elif declaration.type == "class_declaration":
                symbol = self._class(declaration, parent, True)
                if symbol is not None:
                    symbol.properties["default_export"] = is_default
                if is_default and symbol:
                    self._add_export("default", symbol.qualname, "Class", node)
            elif declaration.type == "interface_declaration":
                symbol = self._interface(declaration, parent, True)
                if symbol:
                    self._add_export(symbol.name, symbol.qualname, "Interface", node)
            elif declaration.type == "type_alias_declaration":
                symbol = self._type_alias(declaration, parent, True)
                if symbol:
                    self._add_export(symbol.name, symbol.qualname, "Interface", node)
            elif declaration.type == "lexical_declaration":
                symbols = self._lexical(declaration, parent, True, class_ctx)
                if is_default and symbols:
                    self._add_export("default", symbols[0].qualname, symbols[0].kind, node)
                for symbol in symbols:
                    if symbol.kind not in {"Function", "Component", "Test", "Class", "Variable"}:
                        continue
                    self._add_export("default" if is_default else symbol.name, symbol.qualname, symbol.kind, node)
            elif declaration.type == "ambient_declaration":
                self._statement(declaration, parent, True, class_ctx)
            return
        # export default <expression>
        if is_default:
            named = _named_children(node)
            expression = next((item for item in named if item.type not in {"export", "default"}), None)
            if expression is not None:
                if expression.type in {"identifier", "member_expression"}:
                    local = _text(expression).rsplit(".", 1)[-1]
                    self._add_export("default", local, "symbol", node)
                elif expression.type in FUNCTION_VALUE_TYPES:
                    name = _default_export_name(self.path)
                    symbol = self._function(expression, None, False, None, name_override=name, default=True)
                    if symbol:
                        self._add_export("default", symbol.qualname, symbol.kind, node)
                elif expression.type == "class":
                    name = _default_export_name(self.path)
                    symbol = self._class(expression, None, False, name_override=name)
                    if symbol:
                        self._add_export("default", symbol.qualname, "Class", node)
                elif expression.type == "call_expression":
                    local = _text(expression)
                    self._add_export("default", local, "symbol", node)

    def _add_export(self, name: str, local: str, kind: str, node: Node) -> None:
        self.raw.exports.append(RawExport(
            name=name, local_name=local, kind=kind,
            **{k: v for k, v in _loc(node, self.lines_bytes).items()},
        ))

    def _parse_import(self, node: Node) -> None:
        string_node = _child_of_type(node, "string")
        module = _string_value(string_node)
        if module is None:
            return
        clause = _child_of_type(node, "import_clause")
        is_type = any(child.type == "type" for child in node.children[:3])
        names: list[dict[str, Any]] = []
        if clause is not None:
            for child in _named_children(clause):
                if child.type == "identifier":
                    names.append({"name": "default", "alias": _text(child), "kind": "default"})
                elif child.type == "namespace_import":
                    ids = [item for item in _named_children(child) if item.type == "identifier"]
                    alias = _text(ids[-1]) if ids else _text(child).replace("*", "").replace("as", "").strip()
                    names.append({"name": "*", "alias": alias, "kind": "namespace"})
                elif child.type == "named_imports":
                    for specifier in _named_children(child):
                        if specifier.type != "import_specifier":
                            continue
                        identifiers = [item for item in _named_children(specifier) if item.type == "identifier"]
                        if not identifiers:
                            continue
                        imported = _text(identifiers[0])
                        alias = _text(identifiers[1]) if len(identifiers) > 1 else imported
                        names.append({"name": imported, "alias": alias, "kind": "named"})
        self.raw.imports.append(RawImport(
            module=module, names=names, is_type_only=is_type,
            **{k: v for k, v in _loc(node, self.lines_bytes).items()},
            snippet=_snippet(self.lines, node.start_point[0] + 1, node.end_point[0] + 1),
        ))
        self.imported_modules.add(module.split("/")[0].lstrip("@"))

    def _function(self, node: Node, parent: str | None, exported: bool, class_ctx: str | None,
                  name_override: str | None = None, default: bool = False, kind_override: str | None = None) -> RawSymbol | None:
        if node.type == "function_declaration":
            name_node = _child_of_type(node, "identifier")
            name = _text(name_node) if name_node is not None else name_override
        else:
            name_node = _child_of_type(node, "identifier")
            name = name_override or (_text(name_node) if name_node is not None else None)
        if not name:
            return None
        name = name.strip()
        is_async = any(child.type == "async" for child in node.children)
        formal = _child_of_type(node, "formal_parameters")
        params = _extract_params(formal)
        return_node = _child_of_type(node, "type_annotation")
        returns = _type_text(return_node)
        kind = kind_override or ("Function")
        if kind_override is None:
            if self.is_test_file and (name.lower().startswith("test") or name.lower().startswith("it")):
                kind = "Test"
            elif _is_component(name, node):
                kind = "Component"
                self.raw.has_jsx = True
        qualname = f"{parent}.{name}" if parent else name
        loc = _loc(node, self.lines_bytes)
        symbol = RawSymbol(
            kind=kind, name=name, qualname=qualname, parent_qualname=parent,
            params=params, returns=returns, is_async=is_async,
            docstring=_leading_comment(self.lines, loc["start_line"]),
            start_line=loc["start_line"], end_line=loc["end_line"],
            start_column=loc["start_column"], end_column=loc["end_column"],
            exported=exported,
            properties={
                "default_export": default,
                "anonymous": name_override is not None and _child_of_type(node, "identifier") is None,
                "engine": self.raw.engine,
            },
        )
        if self.is_test_file:
            symbol.properties["test_file"] = True
        self.raw.symbols.append(symbol)
        self._symbol_nodes[node.id] = symbol
        self.names_by_node[node.id] = qualname
        if exported:
            symbol.exported = True
        # nested declarations inside the body
        body = _child_of_type(node, "statement_block")
        if body is not None:
            self._scan_nested(body, qualname)
        return symbol

    def _class(self, node: Node, parent: str | None, exported: bool, name_override: str | None = None) -> RawSymbol | None:
        name_node = _child_of_type(node, "type_identifier", "identifier")
        name = name_override or (_text(name_node) if name_node is not None else None)
        if not name:
            return None
        qualname = f"{parent}.{name}" if parent else name
        loc = _loc(node, self.lines_bytes)
        body = _child_of_type(node, "class_body")
        bases: list[str] = []
        implements: list[str] = []
        heritage = _child_of_type(node, "class_heritage")
        if heritage is not None:
            extends_clause = _child_of_type(heritage, "extends_clause")
            if extends_clause is not None:
                named = _named_children(extends_clause)
                if named:
                    bases.append(_short(_text(named[0]), 200))
            implements_clause = _child_of_type(heritage, "implements_clause")
            if implements_clause is not None:
                for item in _named_children(implements_clause):
                    implements.append(_short(_text(item), 200))
        fields: list[dict[str, Any]] = []
        methods: list[RawSymbol] = []
        if body is not None:
            for child in _named_children(body):
                if child.type == "method_definition":
                    symbol = self._method(child, qualname, name)
                    if symbol:
                        methods.append(symbol)
                elif child.type in {"public_field_definition", "property_declaration", "field_definition"}:
                    field_name_node = _child_of_type(child, "property_identifier", "private_property_identifier", "identifier")
                    field_name = _text(field_name_node)
                    annotation = _type_text(_child_of_type(child, "type_annotation"))
                    value_node = _named_children(child)[-1] if _named_children(child) else None
                    value_preview = _short(_text(value_node), 120) if value_node is not None and value_node.type not in {"type_annotation"} else None
                    if field_name:
                        fields.append({"name": field_name, "type": annotation, "default": value_preview})
                        field_loc = _loc(child, self.lines_bytes)
                        self.raw.variables.append(RawVariable(
                            name=field_name, qualname=f"{qualname}.{field_name}", parent_qualname=qualname,
                            scope="class", annotation=annotation, value_preview=value_preview,
                            **field_loc,
                        ))
                        if value_node is not None and value_node.type in {"new_expression", "call_expression"}:
                            self.raw.assignments.append(RawAssignment(
                                scope_qualname=qualname, target=field_name,
                                value_name=_short(_text(value_node), 100), start_line=field_loc["start_line"],
                                is_call=value_node.type == "call_expression",
                                call_name=_short(_text(_child_of_type(value_node, "identifier", "member_expression") or value_node), 100),
                            ))
        symbol = RawSymbol(
            kind="Class", name=name, qualname=qualname, parent_qualname=parent,
            params=[], returns=None, docstring=_leading_comment(self.lines, loc["start_line"]),
            exported=exported, **loc,
            properties={"bases": bases, "implements": implements, "fields": fields, "engine": self.raw.engine},
        )
        self.raw.symbols.append(symbol)
        self._symbol_nodes[node.id] = symbol
        self.names_by_node[node.id] = qualname
        for base in bases:
            self.raw.refs.append(RawRef(
                source_qualname=qualname, target_name=base.rsplit(".", 1)[-1], kind="extends",
                receiver=base, **{k: v for k, v in loc.items()},
                snippet=_snippet(self.lines, loc["start_line"], loc["start_line"]),
            ))
        for interface in implements:
            self.raw.refs.append(RawRef(
                source_qualname=qualname, target_name=interface.rsplit(".", 1)[-1], kind="implements",
                receiver=interface, **{k: v for k, v in loc.items()},
                snippet=_snippet(self.lines, loc["start_line"], loc["start_line"]),
            ))
        if body is not None:
            self._scan_nested(body, qualname, class_ctx=name)
        return symbol

    def _method(self, node: Node, class_qualname: str, class_name: str) -> RawSymbol | None:
        name_node = _child_of_type(node, "property_identifier", "private_property_identifier", "string", "identifier")
        name = _text(name_node).strip("\"'#") if name_node is not None else None
        if not name:
            return None
        formal = _child_of_type(node, "formal_parameters")
        params = _extract_params(formal)
        returns = _type_text(_child_of_type(node, "type_annotation"))
        loc = _loc(node, self.lines_bytes)
        qualname = f"{class_qualname}.{name}"
        symbol = RawSymbol(
            kind="Method", name=name, qualname=qualname, parent_qualname=class_qualname,
            params=params, returns=returns,
            is_async=any(child.type == "async" for child in node.children),
            docstring=_leading_comment(self.lines, loc["start_line"]),
            start_line=loc["start_line"], end_line=loc["end_line"],
            start_column=loc["start_column"], end_column=loc["end_column"],
            exported=False,
            properties={
                "is_constructor": name == "constructor",
                "is_static": any(child.type == "static" for child in node.children),
                "is_getter": any(child.type == "get" for child in node.children),
                "is_setter": any(child.type == "set" for child in node.children),
                "class": class_name,
                "engine": self.raw.engine,
            },
        )
        self.raw.symbols.append(symbol)
        self._symbol_nodes[node.id] = symbol
        self.names_by_node[node.id] = qualname
        # constructor parameter properties become class fields
        if name == "constructor" and formal is not None:
            for param in _named_children(formal):
                if param.type not in {"required_parameter", "optional_parameter"}:
                    continue
                has_modifier = any(child.type in {"accessibility_modifier", "readonly"} for child in param.children)
                if has_modifier:
                    named = _named_children(param)
                    pattern = next((item for item in named if item.type in {"identifier", "object_pattern"}), None)
                    if pattern is not None:
                        field_name = _param_name(pattern)
                        annotation = _type_text(_child_of_type(param, "type_annotation"))
                        ploc = _loc(param, self.lines_bytes)
                        self.raw.variables.append(RawVariable(
                            name=field_name, qualname=f"{class_qualname}.{field_name}",
                            parent_qualname=class_qualname, scope="class", annotation=annotation,
                            value_preview=None, **ploc,
                        ))
        body = _child_of_type(node, "statement_block")
        if body is not None:
            self._scan_nested(body, qualname, class_ctx=class_name)
        return symbol

    def _interface(self, node: Node, parent: str | None, exported: bool) -> RawSymbol | None:
        name_node = _child_of_type(node, "type_identifier")
        name = _text(name_node)
        if not name:
            return None
        qualname = f"{parent}.{name}" if parent else name
        loc = _loc(node, self.lines_bytes)
        extends: list[str] = []
        extends_clause = _child_of_type(node, "extends_type_clause")
        if extends_clause is not None:
            for item in _named_children(extends_clause):
                if item.type in {"type_identifier", "generic_type"}:
                    extends.append(_short(_text(item), 200))
        fields = []
        body = _child_of_type(node, "interface_body")
        if body is not None:
            for child in _named_children(body):
                if child.type in {"property_signature", "method_signature"}:
                    name_node = _child_of_type(child, "property_identifier", "identifier")
                    if name_node is None:
                        continue
                    fields.append({
                        "name": _text(name_node),
                        "type": _type_text(_child_of_type(child, "type_annotation")),
                        "kind": "method" if child.type == "method_signature" else "property",
                    })
        symbol = RawSymbol(
            kind="Interface", name=name, qualname=qualname, parent_qualname=parent,
            docstring=_leading_comment(self.lines, loc["start_line"]), exported=exported,
            **loc, properties={"extends": extends, "fields": fields, "engine": self.raw.engine},
        )
        self.raw.symbols.append(symbol)
        self._symbol_nodes[node.id] = symbol
        self.names_by_node[node.id] = qualname
        for base in extends:
            self.raw.refs.append(RawRef(
                source_qualname=qualname, target_name=base.rsplit(".", 1)[-1], kind="extends",
                receiver=base, **{k: v for k, v in loc.items()},
                snippet=_snippet(self.lines, loc["start_line"], loc["start_line"]),
            ))
        return symbol

    def _type_alias(self, node: Node, parent: str | None, exported: bool) -> RawSymbol | None:
        name_node = _child_of_type(node, "type_identifier")
        name = _text(name_node)
        if not name:
            return None
        qualname = f"{parent}.{name}" if parent else name
        loc = _loc(node, self.lines_bytes)
        fields = []
        object_type = _child_of_type(node, "object_type")
        if object_type is not None:
            for child in _named_children(object_type):
                if child.type == "property_signature":
                    prop = _child_of_type(child, "property_identifier", "identifier")
                    if prop is not None:
                        fields.append({
                            "name": _text(prop),
                            "type": _type_text(_child_of_type(child, "type_annotation")),
                            "kind": "property",
                        })
        symbol = RawSymbol(
            kind="Interface", name=name, qualname=qualname, parent_qualname=parent,
            docstring=_leading_comment(self.lines, loc["start_line"]), exported=exported,
            **loc, properties={"type_alias": True, "fields": fields, "engine": self.raw.engine},
        )
        self.raw.symbols.append(symbol)
        self._symbol_nodes[node.id] = symbol
        self.names_by_node[node.id] = qualname
        return symbol

    def _lexical(self, node: Node, parent: str | None, exported: bool, class_ctx: str | None) -> list[RawSymbol]:
        symbols: list[RawSymbol] = []
        for declarator in _named_children(node):
            if declarator.type != "variable_declarator":
                continue
            name_node = _child_of_type(declarator, "identifier", "object_pattern", "array_pattern")
            value_node = None
            named = _named_children(declarator)
            if len(named) >= 2:
                value_node = named[-1]
            if name_node is None:
                continue
            name = _text(name_node)
            if value_node is None:
                continue
            # CommonJS require
            if value_node.type == "call_expression" and _short(_text(_child_of_type(value_node, "identifier") or value_node), 20) == "require":
                args = _child_of_type(value_node, "arguments")
                arg = _named_children(args)[0] if args is not None and _named_children(args) else None
                module = _string_value(arg)
                if module:
                    names: list[dict[str, Any]] = []
                    if name.startswith("{"):
                        for part in name.strip("{} ").split(","):
                            part = part.strip()
                            if not part:
                                continue
                            bits = [b.strip() for b in part.split(":")]
                            names.append({"name": bits[0], "alias": bits[1] if len(bits) > 1 else bits[0], "kind": "named"})
                    elif name.startswith("["):
                        pass
                    else:
                        names.append({"name": "default", "alias": name, "kind": "default"})
                    self.raw.imports.append(RawImport(
                        module=module, names=names,
                        **{k: v for k, v in _loc(declarator, self.lines_bytes).items()},
                        snippet=_snippet(self.lines, declarator.start_point[0] + 1, declarator.end_point[0] + 1),
                    ))
                    self.imported_modules.add(module.split("/")[0])
                    continue
            if value_node.type in FUNCTION_VALUE_TYPES:
                if name.startswith("{"):
                    continue
                symbol = self._function(
                    value_node, parent, exported, class_ctx,
                    name_override=name if value_node.type == "function_expression" and not _child_of_type(value_node, "identifier") else None,
                ) if value_node.type == "function_expression" else self._arrow_symbol(value_node, name, parent, exported, class_ctx)
                if symbol:
                    symbols.append(symbol)
                continue
            # top-level / class-level variables only
            if (parent is None or class_ctx is not None) and not name.startswith(("{", "[")):
                loc = _loc(declarator, self.lines_bytes)
                annotation = _type_text(_child_of_type(declarator, "type_annotation"))
                value_preview = _short(_text(value_node), 160)
                if parent is None:
                    self.raw.variables.append(RawVariable(
                        name=name, qualname=name, parent_qualname=None, scope="module",
                        annotation=annotation, value_preview=value_preview, **loc,
                    ))
                if exported:
                    symbols.append(RawSymbol(
                        kind="Variable", name=name, qualname=f"{parent}.{name}" if parent else name,
                        parent_qualname=parent, params=[], returns=None,
                        start_line=loc["start_line"], end_line=loc["end_line"],
                        start_column=loc["start_column"], end_column=loc["end_column"],
                        exported=True, properties={"value_preview": value_preview, "annotation": annotation},
                    ))
            if value_node.type in {"new_expression", "call_expression"}:
                scope = self._caller_for(declarator)
                self.raw.assignments.append(RawAssignment(
                    scope_qualname=scope, target=name,
                    value_name=_short(_text(value_node), 100), start_line=declarator.start_point[0] + 1,
                    is_call=value_node.type == "call_expression",
                    call_name=_short(_text(_child_of_type(value_node, "identifier", "member_expression") or value_node), 120),
                ))
        return [symbol for symbol in symbols if symbol is not None]

    def _arrow_symbol(self, node: Node, name: str, parent: str | None, exported: bool, class_ctx: str | None) -> RawSymbol | None:
        symbol = self._function(node, parent, exported, class_ctx, name_override=name)
        if symbol is None:
            return None
        return symbol

    def _scan_nested(self, body: Node, parent: str, class_ctx: str | None = None) -> None:
        for child in _named_children(body):
            if child.type == "function_declaration":
                self._function(child, parent, False, class_ctx)
            elif child.type == "class_declaration":
                self._class(child, parent, False)
            elif child.type in {"lexical_declaration", "variable_declaration"}:
                self._lexical(child, parent, False, class_ctx)
            elif child.type in {"statement_block", "if_statement", "for_statement", "for_in_statement", "while_statement", "try_statement", "switch_statement", "switch_case", "catch_clause", "finally_clause", "else_clause"}:
                for nested in _named_children(child):
                    if nested.type in {"statement_block", "if_statement", "for_statement", "for_in_statement", "while_statement", "try_statement", "switch_statement", "switch_case", "catch_clause", "finally_clause", "else_clause"}:
                        self._scan_nested(nested, parent, class_ctx)
                    elif nested.type == "function_declaration":
                        self._function(nested, parent, False, class_ctx)
                    elif nested.type == "class_declaration":
                        self._class(nested, parent, False)
                    elif nested.type in {"lexical_declaration", "variable_declaration"}:
                        self._lexical(nested, parent, False, class_ctx)
            elif child.type in {"arrow_function", "function_expression"}:
                continue

    # ---------------------------------------------------------------- calls/refs
    def _caller_for(self, node: Node) -> str | None:
        current = node
        while current is not None:
            if current.id in self.names_by_node and current.type in {"function_declaration", "method_definition", "arrow_function", "function_expression"}:
                return self.names_by_node[current.id]
            current = current.parent
        return None

    def _collect_calls(self, root: Node) -> None:
        for node in self._walk_nodes(root):
            if node.type not in {"call_expression", "new_expression"}:
                continue
            if node.id in self._route_call_nodes:
                continue
            self._one_call(node)

    def _walk_nodes(self, root: Node):
        stack = [root]
        while stack:
            node = stack.pop()
            yield node
            stack.extend(reversed(node.children))

    def _one_call(self, node: Node) -> None:
        caller = self._caller_for(node)
        if node.type == "new_expression":
            constructor = _child_of_type(node, "identifier", "member_expression")
            target_expr = _short(_text(constructor), 200) if constructor is not None else ""
            name = target_expr.rsplit(".", 1)[-1]
            receiver = target_expr.rsplit(".", 1)[0] if "." in target_expr else None
            args_node = _child_of_type(node, "arguments")
            is_new = True
        else:
            func = _child_of_type(
                node, "import", "identifier", "member_expression", "call_expression",
                "parenthesized_expression",
            )
            if func is not None and func.type == "import":
                self._dynamic_import(node)
                return
            target_expr = _short(_text(func), 200) if func is not None else ""
            name = target_expr.rsplit(".", 1)[-1].strip()
            if name.endswith(")"):
                name = name.split("(")[0].rsplit(".", 1)[-1]
            receiver = target_expr.rsplit(".", 1)[0] if "." in target_expr else None
            # `import("x").then(cb)` is a dynamic import, not a call to `then`.
            if receiver and "import(" in receiver:
                return
            args_node = _child_of_type(node, "arguments")
            is_new = False
            if target_expr in {"require", "module.require"}:
                return
        args: list[str] = []
        keywords: list[str] = []
        if args_node is not None:
            for arg in _named_children(args_node):
                if arg.type == "spread_element":
                    args.append("*" + _short(_text(arg), 100))
                elif arg.type == "object":
                    text = _short(_text(arg), 200)
                    keywords.extend(re.findall(r"(?:^|[{,])\s*([A-Za-z_$][\w$]*)\s*:", text)[:10])
                    args.append(text)
                elif arg.type == "comment":
                    continue
                else:
                    args.append(_short(_text(arg), 200))
        assigned_to = None
        parent = node.parent
        seen_await = False
        probe = node
        while probe.parent is not None and probe.parent.type in {"await_expression", "parenthesized_expression", "as_expression", "satisfies_expression"}:
            if probe.parent.type == "await_expression":
                seen_await = True
            probe = probe.parent
        parent = probe.parent
        if parent is not None:
            if parent.type == "variable_declarator":
                name_node = _child_of_type(parent, "identifier", "object_pattern", "array_pattern")
                assigned_to = _short(_text(name_node), 100) if name_node is not None else None
            elif parent.type == "assignment_expression":
                left = parent.child_by_field_name("left") or _named_children(parent)[0] if _named_children(parent) else None
                assigned_to = _short(_text(left), 100) if left is not None else None
            elif parent.type == "return_statement":
                assigned_to = "return"
        loc = _loc(node, self.lines_bytes)
        self.raw.calls.append(RawCall(
            caller_qualname=caller, target_expr=target_expr or name, receiver=receiver, name=name,
            args=args, keywords=keywords, assigned_to=assigned_to, awaited=seen_await or any(c.type == "await" for c in node.children),
            is_new=is_new,
            **loc, snippet=_snippet(self.lines, loc["start_line"], loc["end_line"]),
        ))
        self._detect_api(node, caller, name, receiver, args, loc)
        self._detect_db(node, caller, name, receiver, args, loc)

    def _dynamic_import(self, node: Node) -> None:
        """Record `import("x")` so lazy imports can bind cross-file calls.

        Dynamic imports deliberately do not become file-level IMPORTS edges;
        they only contribute call/resolution bindings.
        """
        args = _child_of_type(node, "arguments")
        children = _named_children(args) if args is not None else []
        module = _string_value(children[0]) if children else None
        if not module:
            return
        names = self._dynamic_import_names(node)
        if not names:
            return
        loc = _loc(node, self.lines_bytes)
        self.raw.dynamic_imports.append(RawImport(
            module=module, names=names, is_dynamic=True, **loc,
            snippet=_snippet(self.lines, loc["start_line"], loc["end_line"]),
        ))
        self.imported_modules.add(module.split("/")[0].lstrip("@"))

    def _dynamic_import_names(self, node: Node) -> list[dict[str, Any]]:
        # import("x").then((mod) => ...) / .then(({ a }) => ...)
        member = node.parent
        if member is not None and member.type == "member_expression":
            prop = member.child_by_field_name("property")
            call = member.parent
            if _text(prop) == "then" and call is not None and call.type == "call_expression":
                args = _child_of_type(call, "arguments")
                children = _named_children(args) if args is not None else []
                callback = children[0] if children else None
                if callback is not None and callback.type in {"arrow_function", "function_expression"}:
                    names = _pattern_names(
                        _parameter_pattern(_child_of_type(callback, "formal_parameters"))
                    )
                    if names:
                        return names
        declarator = node
        while declarator is not None and declarator.type not in {
            "variable_declarator", "assignment_expression", "program", "statement_block",
        }:
            declarator = declarator.parent
        if declarator is not None and declarator.type == "variable_declarator":
            pattern = declarator.child_by_field_name("name")
            if pattern is None:
                pattern = _child_of_type(
                    declarator, "identifier", "object_pattern", "array_pattern",
                )
            if pattern is not None:
                if pattern.type in {"identifier", "object_pattern"}:
                    return _pattern_names(pattern)
                if pattern.type == "array_pattern":
                    index = self._array_index_for(declarator, node)
                    patterns = _named_children(pattern)
                    if index is not None and index < len(patterns):
                        return _pattern_names(patterns[index])
        return []

    def _array_index_for(self, declarator: Node, node: Node) -> int | None:
        """Position of this import inside `Promise.all([import(a), import(b)])`."""
        named = _named_children(declarator)
        value = named[-1] if named else None
        array = _descendant_of_type(value, "array")
        if array is None:
            return None
        for index, child in enumerate(_named_children(array)):
            if child.start_byte <= node.start_byte and node.end_byte <= child.end_byte:
                return index
        return None

    def _detect_api(self, node: Node, caller: str | None, name: str, receiver: str | None, args: list[str], loc: dict[str, int]) -> None:
        if not args:
            return
        root = (receiver or name).split(".")[0]
        if root not in HTTP_CLIENT_ROOTS and not (name in JS_HTTP_METHODS and receiver and receiver.split(".")[0] in {"axios", "http", "https", "client", "api"}):
            return
        url = args[0].strip()
        if url.startswith(("'", '"', "`")):
            url = url[1:-1]
        if not (url.startswith("http://") or url.startswith("https://") or url.startswith("/")):
            return
        method = name.upper() if name in JS_HTTP_METHODS else "GET"
        if name == "request":
            method = "GET"
        self.raw.api_requests.append(RawAPIRequest(
            caller_qualname=caller, method=method, url=url[:500], library=root,
            **loc, snippet=_snippet(self.lines, loc["start_line"], loc["end_line"]),
        ))

    def _detect_db(self, node: Node, caller: str | None, name: str, receiver: str | None, args: list[str], loc: dict[str, int]) -> None:
        operation = None
        table = None
        confidence = 0.7
        if receiver:
            parts = receiver.split(".")
            if parts[0] in {"prisma", "tx"} and len(parts) >= 2:
                table = parts[-1]
                if name in PRISMA_READ:
                    operation = "read"
                elif name in PRISMA_WRITE:
                    operation = "write"
                confidence = 0.85
            elif len(parts) == 1 and parts[0][:1].isupper() and (name in AGGREGATE_READ or name in AGGREGATE_WRITE):
                if self.imported_modules & {"mongoose", "sequelize", "typeorm", "drizzle-orm"} or "models" in receiver.lower():
                    table = parts[0]
                    operation = "write" if name in AGGREGATE_WRITE else "read"
                    confidence = 0.65
            elif "from(" in receiver and name in {"select", "insert", "update", "delete", "upsert"}:
                match = re.search(r"from\(\s*[\"']([^\"']+)[\"']", receiver)
                if match:
                    table = match.group(1)
                    operation = "write" if name in {"insert", "update", "delete", "upsert"} else "read"
                    confidence = 0.75
        if name in {"insert", "select", "update", "delete"} and args and not receiver:
            # drizzle: db.insert(users)
            table = args[0].strip().strip("'\"") if args else None
            operation = "write" if name in {"insert", "update", "delete"} else "read"
            confidence = 0.6
        sql = next((arg for arg in args if re.search(r"(?i)\b(select|insert|update|delete)\b", arg)), None)
        if sql:
            sql_text = sql.strip("'\"` ")
            match = re.search(r"(?is)\b(?:from|into|update|table)\s+[\"`\[]?([a-zA-Z_][\w.]*)", sql_text)
            if match:
                table = match.group(1).split(".")[-1]
                first = sql_text.split(None, 1)[0].lower()
                operation = "write" if first in {"insert", "update", "delete", "create", "drop", "alter", "replace"} else "read"
                confidence = 0.8
        if table and operation:
            self.raw.db_operations.append(RawDBOperation(
                caller_qualname=caller, operation=operation, table=table, model=None,
                confidence=confidence, origin="heuristic",
                **loc, snippet=_snippet(self.lines, loc["start_line"], loc["end_line"]),
            ))

    # -------------------------------------------------------------------- JSX
    def _collect_jsx(self, root: Node) -> None:
        for node in self._walk_nodes(root):
            if node.type not in {"jsx_self_closing_element", "jsx_opening_element"}:
                continue
            tag = _child_of_type(node, "identifier", "member_expression")
            if tag is None:
                continue
            tag_text = _short(_text(tag), 120)
            if not tag_text or not tag_text[0].isupper():
                continue
            if tag_text in {"Route", "Routes", "Router", "BrowserRouter", "Switch"}:
                continue
            caller = self._caller_for(node)
            loc = _loc(node, self.lines_bytes)
            simple = tag_text.rsplit(".", 1)[-1]
            self.raw.refs.append(RawRef(
                source_qualname=caller, target_name=simple, kind="jsx", receiver=tag_text,
                **loc, snippet=_snippet(self.lines, loc["start_line"], loc["end_line"]),
            ))
            self.raw.has_jsx = True

    # ------------------------------------------------------------------ routes
    def _collect_routes(self, root: Node) -> None:
        for node in self._walk_nodes(root):
            if node.type == "call_expression":
                self._detect_express_route(node)
            elif node.type in {"jsx_self_closing_element", "jsx_element"}:
                self._detect_jsx_route(node)

    def _detect_express_route(self, node: Node) -> None:
        func = _child_of_type(node, "member_expression")
        if func is None:
            return
        receiver_node = func.child_by_field_name("object") or _named_children(func)[0] if _named_children(func) else None
        property_node = func.child_by_field_name("property") or (_named_children(func)[-1] if len(_named_children(func)) > 1 else None)
        if receiver_node is None or property_node is None:
            return
        receiver_text = _text(receiver_node)
        method = _text(property_node)
        if method not in JS_HTTP_METHODS:
            return
        if receiver_text.split(".")[-1] not in EXPRESS_RECEIVERS and not receiver_text.endswith("Router"):
            return
        args_node = _child_of_type(node, "arguments")
        args = _named_children(args_node) if args_node is not None else []
        if not args:
            return
        route_path = _string_value(args[0])
        if not route_path or not route_path.startswith("/"):
            return
        handler_node = None
        for arg in args[1:]:
            if arg.type in FUNCTION_VALUE_TYPES:
                handler_node = arg
                break
        loc = _loc(node, self.lines_bytes)
        handler_qualname = None
        if handler_node is not None:
            handler_qualname = f"__route_handler_{method.upper()}_{_snake_case(route_path.strip('/').replace('/', '_').replace(':', '').replace('*', 'any')) or 'root'}_{loc['start_line']}"
            symbol = self._function(
                handler_node, None, False, None,
                name_override=_route_handler_name(method, route_path, loc["start_line"]),
                kind_override="Function",
            )
            if symbol is not None:
                symbol.qualname = handler_qualname
                symbol.properties.update({"inline_route_handler": True, "route": f"{method.upper()} {route_path}", "synthesized": True})
                self.names_by_node[handler_node.id] = handler_qualname
                handler_qualname = symbol.qualname
        self.raw.routes.append(RawRoute(
            framework="Express", method=method.upper(), path=route_path,
            handler_name=handler_qualname, confidence=0.95, origin="static",
            **loc, snippet=_snippet(self.lines, loc["start_line"], loc["end_line"]),
            properties={"inline_handler": handler_node is not None, "receiver": receiver_text},
        ))
        self._route_call_nodes.add(node.id)

    def _jsx_attr(self, node: Node, name: str) -> Node | None:
        for child in _named_children(node):
            if child.type == "jsx_attribute":
                named = _named_children(child)
                if named and _text(named[0]) == name:
                    return named[1] if len(named) > 1 else None
        return None

    def _detect_jsx_route(self, node: Node) -> None:
        tag = _child_of_type(node, "identifier")
        if tag is None or _text(tag) != "Route":
            return
        path_node = self._jsx_attr(node, "path")
        path = _string_value(path_node) if path_node is not None else None
        if not path:
            return
        component = None
        element_node = self._jsx_attr(node, "element")
        if element_node is not None:
            jsx = _descendant_of_type(element_node, "jsx_self_closing_element", "jsx_opening_element")
            if jsx is not None:
                tag_node = _child_of_type(jsx, "identifier", "member_expression")
                if tag_node is not None:
                    component = _text(tag_node)
        if component is None:
            component_node = self._jsx_attr(node, "component")
            component = _text(component_node) if component_node is not None else None
        loc = _loc(node, self.lines_bytes)
        self.raw.routes.append(RawRoute(
            framework="React Router", method="PAGE", path=path,
            handler_name=component.rsplit(".", 1)[-1] if component else None,
            confidence=0.9, origin="static",
            **loc, snippet=_snippet(self.lines, loc["start_line"], loc["end_line"]),
            properties={"component": component, "convention": "jsx-route"},
        ))

    def _nextjs_routes(self) -> None:
        normalized = self.path.replace("\\", "/")
        basename = normalized.rsplit("/", 1)[-1]
        stem = basename.rsplit(".", 1)[0]
        next_methods = {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}
        if stem == "route" and ("/app/" in f"/{normalized}" or normalized.startswith("src/app/")):
            match = re.search(r"(?:^|/)app/(.*)/route\.[jt]sx?$", normalized)
            if match:
                url = "/" + match.group(1)
                url = re.sub(r"/\([^)]*\)", "", url).replace("/api/", "/api/")
                for symbol in self.raw.symbols:
                    if symbol.parent_qualname is None and symbol.name.upper() in next_methods:
                        self.raw.routes.append(RawRoute(
                            framework="Next.js", method=symbol.name.upper(), path=url or "/",
                            handler_name=symbol.qualname, confidence=0.9, origin="static",
                            start_line=symbol.start_line, end_line=symbol.end_line,
                            start_column=symbol.start_column, end_column=symbol.end_column,
                            snippet=_snippet(self.lines, symbol.start_line, symbol.start_line),
                            properties={"convention": "nextjs-app-router"},
                        ))
        if re.search(r"(?:^|/)pages/api/.*\.[jt]sx?$", normalized):
            url = re.sub(r"^(?:src/)?pages", "", normalized).rsplit(".", 1)[0]
            url = re.sub(r"/index$", "", url) or "/api"
            exported = next((symbol for symbol in self.raw.symbols if symbol.parent_qualname is None and symbol.properties.get("default_export")), None)
            self.raw.routes.append(RawRoute(
                framework="Next.js", method="ALL", path=url, handler_name=exported.qualname if exported else None,
                confidence=0.85, origin="static",
                start_line=1, end_line=1, start_column=0, end_column=0,
                snippet=_snippet(self.lines, 1, min(3, len(self.lines))),
                properties={"convention": "nextjs-pages-api"},
            ))
        # SvelteKit endpoints
        if basename.startswith("+server."):
            match = re.search(r"(?:^|/)routes/(.*)/\+server\.[jt]s$", normalized)
            if match:
                url = "/" + match.group(1)
                for symbol in self.raw.symbols:
                    if symbol.parent_qualname is None and symbol.name.upper() in next_methods:
                        self.raw.routes.append(RawRoute(
                            framework="SvelteKit", method=symbol.name.upper(), path=url,
                            handler_name=symbol.qualname, confidence=0.85, origin="static",
                            start_line=symbol.start_line, end_line=symbol.end_line,
                            start_column=symbol.start_column, end_column=symbol.end_column,
                            snippet=_snippet(self.lines, symbol.start_line, symbol.start_line),
                            properties={"convention": "sveltekit"},
                        ))

    def _finish_exports(self) -> None:
        for symbol in self.raw.symbols:
            if symbol.exported and symbol.parent_qualname is None and not symbol.properties.get("default_export"):
                exists = any(item.name == symbol.name and item.local_name == symbol.qualname for item in self.raw.exports)
                if not exists:
                    self.raw.exports.append(RawExport(
                        name=symbol.name, local_name=symbol.qualname, kind=symbol.kind,
                        start_line=symbol.start_line, end_line=symbol.end_line,
                        start_column=symbol.start_column, end_column=symbol.end_column,
                    ))
        for variable in self.raw.variables:
            if variable.scope == "module" and not variable.name.startswith("_"):
                exists = any(item.name == variable.name and item.local_name == variable.qualname for item in self.raw.exports)
                if not exists:
                    self.raw.exports.append(RawExport(
                        name=variable.name, local_name=variable.qualname, kind="variable",
                        start_line=variable.start_line, end_line=variable.end_line,
                        start_column=variable.start_column, end_column=variable.end_column,
                    ))


def analyze_js_ts(path: str, source: str, language: str) -> RawFile:
    try:
        return JsTsAnalyzer(path, source, language).analyze()
    except Exception as exc:  # defensive: always return an honest failed parse
        return RawFile(
            path=path, language=language,
            content_hash=hashlib.sha256(source.encode("utf-8", errors="replace")).hexdigest(),
            line_count=len(source.splitlines()), engine="tree-sitter",
            errors=[f"Analysis failed: {type(exc).__name__}: {exc}"],
        )
