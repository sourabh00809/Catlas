from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..ai.service import (
    AIConsentRequired,
    AIDisabled,
    AIError,
    explain,
    preview_context,
    test_provider,
)
from ..ai.providers import AIError as ProviderError
from ..ai.settings import load_ai_settings, save_ai_settings
from ..db import get_db
from ..schemas import AIExplanationRequest, AIContextPreview, AIProviderConfig
from .deps import get_project

router = APIRouter(prefix="/api", tags=["ai"])


@router.get("/ai/settings")
def settings(db: Session = Depends(get_db)) -> dict:
    return load_ai_settings(db)


@router.put("/ai/settings")
def update_settings(payload: AIProviderConfig, db: Session = Depends(get_db)) -> dict:
    data = payload.model_dump(exclude_unset=True)
    try:
        return save_ai_settings(db, data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/ai/test")
def test(db: Session = Depends(get_db)) -> dict:
    try:
        return test_provider(db)
    except AIError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/projects/{project_id}/ai/preview", response_model=AIContextPreview)
def preview(
    project_id: str,
    subject_type: str = Query(...),
    subject_id: str = Query(...),
    db: Session = Depends(get_db),
) -> dict:
    project = get_project(db, project_id)
    try:
        return preview_context(db, project, subject_type, subject_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/projects/{project_id}/ai/explain")
def explain_subject(
    project_id: str, payload: AIExplanationRequest, db: Session = Depends(get_db)
) -> dict:
    project = get_project(db, project_id)
    try:
        return explain(db, project, payload.subject_type, payload.subject_id, force=payload.force)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except AIDisabled as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except AIConsentRequired as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except (ProviderError, AIError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
