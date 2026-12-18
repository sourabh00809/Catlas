<p align="center">
  <img src="docs/assets/brand-logo.png" alt="Catlas mascot" width="150" />
</p>

<h1 align="center">CATLAS</h1>

<p align="center">
  <a href="https://youtu.be/6etyHOkBhoA"><strong>Watch the walkthrough</strong></a> ·
  <a href="https://catlas-sooty.vercel.app/"><strong>Download Catlas</strong></a> ·
  <a href="#quick-start"><strong>Build from source</strong></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-blue.svg" alt="License: Apache-2.0" /></a>
  <a href="https://github.com/sourabh00809/Catlas/releases/latest"><img src="https://img.shields.io/github/v/release/sourabh00809/Catlas" alt="Latest release" /></a>
  <a href="https://github.com/sourabh00809/Catlas/releases"><img src="https://img.shields.io/github/downloads/sourabh00809/Catlas/total" alt="Downloads" /></a>
  <a href="https://discord.gg/eWWKcyV74"><img src="https://img.shields.io/badge/Discord-Join%20the%20Catlas%20pack-5865F2?logo=discord&logoColor=white" alt="Discord" /></a>
  <a href="https://youtu.be/6etyHOkBhoA"><img src="https://img.shields.io/badge/YouTube-Watch%20the%20walkthrough-FF0000?logo=youtube&logoColor=white" alt="YouTube" /></a>
  <a href="https://x.com/sourabh_nokhwal"><img src="https://img.shields.io/badge/X-%40sourabh__nokhwal-000000?logo=x&logoColor=white" alt="X" /></a>
  <a href="https://www.reddit.com/r/CATLAS/"><img src="https://img.shields.io/badge/Reddit-r%2FCATLAS-FF4500?logo=reddit&logoColor=white" alt="Reddit" /></a>
  <a href="https://www.linkedin.com/in/sourabh-nokhwal/"><img src="https://img.shields.io/badge/LinkedIn-Sourabh%20Nokhwal-0A66C2?logo=linkedin&logoColor=white" alt="LinkedIn" /></a>
</p>

Catlas statically analyzes a folder on your machine and turns it into an interactive, typed graph:
systems, folders, files, classes, functions, routes, data stores and the relationships between them.
Every edge that claims a relationship points back to a source line. Anything the analyzer cannot prove
is left out and reported instead of guessed. **Nothing is uploaded, and analyzed code is never executed.**

## Show, Don't Tell: Six Views, One Codebase

Reading a new codebase means holding five views in your head at once: the folder layout, the services,
the call graph, the data flow and the request path. Catlas makes those views explicit. The six views
are Architecture, Files, Call graph, Data flow, Dependencies and Execution path, plus generated
walkthroughs in the sidebar. The screenshots below are v1.0.0 in the light theme, analyzing real
projects, a folder maze with dozens of research files, a Python script's call graph, data stores
behind folders, and a full-stack app.

| View | What it shows | Preview |
| --- | --- | --- |
| **Files** | Progressive drill-down: expand a folder one level at a time into a balanced matrix, here, 38 research files under one boundary | [![Files view](docs/screenshots/v1-files.png)](docs/screenshots/v1-files.png) |
| **Call graph** | Statically resolved `calls` edges between Python functions, each anchored to a call site | [![Call graph view](docs/screenshots/v1-callgraph.png)](docs/screenshots/v1-callgraph.png) |
| **Data flow** | Folders that read from and write to data stores, with the table or key behind every edge | [![Data flow view](docs/screenshots/v1-dataflow.png)](docs/screenshots/v1-dataflow.png) |
| **Architecture** | The whole system at a glance: frontend requests backend, backend reaches its data stores and an external API | [![Architecture view](docs/screenshots/v1-architecture.png)](docs/screenshots/v1-architecture.png) |

Click any node or edge and the **evidence inspector** shows its facts, neighbours, and the exact
file/line snippets behind it: syntax-highlighted with GitHub's Primer theme in both dark and light:

<p align="center">
  <img src="docs/screenshots/v1-inspector.png" alt="Evidence inspector for run_server.py: file facts, incoming CONTAINS relations, Open source and Focus in graph actions" width="360" />
  <br />
  <strong>Evidence inspector:</strong> facts, relations and source evidence for the selected item.
