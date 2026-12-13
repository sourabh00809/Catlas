from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..db import get_db
from ..schemas import Suggestion, Workflow
from ..services.suggestions import suggestions
from ..services.workflows import get_workflow, list_workflows
from .deps import get_project, not_found

router = APIRouter(prefix="/api/projects", tags=["guidance"])


@router.get("/{project_id}/suggestions", response_model=list[Suggestion])
def get_suggestions(project_id: str, db: Session = Depends(get_db)) -> list[dict]:
    project = get_project(db, project_id)
    return suggestions(db, project)


@router.get("/{project_id}/workflows")
def workflows(project_id: str, db: Session = Depends(get_db)) -> list[dict]:
    project = get_project(db, project_id)
    return list_workflows(db, project)


@router.get("/{project_id}/workflows/{workflow_id}", response_model=Workflow)
def workflow(project_id: str, workflow_id: str, db: Session = Depends(get_db)) -> Workflow:
    project = get_project(db, project_id)
    result = get_workflow(db, project, workflow_id)
    if result is None:
        raise not_found("Workflow not found")
    return result
