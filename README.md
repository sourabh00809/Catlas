<p align="center">
  <img src="docs/assets/mascot.png" alt="Catlas mascot" width="120" />
</p>

# Catlas

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/sourabh00809/Catlas)](https://github.com/sourabh00809/Catlas/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/sourabh00809/Catlas/total)](https://github.com/sourabh00809/Catlas/releases)
[![Discord](https://img.shields.io/badge/Discord-Join%20the%20Catlas%20pack-5865F2?logo=discord&logoColor=white)](https://discord.gg/eWWKcyV74)
[![YouTube](https://img.shields.io/badge/YouTube-Watch%20the%20walkthrough-FF0000?logo=youtube&logoColor=white)](https://www.youtube.com/)
[![X](https://img.shields.io/badge/X-%40sourabh__nokhwal-000000?logo=x&logoColor=white)](https://x.com/sourabh_nokhwal)
[![Reddit](https://img.shields.io/badge/Reddit-r%2FCATLAS-FF4500?logo=reddit&logoColor=white)](https://www.reddit.com/r/CATLAS/)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-Sourabh%20Nokhwal-0A66C2?logo=linkedin&logoColor=white)](https://www.linkedin.com/in/sourabh-nokhwal/)

**AI wrote it. Catlas shows you what it actually does.**

[Watch the walkthrough on YouTube](https://www.youtube.com/) · [Download Catlas](https://github.com/sourabh00809/Catlas/releases/latest) · [Build from source](#quick-start)

Catlas statically analyzes a folder on your machine and turns it into an interactive, typed graph:
systems, folders, files, classes, functions, routes, data stores and the relationships between them.
Every edge that claims a relationship points back to a source line. Anything the analyzer cannot prove
is left out and reported instead of guessed. **Nothing is uploaded, and analyzed code is never executed.**

## Show, Don't Tell: Eight Views, One Codebase

Reading a new codebase means holding five views in your head at once: the folder layout, the services,
the call graph, the data flow and the request path. Catlas makes those views explicit. All screenshots
below are the real app analyzing the bundled [`examples/taskflow`](examples/taskflow) (FastAPI + React).

| View | What it shows | Preview |
| --- | --- | --- |
| **Overview** | Inferred systems and how they relate (grouping is heuristic, and labelled as such) | [![Overview](docs/screenshots/overview.png)](docs/screenshots/overview.png) |
| **Architecture** | Systems, top-level folders and the project, with imports/calls/requests between groups | [![Architecture](docs/screenshots/architecture.png)](docs/screenshots/architecture.png) |
| **Files** | Folder tree and analyzed files, each with its real language logo | [![Files](docs/screenshots/files.png)](docs/screenshots/files.png) |
| **Call graph** | Statically resolved calls, inheritance, implementation, tests and handlers | [![Call graph](docs/screenshots/callgraph.png)](docs/screenshots/callgraph.png) |
| **Data flow** | Statically known arguments, returns, database reads/writes and API requests | [![Data flow](docs/screenshots/dataflow.png)](docs/screenshots/dataflow.png) |
| **Dependencies** | Files, internal modules and external libraries — every `IMPORTS` edge anchored to an import statement | [![Dependencies](docs/screenshots/dependencies.png)](docs/screenshots/dependencies.png) |
| **Execution path** | A static route-to-data walk (route → function → method → repository). **Not a runtime trace** | [![Execution path](docs/screenshots/execution.png)](docs/screenshots/execution.png) |
| **Impact** | Reverse references to a focused element: who may be affected by a change. **Not a guarantee** | [![Impact](docs/screenshots/impact.png)](docs/screenshots/impact.png) |

Click any node or edge and the **evidence inspector** shows its facts, neighbours, and the exact
file/line snippets behind it — syntax-highlighted with GitHub's Primer theme in both dark and light:

[![Evidence inspector](docs/screenshots/inspector.png)](docs/screenshots/inspector.png)

### Highlights

- **Progressive drill-down** — expand one level of direct contents on demand, packed into a balanced
  matrix; double-click focuses without expanding hidden children; clearing focus restores exactly
  where you left off.
- **A canvas that earns its keep** — Pan/Box tools (`V`/`B`), movable groups (`G`), four-sided curved
  links that follow nodes as they move, and directional hover lanes over neighbours.
- **Honest limits** — dynamic dispatch, callbacks and reflection are recorded as `unresolved_calls`
  and disclosed in the inspector, never silently invented.
- **Guided questions & walkthroughs** generated from the real graph; `Ctrl/Cmd+K` searches everything.
- **Incremental analysis** — only changed files are re-parsed; optional watch mode re-analyzes on save.

## Downloads

| Platform | Downloads |
| --- | --- |
| Windows 10 1809+ (x64) | `Catlas-Setup-<version>-x64.exe` (folder picker + shortcuts) · `Catlas-Portable-<version>-x64.exe` |
| macOS 12+ (Apple Silicon) | `Catlas-<version>-mac-arm64.dmg` · `.zip` (in-app updater) |
| Linux (glibc 2.28+) | `Catlas-<version>-x86_64.AppImage` · `Catlas-<version>-amd64.deb` |

Grab the latest from [GitHub Releases](https://github.com/sourabh00809/Catlas/releases/latest), or use
the **Catlas Launcher** — zero-dependency, theme-aware, checksum-verifying:

```bash
node launcher/cli.mjs open            # check + download + open the installer
node launcher/cli.mjs check --json    # what would this machine get?
node launcher/cli.mjs open --channel beta
```

The Windows setup wizard asks where the program files should go (per-user, no admin password), then
adds Start menu and desktop shortcuts — click one and Catlas runs. Step-by-step per-OS instructions,
including uninstall and silent install: [docs/install.md](docs/install.md).

Minimum requirements: 4 GB RAM (8 GB recommended), 500 MB disk, 1024×640 display. End users need **no
Python and no Node.js** — both runtimes are bundled. Details: [packaging/README.md](packaging/README.md).

## Quick start

Build from source (Python **3.11+**, Node.js **20 LTS**):

```powershell
# Backend — terminal 1
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m app.main            # http://127.0.0.1:8756

# Frontend — terminal 2
cd frontend
npm install
npm run dev                   # http://127.0.0.1:5173
```

Open `examples/taskflow` from the project picker to see a full-stack graph in seconds. Or package
the desktop app (`cd desktop && npm run dist:win` / `dist:mac` / `dist:linux`) — see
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

## Privacy & security

- **Loopback only** (`127.0.0.1:8756`); CORS restricted to local origins. **No uploads.**
- **No execution** — Python via `ast`, JS/TS via tree-sitter in memory. Project code never runs.
- **Path sandboxing** — every file request resolves inside the selected project root.
- **Secret exclusion** — `.env`, keys and credentials are skipped; credential-like strings are
  redacted before display.
- **Local SQLite** under your user profile; delete it to delete every graph.

Threat model and limits: [docs/architecture.md](docs/architecture.md) ·
Trust rules: [docs/evidence-and-trust.md](docs/evidence-and-trust.md)

## Documentation

- [Architecture](docs/architecture.md) — pipeline, views, security model
- [Evidence & trust](docs/evidence-and-trust.md) — what "verified" means
- [Releases & updates](docs/releases.md) - versioning, channels, rollback
- [Install guide](docs/install.md) - folder picker, shortcuts, uninstall, silent install
- [Packaging](packaging/README.md) - installers, requirements, checksums
- [Launcher](launcher/README.md) — channels, config, tests
- [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Changelog](CHANGELOG.md)

## Community

| | |
| --- | --- |
| 💬 Discord | [discord.gg/eWWKcyV74](https://discord.gg/eWWKcyV74) — builds, questions, show your maps |
| 🟠 Reddit | [r/CATLAS](https://www.reddit.com/r/CATLAS/) |
| ▶️ YouTube | [Walkthroughs & demos](https://www.youtube.com/) |
| 𝕏 X | [@sourabh_nokhwal](https://x.com/sourabh_nokhwal) |
| 💼 LinkedIn | [Sourabh Nokhwal](https://www.linkedin.com/in/sourabh-nokhwal/) |
| ☕ Buy Me a Coffee | [buymeacoffee.com/sourabh.nokhwal](https://buymeacoffee.com/sourabh.nokhwal) |

## Support the project

Catlas is free and open source, built by one developer between cups of coffee. If the map saved you
an afternoon, the mascot accepts tips:

<table>
  <tr>
    <td><img src="docs/assets/coffee-mascot.png" alt="The Catlas mascot in dusty beggar clothes holding out an empty mug: coffee bruhh??" width="300" /></td>
    <td>
      <strong>coffee bruhh??</strong><br/><br/>
      Every coffee funds the next release — new languages, better resolution, faster analysis.<br/><br/>
      <a href="https://buymeacoffee.com/sourabh.nokhwal"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-sourabh.nokhwal-FFDD00?logo=buymeacoffee&logoColor=black" alt="Buy Me a Coffee" /></a>
    </td>
    <td><img src="docs/assets/buy-me-a-coffee-qr.png" alt="QR code for buymeacoffee.com/sourabh.nokhwal" width="160" /></td>
  </tr>
</table>

## License

Licensed under the [Apache License, Version 2.0](LICENSE). Copyright © 2026 Sourabh Nokhwal and the
Catlas contributors. Third-party notices are in [NOTICE](NOTICE).
