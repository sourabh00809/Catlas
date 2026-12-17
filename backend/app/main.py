from __future__ import annotations

import sys
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from .api import events as events_api
from .api import fs as fs_api
from .api import graph as graph_api
from .api import health as health_api
from .api import inspector as inspector_api
from .api import projects as projects_api
from .api import search as search_api
from .api import workflows as workflows_api
from .config import ALLOWED_ORIGINS, FRONTEND_DIST_DIR, HOST, PORT
from .db import init_db


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    # Only load the watchdog-based watcher when a project actually asked for it.
    # The module pulls in platform filesystem backends and is pure startup cost
    # for the common case where watch mode is off.
    from sqlalchemy import select

    from .db import SessionLocal
    from .models import Project

    with SessionLocal() as db:
        watcher_enabled = db.execute(
            select(Project.id).where(Project.watcher_enabled.is_(True))
        ).first()
    if watcher_enabled is not None:
        from .analysis.watcher import watcher_manager

        watcher_manager.resume_enabled()
    yield
    if "app.analysis.watcher" in sys.modules:
        from .analysis.watcher import watcher_manager

        watcher_manager.stop_all()


app = FastAPI(
    title="Code Atlas API",
    version=__version__,
    description="Local-first visual code understanding. Static analysis only; no code is executed.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

for router in (
    health_api.router,
    projects_api.router,
    graph_api.router,
    inspector_api.router,
    search_api.router,
    workflows_api.router,
    events_api.router,
    fs_api.router,
):
    app.include_router(router)


@app.get("/api")
def api_root() -> dict:
    return {
        "name": "Code Atlas",
        "version": __version__,
        "docs": "/docs",
        "local_only": True,
        "note": "Static analysis only. Code Atlas never executes analyzed code.",
    }


# Serve a production build when present. Development uses the Vite server on :5173.
_frontend_dist: Path = FRONTEND_DIST_DIR
if _frontend_dist.is_dir():
    assets = _frontend_dist / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        # Unknown API paths are a hard 404, never the SPA shell.
        if full_path == "api" or full_path.startswith("api/"):
            from fastapi.responses import JSONResponse

            return JSONResponse({"detail": "Not found"}, status_code=404)
        dist_root = _frontend_dist.resolve()
        candidate = (dist_root / full_path).resolve()
        if full_path and candidate.is_file() and candidate.is_relative_to(dist_root):
            return FileResponse(candidate)
        return FileResponse(_frontend_dist / "index.html")


def run() -> None:
    import uvicorn

    uvicorn.run(app, host=HOST, port=PORT, reload=False)


if __name__ == "__main__":
    run()
