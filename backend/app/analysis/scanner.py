from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass, field
from pathlib import Path

from pathspec import PathSpec

from ..config import MAX_FILE_BYTES, MAX_FILES, MAX_SCAN_SECONDS, MAX_TOTAL_SOURCE_BYTES
from ..security import is_secret_path, looks_binary

SOURCE_LANGUAGES = {
    ".py": "python",
    ".pyi": "python",
    ".js": "javascript",
    ".jsx": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".ts": "typescript",
    ".tsx": "tsx",
    ".vue": "vue",
    ".svelte": "svelte",
    ".go": "go",
    ".rs": "rust",
    ".java": "java",
    ".rb": "ruby",
    ".php": "php",
    ".cs": "csharp",
    ".sql": "sql",
}
ANALYZABLE_LANGUAGES = {"python", "javascript", "typescript", "tsx"}

CONFIG_LANGUAGES = {
    ".json": "json", ".jsonc": "jsonc", ".yaml": "yaml", ".yml": "yaml",
    ".toml": "toml", ".ini": "ini", ".cfg": "ini", ".conf": "config",
    ".md": "markdown", ".mdx": "markdown", ".txt": "text", ".xml": "xml",
    ".html": "html", ".css": "css", ".scss": "scss", ".sass": "sass", ".less": "less",
    ".sh": "shell", ".ps1": "powershell", ".bat": "batch", ".cmd": "batch",
    ".dockerfile": "docker", ".tf": "terraform", ".graphql": "graphql", ".gql": "graphql",
    ".proto": "protobuf", ".prisma": "prisma", ".lock": "lockfile",
}
SPECIAL_CONFIG_NAMES = {
    "dockerfile": "docker", "makefile": "makefile", "procfile": "config",
    "package.json": "json", "pyproject.toml": "toml", "requirements.txt": "text",
    "tsconfig.json": "json", "vite.config.ts": "typescript", "vite.config.js": "javascript",
    "next.config.js": "javascript", "next.config.mjs": "javascript", "readme.md": "markdown",
    "docker-compose.yml": "yaml", "docker-compose.yaml": "yaml", ".gitignore": "text",
}

DEFAULT_IGNORED_DIRS = {
    ".git", ".hg", ".svn", "node_modules", "bower_components", "dist", "build", "out",
    ".next", ".nuxt", ".svelte-kit", ".angular", ".cache", ".parcel-cache", ".turbo",
    "coverage", ".coverage", "__pycache__", ".venv", "venv", "env", ".tox", ".mypy_cache",
    ".pytest_cache", ".ruff_cache", ".ipynb_checkpoints", "site-packages", ".egg-info",
    "target", "vendor", ".terraform", ".idea", ".vscode", "Pods", "DerivedData",
}

MANIFEST_FILES = {
    "package.json", "requirements.txt", "pyproject.toml", "Pipfile", "poetry.lock",
    "setup.py", "setup.cfg", "Cargo.toml", "go.mod", "pom.xml", "build.gradle",
    "Gemfile", "composer.json", "mix.exs", "Dockerfile", "docker-compose.yml",
    "docker-compose.yaml", "tsconfig.json", "vite.config.ts", "vite.config.js",
    "next.config.js", "next.config.mjs", "prisma/schema.prisma", "alembic.ini",
}

KNOWN_FRAMEWORKS = {
    "fastapi": ("backend", "FastAPI"), "flask": ("backend", "Flask"),
    "django": ("backend", "Django"), "express": ("backend", "Express"),
    "nestjs": ("backend", "NestJS"), "@nestjs/core": ("backend", "NestJS"),
    "koa": ("backend", "Koa"), "fastify": ("backend", "Fastify"),
    "react": ("frontend", "React"), "vue": ("frontend", "Vue"),
    "svelte": ("frontend", "Svelte"), "next": ("frontend", "Next.js"),
    "nuxt": ("frontend", "Nuxt"), "@angular/core": ("frontend", "Angular"),
    "sqlalchemy": ("database", "SQLAlchemy"), "prisma": ("database", "Prisma"),
    "mongoose": ("database", "Mongoose"), "sequelize": ("database", "Sequelize"),
    "typeorm": ("database", "TypeORM"), "drizzle-orm": ("database", "Drizzle"),
    "psycopg2": ("database", "PostgreSQL"), "psycopg": ("database", "PostgreSQL"),
    "pymysql": ("database", "MySQL"), "redis": ("database", "Redis"),
    "pytest": ("testing", "Pytest"), "jest": ("testing", "Jest"),
    "vitest": ("testing", "Vitest"), "@playwright/test": ("testing", "Playwright"),
}


