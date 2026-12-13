from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from ..schemas import TaskCreate, TaskOut, TaskStats, TaskUpdate
from ..services.tasks import TaskService
from .deps import get_task_service

router = APIRouter(prefix="/tasks", tags=["tasks"])


@router.get("", response_model=list[TaskOut])
def list_tasks(status_filter: str | None = None, service: TaskService = Depends(get_task_service)):
    return service.list_tasks(status_filter)


@router.get("/stats", response_model=TaskStats)
def task_stats(service: TaskService = Depends(get_task_service)):
    return service.stats()


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
def create_task(payload: TaskCreate, service: TaskService = Depends(get_task_service)):
    try:
        return service.create_task(
            payload.title, payload.description, payload.priority,
            payload.owner_email, payload.project_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/{task_id}", response_model=TaskOut)
def get_task(task_id: int, service: TaskService = Depends(get_task_service)):
    try:
        return service.get_task(task_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.patch("/{task_id}", response_model=TaskOut)
def update_task(task_id: int, payload: TaskUpdate, service: TaskService = Depends(get_task_service)):
    changes = payload.model_dump(exclude_unset=True)
    try:
        task = service.update_task(task_id, **changes)
    except (LookupError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task(task_id: int, service: TaskService = Depends(get_task_service)):
    if not service.delete_task(task_id):
        raise HTTPException(status_code=404, detail="Task not found")


@router.post("/{task_id}/actions/{action}", response_model=TaskOut)
def run_task_action(task_id: int, action: str, service: TaskService = Depends(get_task_service)):
    try:
        return service.dispatch(task_id, action)
    except (LookupError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
