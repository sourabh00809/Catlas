from __future__ import annotations

from pathlib import Path

import pytest

from app.security import (
    PathSecurityError,
    has_embedded_secret,
    is_secret_path,
    redact_secrets,
    safe_resolve,
    validate_project_root,
)


def test_redacts_known_credential_shapes():
    text = (
        "AWS=AKIAABCDEFGHIJKLMNOP\n"
        "openai=sk-abcdefghijklmnopqrstuvwxyz0123456789\n"
        "auth: Bearer abcdefghijklmnopqrstuvwxyz\n"
        'password = "hunter2hunter2"\n'
    )
    cleaned, count = redact_secrets(text)
    assert count >= 4
    assert "AKIAABCDEFGHIJKLMNOP" not in cleaned
    assert "sk-abcdefghijklmnop" not in cleaned
    assert "hunter2hunter2" not in cleaned
    assert "password" in cleaned  # keep the key, hide the value


def test_has_embedded_secret_detects_private_key():
    assert has_embedded_secret("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----")
    assert not has_embedded_secret("const total = items.length;")


def test_secret_paths_are_excluded():
    assert is_secret_path(".env")
    assert is_secret_path("config/.env.local")
    assert is_secret_path("keys/server.key")
    assert is_secret_path("id_rsa")
    assert is_secret_path("credentials.json")
    assert is_secret_path("config/aws-credentials.yaml")
    assert not is_secret_path("src/app.py")
    assert not is_secret_path("docs/architecture.md")


def test_safe_resolve_blocks_traversal(tmp_path):
    root = tmp_path / "project"
    (root / "src").mkdir(parents=True)
    (root / "src" / "app.py").write_text("print('ok')\n", encoding="utf-8")
    outside = tmp_path / "outside.txt"
    outside.write_text("secret\n", encoding="utf-8")

    assert safe_resolve(root, "src/app.py") == (root / "src" / "app.py").resolve()
    assert safe_resolve(root, str(root / "src" / "app.py")) == (root / "src" / "app.py").resolve()
    with pytest.raises(PathSecurityError):
        safe_resolve(root, "../outside.txt")
    with pytest.raises(PathSecurityError):
        safe_resolve(root, str(outside))


def test_validate_project_root_rejects_files_and_roots(tmp_path):
    project = tmp_path / "project"
    project.mkdir()
    assert validate_project_root(str(project)) == project.resolve()

    file_path = tmp_path / "file.py"
    file_path.write_text("x = 1\n", encoding="utf-8")
    with pytest.raises(PathSecurityError):
        validate_project_root(str(file_path))

    missing = tmp_path / "missing"
    with pytest.raises(PathSecurityError):
        validate_project_root(str(missing))

    drive_root = Path(Path.cwd().anchor)
    if drive_root.parent == drive_root:
        with pytest.raises(PathSecurityError):
            validate_project_root(str(drive_root))