@dataclass
class ScannedFile:
    rel_path: str
    abs_path: str
    name: str
    language: str
    is_source: bool
    is_config: bool
    size: int
    mtime: float
    content: str | None = None
    read_error: str | None = None
    too_large: bool = False
    binary: bool = False
    unchanged: bool = False
    known_hash: str | None = None


@dataclass
class ScanResult:
    root: str
    files: list[ScannedFile] = field(default_factory=list)
    secrets_excluded: list[str] = field(default_factory=list)
    ignored_dirs: list[str] = field(default_factory=list)
    binary_skipped: int = 0
    large_skipped: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    truncated: bool = False
    total_bytes: int = 0
    elapsed_seconds: float = 0.0
    manifests: dict = field(default_factory=dict)
    dependencies: list[dict] = field(default_factory=list)
    frameworks: list[dict] = field(default_factory=list)
    gitignore_loaded: bool = False
    symlinks_skipped: int = 0


def _read_gitignore(directory: Path) -> PathSpec | None:
    path = directory / ".gitignore"
    if not path.is_file():
        return None
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return None
    return PathSpec.from_lines("gitwildmatch", lines)


def _is_ignored(rel_path: str, specs: list[tuple[str, PathSpec]]) -> bool:
    """Apply gitignore specs. `specs` pairs a root-relative base with its spec."""
    ignored = False
    for base_rel, spec in specs:
        if base_rel:
            prefix = base_rel.rstrip("/") + "/"
            if not rel_path.startswith(prefix):
                continue
            local = rel_path[len(prefix):]
        else:
            local = rel_path
        result = spec.check_file(local)
        if result.include is True:
            ignored = True
        elif result.include is False:
            ignored = False
    return ignored


def detect_language(name: str) -> tuple[str, bool, bool]:
    lower = name.lower()
    if lower in SPECIAL_CONFIG_NAMES:
        language = SPECIAL_CONFIG_NAMES[lower]
        return language, language in ANALYZABLE_LANGUAGES, True
    suffix = Path(lower).suffix
    if suffix in SOURCE_LANGUAGES:
        language = SOURCE_LANGUAGES[suffix]
        return language, language in ANALYZABLE_LANGUAGES, False
    if lower.startswith("dockerfile") or lower.startswith("docker-compose"):
        return "docker", False, True
    if suffix in CONFIG_LANGUAGES:
        return CONFIG_LANGUAGES[suffix], False, True
    if lower in {"license", "licence"}:
        return "text", False, True
    return "unknown", False, False


def _safe_read(path: Path, size: int) -> tuple[str | None, str | None, bool]:
    if size > MAX_FILE_BYTES:
        return None, None, True
    try:
        with path.open("rb") as handle:
            data = handle.read(MAX_FILE_BYTES + 1)
    except OSError as exc:
        return None, str(exc), False
    if len(data) > MAX_FILE_BYTES:
        return None, None, True
    if looks_binary(data[:8192], path.name):
        return None, None, False
    try:
        return data.decode("utf-8"), None, False
    except UnicodeDecodeError:
        try:
            return data.decode("utf-8", errors="replace"), None, False
        except Exception as exc:  # pragma: no cover - defensive
            return None, str(exc), False


