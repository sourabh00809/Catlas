# Code Atlas — Tauri shell (phase A proof of concept)

This directory is the first step of the staged migration away from Electron. It
is a Tauri 2 shell in front of the **unchanged** Python/FastAPI backend and the
**unchanged** built React frontend.

Status: proof of concept. It is not wired into packaging, CI, signing or
auto-update yet.

## What it does

1. Picks a free loopback port (prefers `8756`, or `CODE_ATLAS_PORT` when set).
2. Starts `python -m app.main` in `backend/` with the same environment contract
   the Electron shell uses (`CODE_ATLAS_HOST`, `CODE_ATLAS_PORT`).
3. Shows a loading page and polls the Rust command `backend_status`.
4. Once the backend accepts TCP connections, navigates the webview to
   `http://127.0.0.1:<port>/`, which serves the existing frontend from
   `frontend/dist`.
5. Kills the backend process tree (`taskkill /T`) when the shell exits.

Python resolution order:

1. `CODE_ATLAS_PYTHON`
2. `backend/.venv/Scripts/python.exe` (or `bin/python` on Unix)
3. `python` / `python3` on `PATH`

The checkout root is found next to this crate. Override with
`CODE_ATLAS_REPO_ROOT` when running from another working directory.

To attach the shell to an already-running backend (useful for development and
for isolating measurements), set `CODE_ATLAS_BACKEND_URL`, for example
`http://127.0.0.1:8756`; the shell then skips spawning Python.

Backend stdout/stderr is written to `backend.log` in the app log directory
(`%LOCALAPPDATA%\com.codeatlas.desktop\logs` on Windows); the loading page shows
the tail of that file when startup fails.

## Build and run

Requires the Rust MSVC toolchain and the WebView2 runtime (present on Windows 11
and current Windows 10).

```powershell
cd desktop-tauri
cargo build            # debug
cargo run              # start the shell
cargo build --release  # optimised shell
```

The frontend must already be built (`npm run build` in `frontend/`) so the
backend has assets to serve.

## Known gaps before this can replace Electron

- The frontend's `window.codeAtlasDesktop` bridge (folder picker, window
  controls, updater) is Electron-specific. The UI degrades gracefully without
  it: the native window frame is used and the project picker accepts a typed
  path. Reimplementing the bridge as Tauri commands is the next migration step.
- No bundling: Python and the TypeScript helper are not yet shipped as
  resources, and `bundle.active` is `false`.
- No single-instance guard, updater, or code signing.
- Verified against WebView2's Chromium, not against every platform's webview.

## Why this shape

The existing HTTP/SSE contract stays intact, so the React app and the analysis
pipeline are untouched. That keeps the measured option-C improvements and makes
each later step independently verifiable.

## Measured result (2026-12-13)

This POC was built to test the assumption behind phase A: that replacing
Electron with Tauri reduces weight on Windows. It does not, on this machine.

| Same DB/project, 15 s settle | Electron 35 | Tauri 2 + WebView2 158 |
| --- | --- | --- |
| Total working set | 763–813 MB | 890–1049 MB |
| Total private bytes | 625–668 MB | 667–953 MB |
| Startup to app page | 1.75–2.14 s | 2.21–3.12 s |
| Shell + renderer | 317–336 MB WS | 165–226 MB WS |
| GPU process | 262–305 MB WS | 380–498 MB WS |

The shell and renderer are smaller, but WebView2's GPU process is much larger
than Electron's for the same UI, so total memory goes up. Startup is set by the
Python backend either way. The real win is distribution size: a 6.1 MB release
shell versus a 284 MB bundled Electron runtime.

Details and control experiments are in
[`../docs/performance-and-migration.md`](../docs/performance-and-migration.md)
§8. Treat this directory as a verified experiment, not as the shipping shell.
