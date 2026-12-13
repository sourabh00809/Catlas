from __future__ import annotations

import json

from app.ai.providers import ChatResult

EXPLANATION = {
    "title": "A small task service",
    "summary": "The project exposes task routes backed by a service and repository.",
    "how_it_works": ["A route calls the service", "The service calls the repository"],
    "key_concepts": ["Route: an HTTP entry point"],
    "beginner_analogy": "Like a restaurant: the route is the waiter.",
    "confidence_note": "Routes and calls are verified; grouping is inferred.",
    "limitations": ["Runtime branching is unknown"],
    "suggested_next": ["Inspect the tasks route"],
}


def test_ai_settings_never_expose_the_key(client):
    response = client.get("/api/ai/settings")
    assert response.status_code == 200
    payload = response.json()
    assert payload["enabled"] is False
    assert payload["api_key_set"] is False
    assert "api_key" not in payload


def test_external_provider_requires_consent_then_key(client):
    no_consent = client.put("/api/ai/settings", json={
        "enabled": True,
        "provider": "openai",
        "base_url": "https://api.openai.com/v1",
        "external_consent": False,
    })
    assert no_consent.status_code == 400

    no_key = client.put("/api/ai/settings", json={
        "enabled": True,
        "provider": "openai",
        "base_url": "https://api.openai.com/v1",
        "external_consent": True,
    })
    assert no_key.status_code == 400

    with_key = client.put("/api/ai/settings", json={
        "enabled": True,
        "provider": "openai",
        "base_url": "https://api.openai.com/v1",
        "external_consent": True,
        "api_key": "sk-test-secret-value",
    })
    assert with_key.status_code == 200
    payload = with_key.json()
    assert payload["api_key_set"] is True
    assert payload["external"] is True
    assert "api_key" not in payload
    assert "sk-test-secret-value" not in json.dumps(payload)


def test_preview_works_while_ai_is_disabled(client, example_project_id):
    response = client.get(
        f"/api/projects/{example_project_id}/ai/preview",
        params={"subject_type": "project", "subject_id": example_project_id},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["consent_required"] is False  # default Ollama endpoint is loopback
    assert payload["context"]
    assert "Code Atlas" in payload["context"]
    assert "grounding" in payload["context"].lower()


def test_explain_is_rejected_while_disabled(client, example_project_id):
    response = client.post(
        f"/api/projects/{example_project_id}/ai/explain",
        json={"subject_type": "project", "subject_id": example_project_id},
    )
    assert response.status_code == 409


def test_explanations_are_cached_by_source_hash(client, example_project_id, monkeypatch):
    from app.ai import service as ai_service

    calls = []

    def fake_chat(config, messages, *, json_mode=True):
        calls.append(messages)
        return ChatResult(content=json.dumps(EXPLANATION), model=config["model"])

    monkeypatch.setattr(ai_service, "chat", fake_chat)

    enabled = client.put("/api/ai/settings", json={
        "enabled": True,
        "provider": "ollama",
        "base_url": "http://127.0.0.1:11434",
        "model": "llama3.1",
    })
    assert enabled.status_code == 200
    assert enabled.json()["external"] is False

    body = {"subject_type": "project", "subject_id": example_project_id}
    first = client.post(f"/api/projects/{example_project_id}/ai/explain", json=body)
    assert first.status_code == 200
    first_payload = first.json()
    assert first_payload["cached"] is False
    assert first_payload["explanation"]["title"] == "A small task service"
    assert first_payload["explanation"]["grounding"]["provider"] == "ollama"

    second = client.post(f"/api/projects/{example_project_id}/ai/explain", json=body)
    assert second.status_code == 200
    assert second.json()["cached"] is True
    assert len(calls) == 1

    forced = client.post(
        f"/api/projects/{example_project_id}/ai/explain", json={**body, "force": True}
    )
    assert forced.status_code == 200
    assert forced.json()["cached"] is False
    assert len(calls) == 2
