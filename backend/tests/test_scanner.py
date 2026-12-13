from __future__ import annotations

import json
import time
from pathlib import Path

from app.analysis.scanner import detect_language, scan_project


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def test_detect_language():
    assert detect_language("app.py")[0] == "python"
    assert detect_language("main.ts")[0] == "typescript"
    assert detect_language("view.tsx")[0] == "tsx"
    assert detect_language("index.js")[0] == "javascript"
    assert detect_language("README.md")[0] == "markdown"
    assert detect_language("mystery.xyz")[:2] == ("unknown", False)


def test_scan_excludes_gitignore_generated_and_secrets(tmp_path):
    _write(tmp_path / ".gitignore", "ignored/\n*.log\n")
    _write(tmp_path / "package.json", json.dumps({
        "name": "demo",
        "dependencies": {"react": "^18.0.0"},
        "devDependencies": {"vite": "^5.0.0"},
    }))
    _write(tmp_path / "src" / "app.tsx", "export const x = 1;\n")
    _write(tmp_path / "ignored" / "skip.py", "print('skip')\n")
    _write(tmp_path / "debug.log", "noise\n")
    _write(tmp_path / ".env", "OPENAI_API_KEY=sk-test\n")
    _write(tmp_path / "node_modules" / "pkg" / "index.js", "module.exports = {};\n")
    _write(tmp_path / "dist" / "bundle.js", "console.log('generated');\n")

    result = scan_project(str(tmp_path))
    paths = {item.rel_path for item in result.files}

    assert "src/app.tsx" in paths
    assert "package.json" in paths
    assert "ignored/skip.py" not in paths
    assert "debug.log" not in paths
    assert "node_modules/pkg/index.js" not in paths
    assert "dist/bundle.js" not in paths
    assert ".env" not in paths
    assert ".env" in result.secrets_excluded

    frameworks = {item["name"] for item in result.frameworks}
    assert "React" in frameworks
    assert any(dep["name"] == "vite" for dep in result.dependencies)
    assert result.manifests["package.json"]["name"] == "demo"


def test_scan_inventories_monorepo_manifests(tmp_path):
    _write(tmp_path / "package.json", json.dumps({"name": "root", "workspaces": ["frontend", "backend"]}))
    _write(tmp_path / "backend" / "requirements.txt", "fastapi==0.110.0\nsqlalchemy>=2.0\n")
    _write(tmp_path / "frontend" / "package.json", json.dumps({
        "name": "frontend",
        "dependencies": {"react": "^18.2.0", "react-dom": "^18.2.0"},
        "devDependencies": {"typescript": "^5.4.0"},
    }))
    _write(tmp_path / "frontend" / "src" / "main.tsx", "export default 1;\n")
    _write(tmp_path / "backend" / "app" / "main.py", "import fastapi\n")

    result = scan_project(str(tmp_path))
    dependency_names = {dep["name"].lower() for dep in result.dependencies}

    assert {"react", "react-dom", "typescript", "fastapi", "sqlalchemy"} <= dependency_names
    assert "backend/requirements.txt" in result.manifests
    assert "frontend/package.json" in result.manifests
    assert {item["name"] for item in result.frameworks} >= {"React", "FastAPI"}


def test_unchanged_files_are_not_reread(tmp_path):
    source = tmp_path / "app.py"
    _write(source, "x = 1\n")
    stat = source.stat()
    known = {"app.py": {"mtime": stat.st_mtime, "size": stat.st_size, "content_hash": "old"}}

    result = scan_project(str(tmp_path), known=known)
    scanned = next(item for item in result.files if item.rel_path == "app.py")
    assert scanned.unchanged is True
    assert scanned.content is None
    assert scanned.known_hash == "old"
