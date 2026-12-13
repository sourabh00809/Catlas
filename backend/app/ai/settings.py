from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from sqlalchemy.orm import Session

from ..models import AppSettings

DEFAULT_AI_SETTINGS: dict[str, Any] = {
    "enabled": False,
    "provider": "ollama",
    "model": "llama3.1",
    "base_url": "http://127.0.0.1:11434",
    "external_consent": False,
    "api_key": "",
    "max_context_chars": 14000,
}

DEFAULT_MODELS = {
    "ollama": "llama3.1",
    "openai": "gpt-4o-mini",
}
DEFAULT_BASE_URLS = {
    "ollama": "http://127.0.0.1:11434",
    "openai": "https://api.openai.com/v1",
}

LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1", "0.0.0.0"}


def _settings_row(db: Session) -> AppSettings:
    row = db.get(AppSettings, 1)
    if row is None:
        row = AppSettings(id=1, ai=dict(DEFAULT_AI_SETTINGS))
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def get_ai_config(db: Session) -> dict[str, Any]:
    """Raw configuration, including the API key. Never return this from an API."""
    row = _settings_row(db)
    merged = dict(DEFAULT_AI_SETTINGS)
    merged.update({key: value for key, value in (row.ai or {}).items() if value is not None})
    merged["provider"] = "openai" if str(merged.get("provider")) == "openai" else "ollama"
    if not merged.get("model"):
        merged["model"] = DEFAULT_MODELS[merged["provider"]]
    if not merged.get("base_url"):
        merged["base_url"] = DEFAULT_BASE_URLS[merged["provider"]]
    merged["max_context_chars"] = max(2000, min(60000, int(merged.get("max_context_chars") or 14000)))
    merged["external"] = is_external_endpoint(merged["provider"], str(merged["base_url"]))
    return merged


def load_ai_settings(db: Session) -> dict[str, Any]:
    """Safe settings projection: the key is never exposed, only whether one is set."""
    config = get_ai_config(db)
    return {
        "enabled": bool(config.get("enabled")),
        "provider": config["provider"],
        "model": config["model"],
        "base_url": config["base_url"],
        "external_consent": bool(config.get("external_consent")),
        "api_key_set": bool(config.get("api_key")),
        "max_context_chars": config["max_context_chars"],
        "external": config["external"],
        "default_models": DEFAULT_MODELS,
        "default_base_urls": DEFAULT_BASE_URLS,
    }


def save_ai_settings(db: Session, payload: dict[str, Any]) -> dict[str, Any]:
    row = _settings_row(db)
    current = dict(DEFAULT_AI_SETTINGS)
    current.update(row.ai or {})

    provider = str(payload.get("provider") or current.get("provider") or "ollama").lower()
    if provider not in {"ollama", "openai"}:
        raise ValueError("Provider must be 'ollama' or 'openai'.")
    current["provider"] = provider
    current["enabled"] = bool(payload.get("enabled", current.get("enabled", False)))
    current["external_consent"] = bool(payload.get("external_consent", current.get("external_consent", False)))

    model = payload.get("model")
    if model is not None:
        model = str(model).strip()
        current["model"] = model[:128] or DEFAULT_MODELS[provider]

    base_url = payload.get("base_url")
    if base_url is not None:
        base_url = str(base_url).strip().rstrip("/")
        if base_url and not base_url.startswith(("http://", "https://")):
            raise ValueError("Base URL must start with http:// or https://")
        current["base_url"] = base_url[:500] or DEFAULT_BASE_URLS[provider]

    if payload.get("max_context_chars") is not None:
        current["max_context_chars"] = max(2000, min(60000, int(payload["max_context_chars"])))

    api_key = payload.get("api_key")
    if api_key is not None:
        api_key = str(api_key).strip()
        if api_key.lower() in {"«redacted»", "<redacted>", "redacted"}:
            api_key = ""
        if api_key:
            current["api_key"] = api_key[:500]
        else:
            current["api_key"] = ""

    if current["enabled"] and is_external_endpoint(provider, current["base_url"]):
        if not current.get("external_consent"):
            raise ValueError(
                "This provider sends code excerpts off your machine. Grant external consent before enabling it."
            )
        if provider == "openai" and not current.get("api_key"):
            raise ValueError("An API key is required for an external OpenAI-compatible provider.")

    row.ai = current
    db.commit()
    db.refresh(row)
    return load_ai_settings(db)


def is_external_endpoint(provider: str, base_url: str) -> bool:
    """A provider is external when it is not a loopback URL.

    This is deliberately conservative: a remote 'ollama' server still sends code
    off the machine, so consent is needed for it too.
    """
    try:
        host = (urlparse(base_url).hostname or "").lower()
    except ValueError:
        return True
    if not host:
        return provider == "openai"
    return host not in LOOPBACK_HOSTS
