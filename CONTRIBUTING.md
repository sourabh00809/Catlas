# Contributing to Catlas

Thanks for helping map the world's codebases — honestly, with evidence.

## Ground rules

- **Evidence over guesses.** Features must keep the "what we claim → source
  line" chain intact. If analysis cannot prove something, disclose it as
  unresolved instead of inferring it.
- **Local-first.** No uploads, no telemetry, no executed project code. Loopback
  only. See [docs/architecture.md](docs/architecture.md) for the threat model.
- **Light by design.** Render only visible nodes; keep parsers capped; prefer
  incremental work over full rescans.

## Setup

```powershell
# Backend (Python 3.11+)
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
pip install -r requirements-dev.txt   # tests only
python -m app.main        # http://127.0.0.1:8756

# Frontend (Node.js 20 LTS) — second terminal
cd frontend
npm install
npm run dev               # http://127.0.0.1:5173
```

The bundled demo project is `examples/taskflow` — open it from the project
picker to see a full FastAPI + React graph.

## Before opening a PR

```bash
node scripts/sync-version.mjs --check   # version consistency gate
node --test launcher/cli.test.mjs       # launcher unit tests
cd backend && python -m pytest -q       # backend suite
cd frontend && npm test && npm run build
```

CI runs all of the above on every pull request.

## Versioning

One `VERSION` file rules them all. Never hand-edit version numbers in
package files — run `node scripts/sync-version.mjs <x.y.z>`. Release tags
look like `v0.1.0` (stable) or `v0.2.0-beta.1` (beta channel).
See [docs/releases.md](docs/releases.md).

## Reporting bugs

Use the bug template. Include the project shape (languages/frameworks), what
the graph claimed vs. what the source says (file + line), and your OS/shell.
Screenshots welcome — the marketing site uses real ones.
