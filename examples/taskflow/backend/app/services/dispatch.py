from __future__ import annotations

from .tasks import TaskService


def archive_task(service: TaskService, task):
    """Mark a task as done without deleting it."""
    task.status = "done"
    return service.repository.update(task.id, status="done")


def clone_task(service: TaskService, task):
    """Create a copy of a task with the same content."""
    return service.create_task(
        f"{task.title} (copy)", task.description, task.priority, task.owner_email,
    )


# The handler is selected by name at runtime. A static analyzer cannot prove
# which function runs here, so Code Atlas must not draw a CALLS edge.
ACTION_HANDLERS = {
    "archive": archive_task,
    "clone": clone_task,
}


def run_action(action: str, service: TaskService, task_id: int):
    task = service.get_task(task_id)
    handler = ACTION_HANDLERS.get(action)
    if handler is None:
        raise ValueError(f"Unknown action: {action}")
    return handler(service, task)
