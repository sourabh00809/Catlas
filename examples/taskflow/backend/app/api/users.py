from __future__ import annotations

from fastapi import APIRouter

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me")
def current_user() -> dict:
    # The example keeps authentication out of scope; this is a static fixture.
    return {"email": "demo@taskflow.example", "display_name": "Demo User"}


@router.get("/{email}/tasks")
def tasks_for_user(email: str) -> dict:
    return {"email": email, "tasks": []}
