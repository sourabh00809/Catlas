from __future__ import annotations

from sqlalchemy.orm import Session

from .models import Task


class TaskRepository:
    """All direct database access for tasks lives here.

    Keeping this layer small makes the Code Atlas data-flow view meaningful:
    every read and write is a statically detectable ORM call.
    """

    def __init__(self, db: Session):
        self.db = db

    def list(self, status: str | None = None) -> list[Task]:
        query = self.db.query(Task)
        if status is not None:
            query = query.filter(Task.status == status)
        return query.order_by(Task.created_at.desc()).all()

    def get(self, task_id: int) -> Task | None:
        return self.db.query(Task).filter(Task.id == task_id).first()

    def create(self, title: str, description: str = "", priority: str = "medium",
               owner_email: str | None = None, project_id: int | None = None) -> Task:
        task = Task(
            title=title,
            description=description,
            priority=priority,
            owner_email=owner_email,
            project_id=project_id,
        )
        self.db.add(task)
        self.db.commit()
        self.db.refresh(task)
        return task

    def update(self, task_id: int, **changes) -> Task | None:
        task = self.get(task_id)
        if task is None:
            return None
        for field, value in changes.items():
            setattr(task, field, value)
        self.db.commit()
        self.db.refresh(task)
        return task

    def delete(self, task_id: int) -> bool:
        task = self.get(task_id)
        if task is None:
            return False
        self.db.delete(task)
        self.db.commit()
        return True

    def count_by_status(self) -> dict[str, int]:
        rows = self.db.query(Task).all()
        counts = {"todo": 0, "doing": 0, "done": 0}
        for row in rows:
            if row.status in counts:
                counts[row.status] += 1
        counts["total"] = len(rows)
        return counts
