from __future__ import annotations

import pytest

from app.services.tasks import TaskService
from app.services.validation import validate_priority


class FakeRepository:
    def __init__(self):
        self.rows = {}
        self._next_id = 1

    def list(self, status: str | None = None):
        return [row for row in self.rows.values() if status is None or row.status == status]

    def get(self, task_id: int):
        return self.rows.get(task_id)

    def create(self, title, description="", priority="medium", owner_email=None, project_id=None):
        task = type("Task", (), {})()
        task.id = self._next_id
        task.title = title
        task.description = description
        task.priority = priority
        task.owner_email = owner_email
        task.status = "todo"
        self.rows[task.id] = task
        self._next_id += 1
        return task

    def update(self, task_id, **changes):
        task = self.get(task_id)
        if task is None:
            return None
        for field, value in changes.items():
            setattr(task, field, value)
        return task

    def delete(self, task_id):
        return self.rows.pop(task_id, None) is not None

    def count_by_status(self):
        counts = {"todo": 0, "doing": 0, "done": 0}
        for row in self.rows.values():
            counts[row.status] = counts.get(row.status, 0) + 1
        counts["total"] = len(self.rows)
        return counts


def make_service(test_notifier=None):
    repository = FakeRepository()
    calls = []

    def notifier(task):
        calls.append(task.id)

    service = TaskService(repository, test_notifier or notifier)
    return service, calls


def test_create_task_notifies_once():
    service, calls = make_service()
    task = service.create_task("Write the report", priority="high")
    assert task.title == "Write the report"
    assert calls == [task.id]


def test_invalid_priority_is_rejected():
    with pytest.raises(ValueError):
        validate_priority("urgent")


def test_update_and_delete_task():
    service, _ = make_service()
    task = service.create_task("Clean up")
    updated = service.update_task(task.id, status="done")
    assert updated.status == "done"
    assert service.delete_task(task.id) is True
