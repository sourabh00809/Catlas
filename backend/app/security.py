from __future__ import annotations

import os
import re
import string
from pathlib import Path


class PathSecurityError(ValueError):
    pass


SECRET_FILENAMES = {
    ".env", ".npmrc", ".pypirc", ".netrc", ".htpasswd", ".git-credentials",
    "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", "credentials.json",
    "service-account.json", "secrets.json", "secrets.yaml", "secrets.yml",
    "keystore.jks", "truststore.jks",
}
SECRET_SUFFIXES = {
    ".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".der", ".crt", ".cer",
    ".asc", ".gpg", ".kdbx", ".ovpn",
}
SECRET_NAME_HINTS = re.compile(
    r"(^|[._-])(secret|secrets|credential|credentials|private[_-]?key|api[_-]?key)([._-]|$)",
    re.IGNORECASE,
)

CONTENT_SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z_\-]{35}\b")),
    ("github_token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,255}\b")),
    ("slack_token", re.compile(r"\bxox[baprs]-[A-Za-z0-9\-]{10,}\b")),
    ("stripe_key", re.compile(r"\b(sk|pk)_(live|test)_[A-Za-z0-9]{16,}\b")),
    ("openai_key", re.compile(r"\bsk-[A-Za-z0-9\-_]{20,}\b")),
    ("private_key_block", re.compile(r"-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----")),
    ("bearer_token", re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._\-]{20,}")),
    ("basic_auth_url", re.compile(r"\b[a-z][a-z0-9+.-]*://[^\s:/@]+:[^\s/@]+@")),
    ("secret_assignment", re.compile(
        r"(?i)\b(api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|client[_-]?secret)\b"
        r"\s*[:=]\s*[\"']([^\"'\s]{6,})[\"']"
    )),
    ("env_secret_value", re.compile(
        r"(?im)^\s*[A-Z0-9_]*(KEY|TOKEN|SECRET|PASSWORD|PASSWD)[A-Z0-9_]*\s*=\s*([^\s#]{8,})\s*$"
    )),
]

BINARY_SUFFIXES = {
    ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico", ".webp", ".tif", ".tiff", ".psd",
    ".mp3", ".mp4", ".mov", ".avi", ".mkv", ".wav", ".flac", ".ogg", ".zip", ".tar",
    ".gz", ".bz2", ".xz", ".7z", ".rar", ".pdf", ".doc", ".docx", ".xls", ".xlsx",
    ".ppt", ".pptx", ".exe", ".dll", ".so", ".dylib", ".bin", ".class", ".jar", ".wasm",
    ".woff", ".woff2", ".ttf", ".otf", ".eot", ".db", ".sqlite", ".sqlite3", ".pyc",
    ".pyo", ".o", ".obj", ".a", ".lib", ".pdb", ".map", ".min.js", ".min.css",
}


def is_secret_path(rel_path: str) -> bool:
    name = Path(rel_path).name.lower()
    suffix = Path(name).suffix.lower()
    if name in SECRET_FILENAMES or suffix in SECRET_SUFFIXES:
        return True
    if name.startswith(".env") or name.startswith("id_rsa") or name.startswith("id_ed25519"):
        return True
    if name.startswith("service-account") or name.endswith("service-account.json"):
        return True
    if SECRET_NAME_HINTS.search(name) and suffix in {".json", ".yaml", ".yml", ".txt", ".ini", ".cfg", ".conf", ".toml", ""}:
        return True
    return False


def looks_binary(prefix: bytes, rel_path: str = "") -> bool:
    if Path(rel_path).name.lower().endswith(tuple(BINARY_SUFFIXES)):
        return True
    if not prefix:
        return False
    if b"\x00" in prefix:
        return True
    printable = set(bytes(string.printable, "ascii"))
    nontext = sum(1 for byte in prefix if byte not in printable and byte not in (9, 10, 13))
    return nontext / max(1, len(prefix)) > 0.15


def redact_secrets(text: str) -> tuple[str, int]:
    """Redact credential-like material. Used for evidence snippets and source previews."""
    if not text:
        return text, 0
    count = 0
    result = text
    for _name, pattern in CONTENT_SECRET_PATTERNS:
        def _replace(match: re.Match[str]) -> str:
            nonlocal count
            count += 1
            value = match.group(0)
            if "secret_assignment" == _name or "env_secret_value" == _name:
                # Keep the key, hide the value only.
                if match.lastindex and match.group(0).endswith(match.group(match.lastindex)):
                    prefix = match.group(0)[: -len(match.group(match.lastindex))]
                    return f"{prefix}«redacted»"
            return "«redacted:" + value[:12].replace("\n", " ")[:12] + "…»"
        result = pattern.sub(_replace, result)
    return result, count


def has_embedded_secret(text: str) -> bool:
    return any(pattern.search(text) for _name, pattern in CONTENT_SECRET_PATTERNS)


def safe_resolve(root: str | Path, rel_path: str) -> Path:
    root_path = Path(root).resolve()
    if "\x00" in rel_path:
        raise PathSecurityError("Invalid path")
    candidate = Path(rel_path)
    if candidate.is_absolute():
        # Accept absolute paths only when they are inside the project root.
        resolved = candidate.resolve()
    else:
        resolved = (root_path / candidate).resolve()
    try:
        resolved.relative_to(root_path)
    except ValueError as exc:
        raise PathSecurityError("Path escapes the selected project") from exc
    return resolved


def read_source_lines(root: str | Path, rel_path: str, max_bytes: int = 2_000_000) -> list[str]:
    """Resolve inside the project root, enforce the preview size cap, return lines."""
    path = safe_resolve(root, rel_path)
    if not path.is_file():
        raise FileNotFoundError("File not found")
    if path.stat().st_size > max_bytes:
        raise ValueError("File is too large to preview")
    return path.read_text(encoding="utf-8", errors="replace").splitlines()


def validate_project_root(raw_path: str) -> Path:
    cleaned = raw_path.strip().strip('"').strip("'")
    if not cleaned:
        raise PathSecurityError("No folder selected")
    path = Path(os.path.expandvars(os.path.expanduser(cleaned))).resolve()
    if not path.exists():
        raise PathSecurityError("That folder does not exist")
    if not path.is_dir():
        raise PathSecurityError("The selected path is a file, not a folder")
    if path.parent == path:
        raise PathSecurityError("Refusing to analyze an entire filesystem root. Select a specific project folder.")
    if path.name.lower() in {"windows", "system32", "program files", "program files (x86)"}:
        raise PathSecurityError("Refusing to analyze a system directory. Select your project folder.")
    return path


def fs_roots() -> list[str]:
    roots: list[str] = []
    home = Path.home()
    roots.append(str(home))
    if os.name == "nt":
        for letter in string.ascii_uppercase:
            drive = Path(f"{letter}:\\")
            try:
                if drive.exists():
                    roots.append(str(drive))
            except OSError:
                continue
    else:
        roots.append("/")
    seen: set[str] = set()
    unique = []
    for item in roots:
        if item not in seen:
            seen.add(item)
            unique.append(item)
    return unique
