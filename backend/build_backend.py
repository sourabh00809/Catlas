"""Cross-platform PyInstaller build script for the Code Atlas backend."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent


def main() -> None:
    dist_dir = BACKEND_DIR / "dist"
    build_dir = BACKEND_DIR / "build"
    if dist_dir.exists():
        shutil.rmtree(dist_dir)
    if build_dir.exists():
        shutil.rmtree(build_dir)

    excludes = [
        "torch",
        "torchvision",
        "tensorflow",
        "tensorboard",
        "keras",
        "transformers",
        "ultralytics",
        "scipy",
        "matplotlib",
        "pandas",
        "numpy",
        "sklearn",
        "scikit-learn",
        "skimage",
        "cv2",
        "PIL",
        "PyQt5",
        "streamlit",
        "gradio",
        "bokeh",
        "altair",
        "holoviews",
        "datashader",
        "pytest",
        "mypy",
        "ruff",
        "IPython",
        "tkinter",
    ]
    exclude_args: list[str] = []
    for mod in excludes:
        exclude_args.extend(["--exclude-module", mod])

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--name",
        "code-atlas-backend",
        "--paths",
        str(BACKEND_DIR),
        "--collect-all",
        "tree_sitter",
        "--collect-all",
        "tree_sitter_javascript",
        "--collect-all",
        "tree_sitter_typescript",
        "--collect-submodules",
        "uvicorn",
        "--collect-submodules",
        "sqlalchemy",
        "--collect-submodules",
        "app",
        *exclude_args,
        str(BACKEND_DIR / "run_server.py"),
    ]
    print("Running:", " ".join(cmd))
    subprocess.run(cmd, cwd=str(BACKEND_DIR), check=True)
    exe_name = "code-atlas-backend.exe" if os.name == "nt" else "code-atlas-backend"
    target = dist_dir / "code-atlas-backend" / exe_name
    if not target.is_file():
        raise FileNotFoundError(f"Expected built backend binary at {target}")
    print(f"Built backend binary: {target}")


if __name__ == "__main__":
    main()

