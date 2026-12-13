from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from .settings import DEFAULT_MODELS


class AIError(RuntimeError):
    """A provider/configuration error that is safe to show to the user."""


@dataclass
class ChatResult:
    content: str
    model: str


def _join(base_url: str, path: str) -> str:
    base = base_url.rstrip("/")
    if path.startswith("/") and base.endswith(path.rstrip("/")):
        return base
    return f"{base}{path}"


def _client(timeout: float = 90.0) -> Any:
    import httpx  # deferred: httpx pulls in rich and is only needed for AI calls

    # trust_env=False keeps a local request local even when proxy variables are set.
    return httpx.Client(timeout=timeout, trust_env=False, follow_redirects=False)


def _describe_http_error(provider: str, response: Any) -> str:
    detail = ""
    try:
        payload = response.json()
        if isinstance(payload, dict):
            error = payload.get("error")
            if isinstance(error, dict):
                detail = str(error.get("message") or "")
            elif error:
                detail = str(error)
            elif payload.get("message"):
                detail = str(payload["message"])
    except ValueError:
        detail = response.text[:300]
    detail = " ".join(detail.split())[:300]
    return f"{provider} returned HTTP {response.status_code}" + (f": {detail}" if detail else ".")


def _request_error(provider: str, exc: Exception) -> AIError:
    import httpx

    if isinstance(exc, httpx.TimeoutException):
        return AIError(f"{provider} did not respond in time. Is the model server running?")
    if isinstance(exc, httpx.ConnectError):
        return AIError(f"Could not connect to {provider}. Check the provider URL and that the server is running.")
    return AIError(f"{provider} request failed: {type(exc).__name__}: {exc}")


def chat(provider_config: dict[str, Any], messages: list[dict[str, str]], *, json_mode: bool = True) -> ChatResult:
    provider = "ollama" if provider_config.get("provider") != "openai" else "openai"
    base_url = str(provider_config.get("base_url") or "").rstrip("/")
    model = str(provider_config.get("model") or DEFAULT_MODELS[provider])
    if not base_url:
        raise AIError("No provider URL is configured.")
    if provider == "ollama":
        return _ollama_chat(base_url, model, messages, json_mode)
    return _openai_chat(base_url, model, messages, provider_config.get("api_key"), json_mode)


def _ollama_chat(base_url: str, model: str, messages: list[dict[str, str]], json_mode: bool) -> ChatResult:
    import httpx

    url = _join(base_url, "/api/chat")
    body: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "stream": False,
        "options": {"temperature": 0.2},
    }
    if json_mode:
        body["format"] = "json"
    try:
        with _client() as client:
            response = client.post(url, json=body)
    except httpx.HTTPError as exc:
        raise _request_error("Ollama", exc) from exc
    if response.status_code >= 400:
        raise AIError(_describe_http_error("Ollama", response))
    try:
        payload = response.json()
    except ValueError as exc:
        raise AIError("Ollama returned a non-JSON response.") from exc
    content = ((payload.get("message") or {}).get("content") or "").strip()
    if not content:
        raise AIError("Ollama returned an empty response.")
    return ChatResult(content=content, model=str(payload.get("model") or model))


def _openai_chat(base_url: str, model: str, messages: list[dict[str, str]], api_key: str | None,
                 json_mode: bool) -> ChatResult:
    import httpx

    url = _join(base_url, "/chat/completions")
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    body: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": 0.2,
        "stream": False,
    }
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    try:
        with _client() as client:
            response = client.post(url, json=body, headers=headers)
    except httpx.HTTPError as exc:
        raise _request_error("The OpenAI-compatible provider", exc) from exc
    if response.status_code >= 400:
        raise AIError(_describe_http_error("The OpenAI-compatible provider", response))
    try:
        payload = response.json()
    except ValueError as exc:
        raise AIError("The provider returned a non-JSON response.") from exc
    choices = payload.get("choices") or []
    content = ""
    if choices:
        content = ((choices[0].get("message") or {}).get("content") or "").strip()
    if not content:
        raise AIError("The provider returned an empty response.")
    return ChatResult(content=content, model=str(payload.get("model") or model))


def list_models(provider_config: dict[str, Any]) -> list[str]:
    import httpx

    provider = "ollama" if provider_config.get("provider") != "openai" else "openai"
    base_url = str(provider_config.get("base_url") or "").rstrip("/")
    if provider == "ollama":
        url = _join(base_url, "/api/tags")
        headers = {}
    else:
        url = _join(base_url, "/models")
        headers = {}
        if provider_config.get("api_key"):
            headers["Authorization"] = f"Bearer {provider_config['api_key']}"
    try:
        with _client(timeout=20.0) as client:
            response = client.get(url, headers=headers)
    except httpx.HTTPError as exc:
        raise _request_error("The provider", exc) from exc
    if response.status_code >= 400:
        raise AIError(_describe_http_error("The provider", response))
    try:
        payload = response.json()
    except ValueError as exc:
        raise AIError("The provider returned a non-JSON model list.") from exc
    models: list[str] = []
    if provider == "ollama":
        for item in payload.get("models") or []:
            name = item.get("name") or item.get("model")
            if name:
                models.append(str(name))
    else:
        for item in payload.get("data") or []:
            name = item.get("id")
            if name:
                models.append(str(name))
    return sorted(set(models))[:200]


def parse_json_object(text: str) -> dict[str, Any]:
    """Tolerate markdown fences and stray prose around a JSON object."""
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`")
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:]
    try:
        value = json.loads(cleaned)
        if isinstance(value, dict):
            return value
    except json.JSONDecodeError:
        pass
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start >= 0 and end > start:
        try:
            value = json.loads(cleaned[start:end + 1])
            if isinstance(value, dict):
                return value
        except json.JSONDecodeError:
            pass
    return {}
