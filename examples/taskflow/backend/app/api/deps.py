from __future__ import annotations

from fastapi import Depends
from sqlalchemy.orm import Session

from ..database import get_db
from ..repository import TaskRepository
from ..services.tasks import TaskService


def get_task_repository(db: Session = Depends(get_db)) -> TaskRepository:
    return TaskRepository(db)


def get_task_service(repository: TaskRepository = Depends(get_task_repository)) -> TaskService:
    return TaskService(repository)
