from __future__ import annotations

from ..repository import TaskRepository
from .notifications import send_task_notification
from .validation import normalize_title, validate_priority, validate_status


class TaskService:
    """Business rules for tasks.

    The service knows nothing about FastAPI. It receives a repository and a
    notifier, which keeps side effects explicit and makes unit tests cheap.
    """

    def __init__(self, repository: TaskRepository, notifier=send_task_notification):
        self.repository = repository
        self.notifier = notifier

    def list_tasks(self, status: str | None = None):
        normalized = validate_status(status) if status else None
        return self.repository.list(normalized)

    def get_task(self, task_id: int):
        task = self.repository.get(task_id)
        if task is None:
            raise LookupError(f"Task {task_id} was not found")
        return task

    def create_task(self, title: str, description: str = "", priority: str = "medium",
                    owner_email: str | None = None, project_id: int | None = None):
        clean_title = normalize_title(title)
        clean_priority = validate_priority(priority)
        task = self.repository.create(
            clean_title, description, clean_priority, owner_email, project_id,
        )
        self.notifier(task)
        return task

    def update_task(self, task_id: int, **changes):
        self.get_task(task_id)
        if "title" in changes and changes["title"] is not None:
            changes["title"] = normalize_title(changes["title"])
        if "priority" in changes and changes["priority"] is not None:
            changes["priority"] = validate_priority(changes["priority"])
        if "status" in changes and changes["status"] is not None:
            changes["status"] = validate_status(changes["status"])
        return self.repository.update(task_id, **changes)

    def delete_task(self, task_id: int) -> bool:
        return self.repository.delete(task_id)

    def stats(self) -> dict[str, int]:
        return self.repository.count_by_status()

    def dispatch(self, task_id: int, action: str):
        from .dispatch import run_action

        return run_action(action, self, task_id)
