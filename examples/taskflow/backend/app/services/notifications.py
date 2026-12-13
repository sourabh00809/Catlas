from __future__ import annotations

import httpx

from ..models import Task

NOTIFICATION_ENDPOINT = "https://api.taskflow.example/hooks/tasks"


def build_notification_payload(task: Task) -> dict:
    return {
        "event": "task.created",
        "task_id": task.id,
        "title": task.title,
        "priority": task.priority,
        "owner_email": task.owner_email,
    }


def send_task_notification(task: Task) -> bool:
    """Notify the (fictional) TaskFlow automation service.

    The URL is intentionally external so the dependency and data-flow views
    have a real, statically verifiable request to show. Nothing is executed
    during analysis.
    """
    payload = build_notification_payload(task)
    try:
        response = httpx.post(NOTIFICATION_ENDPOINT, json=payload, timeout=5.0)
        return response.status_code < 400
    except httpx.HTTPError:
        return False
