"""Optional, consent-gated AI explanations for Code Atlas.

The analysis graph is always produced locally. This package only ever sends a
bounded, redacted context preview to an explicitly configured provider.
"""

from .service import (
    AIError,
    AIConsentRequired,
    AIDisabled,
    explain,
    get_ai_config,
    load_ai_settings,
    preview_context,
    reset_settings_cache,
    save_ai_settings,
    test_provider,
)

__all__ = [
    "AIError",
    "AIConsentRequired",
    "AIDisabled",
    "explain",
    "get_ai_config",
    "load_ai_settings",
    "preview_context",
    "reset_settings_cache",
    "save_ai_settings",
    "test_provider",
]
