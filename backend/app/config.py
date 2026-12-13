from __future__ import annotations

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BACKEND_DIR.parent

DATA_DIR = Path(os.environ.get("CODE_ATLAS_DATA_DIR", BACKEND_DIR / "data")).resolve()
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = Path(os.environ.get("CODE_ATLAS_DB", DATA_DIR / "code_atlas.sqlite3")).resolve()

# Analysis limits. These are safety rails, not product features.
MAX_FILE_BYTES = int(os.environ.get("CODE_ATLAS_MAX_FILE_BYTES", 1_000_000))
MAX_FILES = int(os.environ.get("CODE_ATLAS_MAX_FILES", 20_000))
MAX_SCAN_SECONDS = int(os.environ.get("CODE_ATLAS_MAX_SCAN_SECONDS", 240))
MAX_TOTAL_SOURCE_BYTES = int(os.environ.get("CODE_ATLAS_MAX_TOTAL_BYTES", 250_000_000))
# Parsing is CPU-bound and each worker holds a full source file plus a tree.
# Capping at 4 keeps memory flat on large repositories without slowing typical
# projects, which rarely have more than a handful of changed files per run.
MAX_PARALLEL_PARSE = max(1, min(4, (os.cpu_count() or 4)))
MAX_SOURCE_PREVIEW_CHARS = 400_000
MAX_AI_CODE_CHARS = 14_000

HOST = os.environ.get("CODE_ATLAS_HOST", "127.0.0.1")
PORT = int(os.environ.get("CODE_ATLAS_PORT", 8756))
SCHEMA_VERSION = 1
ANALYSIS_VERSION = 8

ALLOWED_ORIGINS = list(
    dict.fromkeys(
        [
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            "http://127.0.0.1:4173",
            "http://localhost:4173",
            "http://127.0.0.1:8756",
            "http://localhost:8756",
            f"http://127.0.0.1:{PORT}",
            f"http://localhost:{PORT}",
        ]
    )
)

FRONTEND_DIST_DIR = Path(
    os.environ.get("CODE_ATLAS_FRONTEND_DIST", REPO_DIR / "frontend" / "dist")
).resolve()
TS_HELPER_DIR = Path(
    os.environ.get("CODE_ATLAS_TS_HELPER_DIR", BACKEND_DIR / "tools" / "ts-semantic")
).resolve()
