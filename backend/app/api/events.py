from __future__ import annotations

import queue
from typing import Iterator

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from ..db import get_db
from ..events import broker
from .deps import get_project

router = APIRouter(prefix="/api/projects", tags=["events"])


@router.get("/{project_id}/events")
def events(project_id: str, db: Session = Depends(get_db)) -> StreamingResponse:
    project = get_project(db, project_id)
    channel = broker.subscribe(project.id)

    def stream() -> Iterator[str]:
        try:
            yield 'data: {"type": "connected", "project_id": "' + project.id + '"}\n\n'
            while True:
                try:
                    payload = channel.get(timeout=15.0)
                except queue.Empty:
                    yield ": keepalive\n\n"
                    continue
                yield f"data: {payload}\n\n"
        finally:
            broker.unsubscribe(project.id, channel)

    return StreamingResponse(
        stream(), media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