</p>
<p align="center">
  <img src="docs/screenshots/v1-search.png" alt="Search palette with results for users across a database, a file, routes and functions" width="300" />
  <img src="docs/screenshots/v1-source.png" alt="Open source viewer: syntax-highlighted build_backend.py with a line-number gutter" width="300" />
  <img src="docs/screenshots/v1-sidebar.png" alt="Sidebar: six views, walkthroughs list, Re-analyze project and Watch for changes" width="200" />
  <br />
  <strong>Search everything</strong> with Ctrl/Cmd+K, <strong>open any file</strong> syntax-highlighted from the inspector, and switch <strong>views and walkthroughs</strong> from one sidebar.
</p>

### Highlights

- **Progressive drill-down**: expand one level of direct contents on demand, packed into a balanced
  matrix; double-click focuses without expanding hidden children; clearing focus restores exactly
  where you left off.
- **A canvas that earns its keep**: Pan (`V`) and Box-select (`B`) cursors, group/ungroup (`G`/`Shift+G`),
  frame selection (`Z`), full-window graph (`F`), movable group boxes, four-sided curved links that
  follow nodes as they move, directional hover lanes over neighbours, and a top-right relation legend
  whose letter shortcuts (`Alt+<letter>`) toggle arrow types.
- **Honest limits**: dynamic dispatch, callbacks and reflection are recorded as `unresolved_calls`
  and disclosed in the inspector, never silently invented.
- **Walkthroughs and search**: sidebar walkthroughs ("Get the lay of the land", "Follow GET …") generated
  from the real graph; `Ctrl/Cmd+K` searches files, symbols, routes and tables.
- **Incremental analysis**: only changed files are re-parsed; the sidebar's **Watch for changes** toggle
  re-analyzes on save, and **Re-analyze project** forces a fresh pass.

## Downloads

