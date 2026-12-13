from __future__ import annotations

from app.analysis.js_analyzer import analyze_js_ts
from app.analysis.python_analyzer import analyze_python


PYTHON_SOURCE = '''
from fastapi import APIRouter, Depends
import requests

router = APIRouter(prefix="/users")
NOTIFICATION_ENDPOINT = "https://api.example.com/hooks/users"


class Repo:
    def __init__(self, db):
        self.db = db

    def get(self, user_id):
        return self.db.query(User).filter(User.id == user_id).first()


class Service:
    def __init__(self, repo: Repo):
        self.repo = repo

    def fetch(self, user_id: int):
        return self.repo.get(user_id)


@router.get("/{user_id}")
def get_user(user_id: int, service: Service):
    return service.fetch(user_id)


def notify(user_id: int):
    return requests.post(NOTIFICATION_ENDPOINT, json={"user_id": user_id})
'''


def test_python_analyzer_extracts_symbols_routes_calls_and_db():
    raw = analyze_python("backend/app/api.py", PYTHON_SOURCE)

    assert raw.engine == "python-ast"
    assert not raw.errors

    symbols = {symbol.qualname: symbol for symbol in raw.symbols}
    assert symbols["Repo"].kind == "Class"
    assert symbols["Service.fetch"].kind == "Method"
    assert symbols["get_user"].kind == "Function"
    assert symbols["get_user"].parent_qualname is None

    routes = [(item.method, item.path, item.handler_name) for item in raw.routes]
    assert ("GET", "/{user_id}", "get_user") in routes

    calls = {(item.caller_qualname, item.name, item.receiver) for item in raw.calls}
    assert ("get_user", "fetch", "service") in calls
    assert ("Service.fetch", "get", "self.repo") in calls

    db_ops = [(item.operation, item.table, item.model) for item in raw.db_operations]
    assert ("read", "user", "User") in db_ops

    # A module constant is resolved to a verified static URL.
    apis = [(item.method, item.url) for item in raw.api_requests]
    assert ("POST", "https://api.example.com/hooks/users") in apis


def test_python_analyzer_tracks_local_imports_and_annotations():
    source = '''
from .dispatch import run_action


class TaskService:
    def dispatch(self, task_id: int, action: str):
        from .handlers import archive
        return run_action(action, self, task_id)

    def archive(self, task_id: int):
        return archive(self, task_id)
'''
    raw = analyze_python("backend/app/services/tasks.py", source)
    imported = {(item.module, item.level, tuple(name["name"] for name in item.names)) for item in raw.imports}
    assert ("handlers", 1, ("archive",)) in imported
    assert any(item.name == "archive" and item.caller_qualname == "TaskService.archive" for item in raw.calls)


def test_python_analyzer_flags_syntax_errors():
    raw = analyze_python("broken.py", "def broken(:\n    pass\n")
    assert raw.properties.get("parse_failed") is True
    assert raw.errors


JS_SOURCE = '''
import { useState } from "react";

export function useTasks() {
  const [tasks, setTasks] = useState([]);
  return { tasks, setTasks };
}

export async function loadTasks() {
  const response = await fetch("https://api.example.com/tasks");
  return response.json();
}
'''


def test_js_analyzer_extracts_components_imports_and_requests():
    raw = analyze_js_ts("frontend/src/api.ts", JS_SOURCE, "typescript")

    assert raw.engine.startswith("tree-sitter")
    assert not raw.errors

    names = {symbol.name: symbol for symbol in raw.symbols}
    assert names["useTasks"].kind == "Function"
    assert names["useTasks"].exported is True
    assert names["loadTasks"].kind == "Function"

    assert raw.imports[0].module == "react"
    assert raw.imports[0].names[0]["name"] == "useState"

    assert any(item.method == "GET" and item.url == "https://api.example.com/tasks"
               for item in raw.api_requests)