def scan_project(
    root: str,
    known: dict[str, dict] | None = None,
    force_paths: set[str] | None = None,
) -> ScanResult:
    """Walk the project. With `known`, unchanged source files are not re-read.

    `known` maps project-relative paths to {"mtime": float, "size": int, "content_hash": str}.
    `force_paths` forces a re-read for specific files (used by the watcher).
    """
    started = time.monotonic()
    known = known or {}
    force_paths = force_paths or set()
    root_path = Path(root).resolve()
    result = ScanResult(root=str(root_path))

    specs: list[tuple[str, PathSpec]] = []
    root_spec = _read_gitignore(root_path)
    if root_spec is not None:
        specs.append(("", root_spec))
        result.gitignore_loaded = True

    stack: list[tuple[Path, list[tuple[str, PathSpec]]]] = [(root_path, specs)]

    def walk(directory: Path, active_specs: list[tuple[Path, PathSpec]]):
        nonlocal stack
        if time.monotonic() - started > MAX_SCAN_SECONDS:
            result.truncated = True
            return
        try:
            entries = sorted(os.scandir(directory), key=lambda e: (not e.is_dir(follow_symlinks=False), e.name.lower()))
        except OSError as exc:
            result.errors.append(f"{directory.relative_to(root_path).as_posix()}: {exc}")
            return

        local_specs = list(active_specs)
        nested_spec = _read_gitignore(directory)
        if nested_spec is not None and directory != root_path:
            try:
                base_rel = directory.relative_to(root_path).as_posix()
            except ValueError:
                base_rel = ""
            local_specs.append((base_rel, nested_spec))

        for entry in entries:
            if len(result.files) >= MAX_FILES:
                result.truncated = True
                return
            rel = entry.path[len(str(root_path)) + 1:].replace(os.sep, "/") if entry.path != str(root_path) else entry.name
            if entry.is_symlink():
                result.symlinks_skipped += 1
                continue
            if entry.is_dir(follow_symlinks=False):
                if entry.name in DEFAULT_IGNORED_DIRS or entry.name.startswith(".git"):
                    result.ignored_dirs.append(rel)
                    continue
                if _is_ignored(rel + "/", local_specs):
                    result.ignored_dirs.append(rel)
                    continue
                walk(Path(entry.path), local_specs)
                continue
            if not entry.is_file(follow_symlinks=False):
                continue
            if _is_ignored(rel, local_specs):
                continue
            if is_secret_path(rel):
                result.secrets_excluded.append(rel)
                continue
            try:
                stat = entry.stat(follow_symlinks=False)
            except OSError:
                continue
            language, is_source, is_config = detect_language(entry.name)
            if language == "unknown" and not is_config:
                # Keep unknown text files in the inventory only if they are human-readable.
                try:
                    with open(entry.path, "rb") as handle:
                        prefix = handle.read(4096)
                except OSError:
                    continue
                if looks_binary(prefix, entry.name):
                    result.binary_skipped += 1
                    continue
            content: str | None = None
            read_error: str | None = None
            too_large = False
            unchanged = False
            known_hash = None
            if is_source:
                previous = known.get(rel)
                if (
                    previous
                    and rel not in force_paths
                    and abs(float(previous.get("mtime") or 0) - stat.st_mtime) < 0.000001
                    and int(previous.get("size") or -1) == int(stat.st_size)
                ):
                    unchanged = True
                    known_hash = previous.get("content_hash")
                elif result.total_bytes + stat.st_size > MAX_TOTAL_SOURCE_BYTES:
                    too_large = True
                    result.truncated = True
                else:
                    content, read_error, too_large = _safe_read(Path(entry.path), stat.st_size)
                    if content is not None:
                        result.total_bytes += len(content.encode("utf-8", errors="replace"))
            elif stat.st_size > MAX_FILE_BYTES:
                too_large = True
            if too_large:
                result.large_skipped.append(rel)
            scanned = ScannedFile(
                rel_path=rel, abs_path=entry.path, name=entry.name, language=language,
                is_source=is_source and not too_large, is_config=is_config,
                size=stat.st_size, mtime=stat.st_mtime, content=content,
                read_error=read_error, too_large=too_large,
                unchanged=unchanged, known_hash=known_hash,
            )
            result.files.append(scanned)

    walk(root_path, specs)
    _inventory(root_path, result)
    result.elapsed_seconds = round(time.monotonic() - started, 3)
    return result