Current release: **v1.0.0**. Every file below is on the
[v1.0.0 release page](https://github.com/sourabh00809/Catlas/releases/tag/v1.0.0)
with its SHA-256 hash in `SHA256SUMS.txt`.

| Platform | Download (v1.0.0) | Size |
| --- | --- | --- |
| Windows 10 1809+ (x64) | [Catlas-Setup-1.0.0-x64.exe](https://github.com/sourabh00809/Catlas/releases/download/v1.0.0/Catlas-Setup-1.0.0-x64.exe) (folder picker + shortcuts) · [Catlas-Portable-1.0.0-x64.exe](https://github.com/sourabh00809/Catlas/releases/download/v1.0.0/Catlas-Portable-1.0.0-x64.exe) | ~107 MB · ~99 MB |
| macOS 12+ (Apple Silicon) | [Catlas-1.0.0-mac-arm64.dmg](https://github.com/sourabh00809/Catlas/releases/download/v1.0.0/Catlas-1.0.0-mac-arm64.dmg) · [.zip](https://github.com/sourabh00809/Catlas/releases/download/v1.0.0/Catlas-1.0.0-mac-arm64.zip) (in-app updater) | ~125 MB · ~121 MB |
| Linux (glibc 2.28+, x86_64) | [Catlas-1.0.0-x86_64.AppImage](https://github.com/sourabh00809/Catlas/releases/download/v1.0.0/Catlas-1.0.0-x86_64.AppImage) · [Catlas-1.0.0-amd64.deb](https://github.com/sourabh00809/Catlas/releases/download/v1.0.0/Catlas-1.0.0-amd64.deb) | ~151 MB · ~122 MB |

Grab the latest from [catlas-sooty.vercel.app](https://catlas-sooty.vercel.app/) or
[GitHub Releases](https://github.com/sourabh00809/Catlas/releases/latest), or use
the **Catlas Launcher**: zero-dependency, theme-aware, checksum-verifying:

```bash
node launcher/cli.mjs open            # check + download + open the installer
node launcher/cli.mjs check --json    # what would this machine get?
node launcher/cli.mjs open --channel beta
```

The Windows setup wizard asks where the program files should go (per-user, no admin password), then
adds Start menu and desktop shortcuts, click one and Catlas runs. Step-by-step per-OS instructions,
including uninstall and silent install: [docs/install.md](docs/install.md).

Minimum requirements: 4 GB RAM (8 GB recommended), 500 MB disk, 1024×640 display. End users need **no
Python and no Node.js**: both runtimes are bundled. Details: [packaging/README.md](packaging/README.md).

## Quick start

Build from source (Python **3.11+**, Node.js **20 LTS**):

```powershell
# Backend: terminal 1
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m app.main            # http://127.0.0.1:8756

# Frontend: terminal 2
cd frontend
npm install
npm run dev                   # http://127.0.0.1:5173
```

Open `examples/taskflow` from the project picker to see a full-stack graph in seconds. Or package
the desktop app (`cd desktop && npm run dist:win` / `dist:mac` / `dist:linux`), see
[packaging/README.md](packaging/README.md).

## Updates & versions

One `VERSION` file rules every package; tags cut releases:

```bash
node scripts/sync-version.mjs --check   # CI gate: all packages share VERSION
node scripts/sync-version.mjs 0.2.0     # stamp a new version everywhere
git tag v0.2.0 && git push origin v0.2.0
```

The desktop app checks the **stable** channel at startup and every 4 hours (beta follows
prereleases), then offers *Restart to update* from the title bar. Full process:
[docs/releases.md](docs/releases.md).

## Limitations

Straight answers, no fine print:

- **Installers are unsigned, for budget reasons.** Catlas is free and built by one developer. Windows
  code signing needs a paid OV certificate, and macOS distribution needs the $99/year Apple Developer
  Program, so v1.0.0 ships unsigned: Windows shows a SmartScreen prompt (**More info → Run anyway**)
  and macOS asks you to right-click → **Open** the first time (steps in
  [docs/install.md](docs/install.md)). Every download still carries a SHA-256 hash in
  `SHA256SUMS.txt`. The signing pipeline is already wired in CI (see "Code signing" in
  [docs/releases.md](docs/releases.md)): once certificates are funded and their secrets added, signed
  installers ship automatically with no code changes.
- **Static analysis only.** Dynamic dispatch, reflection and callback-heavy code cannot always be
  resolved; those calls are recorded as unresolved and shown in the inspector instead of being
  guessed. The execution path view is a static walk, not a runtime trace.
- **Single-user, loopback only.** The local API has no authentication, by design for a desktop tool.
  Do not expose the port on a shared machine or network.
- **Scan caps.** Default ceilings are 20,000 files, 250 MB of source, 1 MB per file and 240 seconds
  of scanning per run (configurable via `CODE_ATLAS_MAX_*` environment variables, see
  `backend/app/config.py`). Bigger trees analyze partially, and say so.

<p align="center">
  <img src="docs/assets/asking-for-coffee.jpg" alt="The Catlas mascot holding out a coffee mug: coffee bruhh??" width="300" />
  <br />
  <strong>coffee bruhh??</strong><br />
  <strong>Catlas is free and open source.</strong> If it saved you an afternoon, scan to chip in, or visit
  <a href="https://www.buymeacoffee.com/sourabh.nokhwal"><strong>buymeacoffee.com/sourabh.nokhwal</strong></a>
  <br /><br />
  <a href="https://www.buymeacoffee.com/sourabh.nokhwal"><img src="docs/assets/buy-me-a-coffee-qr.png" alt="Buy Me a Coffee QR code for the Catlas mascot" width="150" /></a>
</p>

## Privacy & security

- **Loopback only** (`127.0.0.1:8756`); CORS restricted to local origins. **No uploads.**
- **No execution**: Python via `ast`, JS/TS via tree-sitter in memory. Project code never runs.
- **Path sandboxing**: every file request resolves inside the selected project root.
- **Secret exclusion**: `.env`, keys and credentials are skipped; credential-like strings are
  redacted before display.
- **Local SQLite** under your user profile; delete it to delete every graph.

Threat model and limits: [docs/architecture.md](docs/architecture.md) ·
Trust rules: [docs/evidence-and-trust.md](docs/evidence-and-trust.md)

## Documentation

- [Architecture](docs/architecture.md): pipeline, views, security model
- [Evidence & trust](docs/evidence-and-trust.md): what "verified" means
- [Releases & updates](docs/releases.md) - versioning, channels, rollback
- [Install guide](docs/install.md) - folder picker, shortcuts, uninstall, silent install
- [Packaging](packaging/README.md) - installers, requirements, checksums
- [Launcher](launcher/README.md): channels, config, tests
- [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Changelog](CHANGELOG.md)

## License

Licensed under the [Apache License, Version 2.0](LICENSE). Copyright © 2026 Sourabh Nokhwal and the
Catlas contributors. Third-party notices are in [NOTICE](NOTICE).
