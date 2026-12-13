from __future__ import annotations

PRIORITIES = ("low", "medium", "high")
STATUSES = ("todo", "doing", "done")


def normalize_title(title: str) -> str:
    cleaned = " ".join(title.split())
    if not cleaned:
        raise ValueError("A task needs a title")
    return cleaned[:200]


def validate_priority(priority: str) -> str:
    value = priority.strip().lower()
    if value not in PRIORITIES:
        raise ValueError(f"Priority must be one of: {', '.join(PRIORITIES)}")
    return value


def validate_status(status: str) -> str:
    value = status.strip().lower()
    if value not in STATUSES:
        raise ValueError(f"Status must be one of: {', '.join(STATUSES)}")
    return value