def _inventory(root: Path, result: ScanResult) -> None:
    manifests: dict = {}
    dependencies: dict[str, dict] = {}
    frameworks: dict[str, dict] = {}

    def add_dep(name: str, version: str | None, kind: str, manifest: str):
        key = name.lower()
        existing = dependencies.get(key)
        if existing:
            if version and not existing.get("version"):
                existing["version"] = version
            if manifest not in existing["manifests"]:
                existing["manifests"].append(manifest)
            return
        dependencies[key] = {"name": name, "version": version, "kind": kind, "manifests": [manifest]}
        framework = KNOWN_FRAMEWORKS.get(key)
        if framework:
            category, label = framework
            frameworks.setdefault(key, {
                "name": label, "package": name, "category": category,
                "version": version, "manifest": manifest,
            })

    def parse_package(rel: str) -> None:
        path = root / rel
        if not path.is_file() or path.stat().st_size >= MAX_FILE_BYTES:
            return
        try:
            data = json.loads(path.read_text(encoding="utf-8", errors="replace"))
            manifests[rel] = {
                "name": data.get("name"), "version": data.get("version"),
                "scripts": data.get("scripts", {}), "type": data.get("type"),
                "workspaces": data.get("workspaces"),
            }
            for section, kind in (("dependencies", "runtime"), ("devDependencies", "dev"), ("peerDependencies", "peer")):
                for name, version in (data.get(section) or {}).items():
                    add_dep(name, str(version), kind, rel)
        except (json.JSONDecodeError, OSError) as exc:
            result.errors.append(f"{rel}: {exc}")

    def parse_requirements(rel: str) -> None:
        path = root / rel
        if not path.is_file() or path.stat().st_size >= MAX_FILE_BYTES:
            return
        try:
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
            reqs = []
            for line in lines:
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                if line.startswith(("-", "git+", "http")):
                    continue
                match = re.match(r"([A-Za-z0-9_.\-]+)\s*(?:[<>=!~]=?\s*([^;#\s]+))?", line)
                if match:
                    reqs.append({"name": match.group(1), "spec": match.group(2)})
                    add_dep(match.group(1), match.group(2), "runtime", rel)
            manifests[rel] = {"count": len(reqs), "dependencies": reqs[:200]}
        except OSError as exc:
            result.errors.append(f"{rel}: {exc}")

    def parse_pyproject(rel: str) -> None:
        path = root / rel
        if not path.is_file() or path.stat().st_size >= MAX_FILE_BYTES:
            return
        try:
            import tomllib

            data = tomllib.loads(path.read_text(encoding="utf-8", errors="replace"))
            project = data.get("project", {})
            manifests[rel] = {
                "name": project.get("name"), "version": project.get("version"),
                "requires-python": project.get("requires-python"),
                "scripts": project.get("scripts", {}),
            }
            for item in project.get("dependencies", []) or []:
                match = re.match(r"([A-Za-z0-9_.\-]+)", str(item))
                if match:
                    add_dep(match.group(1), None, "runtime", rel)
            poetry = data.get("tool", {}).get("poetry", {})
            for section in ("dependencies", "dev-dependencies"):
                for name, version in (poetry.get(section) or {}).items():
                    if name.lower() == "python":
                        continue
                    add_dep(name, str(version), "dev" if "dev" in section else "runtime", rel)
        except (OSError, ValueError) as exc:
            result.errors.append(f"{rel}: {exc}")

    # Root manifests first, then monorepo manifests up to three levels deep.
    manifest_rels = [
        item.rel_path for item in result.files
        if item.name in {"package.json", "requirements.txt", "pyproject.toml"}
        and item.rel_path.count("/") <= 3
    ]
    manifest_rels.sort(key=lambda rel: (rel.count("/"), rel))
    for rel in manifest_rels:
        if rel.endswith("package.json"):
            parse_package(rel)
        elif rel.endswith("requirements.txt"):
            parse_requirements(rel)
        elif rel.endswith("pyproject.toml"):
            parse_pyproject(rel)

    tsconfig_rels = sorted(
        (item.rel_path for item in result.files
         if item.name in {"tsconfig.json", "jsconfig.json"} and item.rel_path.count("/") <= 3),
        key=lambda rel: (rel.count("/"), rel),
    )
    for rel in tsconfig_rels:
        config_path = root / rel
        if not config_path.is_file() or config_path.stat().st_size >= MAX_FILE_BYTES:
            continue
        try:
            data = json.loads(config_path.read_text(encoding="utf-8", errors="replace"))
            options = data.get("compilerOptions", {}) or {}
            manifests["tsconfig"] = {
                "file": rel,
                "baseUrl": options.get("baseUrl"),
                "paths": options.get("paths") or {},
                "jsx": options.get("jsx"),
            }
            break
        except (json.JSONDecodeError, OSError):
            continue

    env_files = [name for name in ("Dockerfile", "docker-compose.yml", "docker-compose.yaml", "alembic.ini", "prisma/schema.prisma") if (root / name).is_file()]
    if env_files:
        manifests["infrastructure"] = env_files

    result.manifests = manifests
    result.dependencies = sorted(dependencies.values(), key=lambda d: d["name"].lower())
    result.frameworks = sorted(frameworks.values(), key=lambda f: (f["category"], f["name"]))
