# Code Atlas

**A local-first visual map of a codebase that shows its evidence.**

Code Atlas statically analyzes a folder on your machine and turns it into an
interactive, typed graph: systems, folders, files, classes, functions, routes,
data stores and the relationships between them. Every edge that claims a
relationship points back to a source line. Anything the analyzer cannot prove is
left out and reported instead of guessed.

Nothing is uploaded, and analyzed code is never executed.

---

## Why

Reading a new codebase usually means holding five views in your head at once:
the folder layout, the services, the call graph, the data flow and the request
path. Code Atlas makes those views explicit, lets you move between them, and
labels every inference so you can tell a verified call from a heuristic grouping.

It is built for the ordinary case: a FastAPI backend, a React frontend, a
monorepo, or a mixed Python/TypeScript project. The bundled
[`examples/taskflow`](examples/taskflow) is a real full-stack app used to develop
and verify the analyzer.

## What it does

- **Eight graph views** — Overview, Architecture, Files, Call graph, Data flow,
  Dependencies, Execution path and Impact.
- **Progressive drill-down** — project → inferred systems → folders and files →
  symbols → source evidence. Expand a card to reveal one level of its direct
  contents on demand (folders, files, methods, fields or nested functions);
  revealed children — and every rendered containment cluster, including nested
  folders — are packed into a balanced matrix (rows and columns stay as close
  as possible — a perfect square for `n = k²`, at most one row/column apart
  otherwise; never a single horizontal or vertical run; nested subtrees move
  as whole blocks; the grid grows toward the shortest clear side; the camera
  stays on the parent — expanding or collapsing never pans or zooms). A strict
  guardrail repacks any cluster that would otherwise fall back into one
  straight row or column, while the first expansion pass never moves cards
  already on screen; double-click (or **Focus in graph**) focuses a rendered
  item without expanding hidden children. Breadcrumbs lead back.
- **Movable groups and box selection** — a Pan/Box cursor toolbar (`V`/`B`)
  supports rectangle selection, and selected cards can be wrapped in a temporary
  group box (`G`, `Shift+G` to remove, `Z` to frame). With one selected
  containing item, `G` can also group that item's **currently rendered** contained
  children without expanding hidden contents; select two or more items to group
  those explicitly. The canvas cursor changes
  with the mode: grab in Pan, crosshair in Box, where pressing or dragging on a
  card selects it instead of moving it. Dragging the box moves the whole group;
  resize handles let the box grow to adopt more cards; generated boxes can
  never shrink below their contained cards (the border stays attached; shrink
  stops at the items), can grow to adopt cards not already inside another box,
  and two generated boxes never merge — only you can overlap them manually.
  Generated boxes are anchored to their contents (an offset from the children's
  bounds rather than a fixed canvas position), so recomputing the layout —
  toggling **Ignore unlinked nodes** or focusing a child after expanding — keeps
  the box attached instead of leaving it behind. Expanded contents use the
  same physical boundary, labelled with the parent name (`Parent · contents · N`)
  above the cards, with one `contains` arrow to the box and one arrow per shared
  relation type. Cross-group relationships always stay drawn, including between
  nested groups. On narrow canvases (both sidebars open) the cursor toolbar
  compacts to icons and the provenance panel collapses behind an info button so
  the overlays never overlap.
- **Four-sided curved links** — connections can attach on any side of a card
  or group; each link uses the source/target side pair with the shortest current
  distance and follows nodes as they move or resize. Parallel relations between
  the same pair take successive side pairs, so each type keeps its own label at a
  different point instead of merging into one. `CONTAINS` arrows remain
  readable even when unrelated nodes are dimmed; explicit type filters can still
  hide a type. Every view includes real containment edges and automatic boxes
  around structural parents with at least two rendered children; no relationships
  are invented.
- **Directional hover/selection affordance** — in a dense call cluster many
  arrows merge, so hovering or selecting a card turns every directly connected
  neighbour's boundary into a marching-dash flow lane coloured by the relation
  (`CALLS` cyan, etc.), with the dashes running opposite ways for incoming vs
  outgoing. A tiny badge on each neighbour reads `i` when a link arrives from the
  focused card, `o` when the neighbour calls the focused card, and `i/o` when
  both directions exist (hover the badge for the relation type and source name).
  Containment is structural, so it is excluded; a freshly loaded graph is not
  covered in rings until you hover or select.
- **Ignore unlinked nodes** — an **Ignore unlinked nodes** checkbox removes
  nodes with no incident relationship from the current canvas only. Remaining
  separate connected components are re-laid-out closer together and framed at
  normal `1×` scale. It works on focused or unfocused graphs; it does not
  require everything to fit, does not shrink card text, does not change saved
  results, and can be turned off to restore the full rendered graph. A
  **Connected only · not full graph** badge makes the filtered scope explicit.
- **Evidence on demand** — the inspector shows the node or edge, facts,
  neighbours, and the exact file/line snippets behind it.
- **Reversible focus and pins** — clearing focus restores the exact projection
  you left (view, depth, expansions, selection and inspector trail). Pin an
  inspector item to keep it beside the current one, browse elsewhere, then
  return with one click.
- **Honest limits** — only calls that cannot be resolved statically (dynamic
  dispatch, callbacks, reflection, computed properties) are recorded as
  `unresolved_calls` and disclosed in the inspector. Builtins, external imports
  and ordinary container/string/path methods are recognized and excluded, so the
  count reflects real gaps rather than standard-library noise.
- **Light by design** — React Flow renders only visible nodes, the minimap is
  hidden on large graphs, parsing is capped at four workers, and graph responses
  are bounded. Analysis memory is collected between runs.
- **Guided questions and walkthroughs** — generated from the real graph to help a
  newcomer find entry points and trace a request.
- **Search** — `Ctrl/Cmd+K` searches files, symbols, routes and tables.
- **Incremental analysis** — only changed files are re-parsed; unchanged results
  come from a content-hash cache. Optional file watching re-analyzes on change.
- **Optional AI** — off by default. When enabled against a loopback Ollama (or a
  consented external OpenAI-compatible endpoint), explanations are grounded in
  the selected evidence, redacted, size-bounded and cached by source hash.
- **Dark and light themes** built on a neutral palette with the Catlas teal brand
  accent `#2AD1C5` (a deeper teal on light surfaces) for badges, links, focus,
  selection and structural node accents. Source previews and evidence snippets
  are syntax-highlighted with the famous **GitHub (Primer) code theme** —
  GitHub Dark in dark mode and GitHub Light in light mode, using GitHub's
  published prettylights token colours — and the taskbar/window icon is the
  mascot mark on a transparent background.

## Requirements

- Python **3.11+**
- Node.js **18+** (20 LTS recommended)
- Windows, macOS or Linux

The Python analyzer uses the standard `ast` module plus tree-sitter grammars for
JavaScript/TypeScript. A read-only TypeScript Compiler API helper adds semantic
import/call resolution for JS/TS; the app falls back to tree-sitter symbol tables
if the helper is not installed.

## Quick start

### 1. Backend

From the repository root:

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m app.main
```

On macOS/Linux, activate with `source .venv/bin/activate`.

The API listens on `http://127.0.0.1:8756`; interactive docs are at
`http://127.0.0.1:8756/docs`.

### 2. TypeScript semantic helper (recommended)

```powershell
cd backend/tools/ts-semantic
npm install
```

This installs the TypeScript compiler used for in-memory, read-only analysis. It
never runs project code.

### 3. Frontend

In a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. The Vite dev server proxies `/api` to the backend on
port 8756.

### 4. Open a project

1. Click the project chip in the title bar to open the project picker.
2. Browse to a folder (for example `examples/taskflow`) or pick an existing project.
3. Choose **Analyze this folder**.

Analysis runs in the background. Progress streams over SSE, with polling as a
fallback, and the graph refreshes when the job completes.

### Production build

```powershell
cd frontend
npm run build
```

Then start the backend and open `http://127.0.0.1:8756`. FastAPI serves the
built frontend from `frontend/dist` when it exists.

### Desktop app (Windows, macOS, Linux)

Code Atlas can also run and be packaged as a cross-platform Electron desktop app
with a standalone bundled backend (no Python or Node.js required by end users):

```powershell
# 1. Build the frontend
cd frontend
npm run build

# 2. Build the standalone backend binary (requires pyinstaller)
cd ../backend
python build_backend.py

# 3. Install desktop dependencies and launch or package
cd ../desktop
npm install
npm run dev      # run Electron in dev mode
npm run dist     # build native installer for the current OS
```

Use `npm run dist:win`, `npm run dist:mac`, or `npm run dist:linux` on the
corresponding OS, or run the `.github/workflows/build-desktop.yml` workflow to
build installers for all three platforms.

On Windows and Linux the window is frameless and draws its own title bar with a
single **menu button (☰)** containing grouped **File**, **Edit**, **View**,
**Window** and **Help** commands, a **session tab strip** listing every in-app
project session (letter avatar; click active session to switch projects; click
inactive to switch session; **inline double-click rename**, Enter saves / Escape
cancels; hover to close; `+` new), and native-style minimize, maximize/restore
and close controls. The brand mark, app name and version were removed from the
bar; the leading slot holds an **account slot**. `AccountDialog` shows an honest
provider-not-configured state, or real name / email / organization / avatar /
signed-in status when a provider supplies `AccountState`; sign-in / sign-out are
called when exposed. **No account backend or fake identity is included.** On
the right side, an **update button** sits immediately before **minimize**: states
checking / available / downloading / ready / error / disabled, version + progress
+ release notes + per-version dismissal. Help has manual check + **stable /
beta**. It uses **opt-in `electron-updater`** in packaged builds when
`CATLAS_UPDATE_URL` points to a generic release feed; checks at startup,
auto-downloads, schedules checks (`CATLAS_UPDATE_CHECK_INTERVAL_HOURS`, default
4, `0` disables; min 0.25; `CATLAS_UPDATE_CHANNEL=beta`); **Restart to update**
runs `quitAndInstall`. Otherwise it stays disabled; no repository or signed
release feed is invented. Production releases need publishing + signing +
testing + rollback / skipped-version policy. The caption cluster uses standard
Windows caption metrics — three **46 px-wide strips** flush to the top-right
edge, full bar height, **10 px glyphs**, close-hover red (`#e81123`), minimize
→ maximize/restore → close in that order — so minimize/maximize/close land where
every other Windows app puts them; the bar itself is **40 px** tall. The app
menu button, session tabs, account, update and caption strips are
`titlebar-no-drag`, the rest of the bar is a drag region, and double-clicking
empty bar space toggles maximize/restore. **Custom chrome is default.** On
**Windows**, hover maximize for custom **snap-layout picker** (halves /
quadrants / maximize); right-click title bar for system menu. Set
`CATLAS_NATIVE_TITLEBAR_OVERLAY=1` to use optional native Windows
`titleBarOverlay` + OS Snap Layouts, `nativeTheme`, standard native caption, and
138 px reserved on the right; this optional mode is not runtime-tested. The
commands drive the same actions as the shortcuts (open project, re-analyze,
search, theme, zoom, reload, About, full-window graph, keyboard shortcuts,
updates). macOS keeps the native traffic lights and menu bar, with the web
content extended into the title bar, plus the same session tab strip, account
and update. The app enforces a 1024 px minimum width so the inspector and
title-bar controls never collide.

## Using the app

| Action | Result |
| --- | --- |
| Click a node | Opens the inspector with facts, relations and evidence |
| Expand chevron | Reveals one level of the node's direct contents in place; click again to collapse |
| Double-click a node | Focuses the graph on a rendered node **without** auto-expanding hidden children; use the per-card expand control to reveal contents |
| Click an edge | Shows its type, confidence, origin and evidence |
| **Pan / Box** toolbar (`V` / `B`) | Pan mode shows a grab cursor and drags empty space; Box mode shows a crosshair and draws a selection rectangle over cards (middle/right-drag still pans). In Box mode, pressing or dragging on a card selects it rather than moving it |
| **Group** / **Ungroup** (`G` / `Shift+G`) | Wraps selected cards in a temporary movable box; with one selected containing item, groups its currently rendered contents; or removes the selected box. Hidden children are not loaded |
| Drag a group boundary | Moves every card inside that group together; cards stay individually draggable in Pan mode |
| Resize a group boundary | Hover the box for handles on edges and corners; growing an expansion or automatic box adopts the newly enclosed cards not owned by another box; generated boxes clamp shrinking so the border never separates from contained cards; shrinking a manual box drops outside cards or removes it when empty |
| **Frame** (`Z`) | Zooms to the selected cards |
| Pin in the inspector (pin icon) | Keeps the current node/edge beside the inspector; inspect another item, then click the pinned bar to return |
| Clear focus | Restores the projection from before focus (view, depth, expansions, selection, inspector trail) |
| Click a related call or endpoint | Opens that item and keeps a **Back to …** bar for the parent inspector item; `Alt+Left` does the same |
| **Ignore unlinked nodes** | Shows only nodes with incident relationships; remaining components are re-packed, framed at `1×`, clearly marked **not full graph**, and reversible |
| **Full-Window Graph** / expand button | Hides the sidebar and top bar so the graph fills the window; `F`, `Ctrl/Cmd+Shift+F` or `Esc` restores panels. The inspector floats in as a drawer on selection |
| **Collapsible + resizable panels** | `Ctrl/Cmd+B` sidebar; `Ctrl/Cmd+Shift+B` inspector; drag or keyboard-resize splitters; collapsed 40 px rails; inspector auto-collapses when empty; widths + collapsed state + views restored per project |
| **Graph controls** | Unrelated opacity, focus hop depth, incoming/outgoing/mutual filter, hover relation type, animation cap, edge-label semantic zoom / always / never, minimap toggle, raw → rendered + hidden + aggregated + undrawn counts, reset filters |
| **Find in view / saved views** | Search rendered names / types / ids / files; jump to match; save / restore / delete up to 12 per project without reordering; restore view + depth + readability/filter choices |
| **Export** | JSON raw + rendered + filters + timestamp; Mermaid; DOT; CSV; sanitizes callbacks; JSON callbacks etc; SVG/PNG/PDF not included |
| **Keyboard shortcuts** | Help → Keyboard shortcuts, `F1`, `Shift+?`, `Ctrl/Cmd+/`; includes app / workspace / canvas / inspector keys |
| **Session restore + recovery** | Lightweight session tabs + titles + view/depth/focus + selected item + expanded nodes + active tab persist; recover tabs + views + expansions + inspection on reload or process kill when `localStorage` survives on stable origin; re-fetch graph/details without serializing payloads; **inline rename**; panel layout separate per project; desktop prefers `CODE_ATLAS_PORT` or 8756 with random-port fallback |
| **Copy + open source** | Copy rendered source snippets; open absolute source path at line in VS Code or another allowlisted editor protocol |
| **+** (title bar) | Opens a **new in-app project session** inside the same app window (`Ctrl/Cmd+Shift+N`); switch between sessions via tabs; each session keeps its own project/view/selection/focus state |
| `Ctrl/Cmd+K` | Search the project |
| `Esc` | Close the topmost overlay, clear the selection, or exit full-window graph |
| Depth `1–4` | Containment/relationship hops around the focused node. Disabled, with an explanation, when nothing is focused or the view has no focus-based expansion |
| **Re-analyze project** | Incremental analysis (only changed files re-parsed) |
| **Watch for changes** | Enable/disable the file watcher for this project |
| **Open source** | Preview the analyzed file at the relevant lines with syntax highlighting |

The **Guided questions** list and **Walkthroughs** panel are generated from the
stored graph. They are shortcuts into a view, not a separate source of truth.

## Views

| View | Shows | What the edges mean |
| --- | --- | --- |
| **Overview** | Inferred systems and the project root | System membership and aggregate relationships. Grouping is heuristic and labelled as such. |
| **Architecture** | Systems, top-level folders and the project | Containment plus imports, calls, uses and requests between groups. |
| **Files** | Folder tree, files and imports | `CONTAINS` and file-level `IMPORTS`; drill into a folder or system. |
| **Call graph** | Functions, methods, classes, components and tests | Statically resolved calls, inheritance, implementation, tests and handlers. |
| **Data flow** | Symbols, data stores and APIs | Statically known arguments, returns, database reads/writes and API requests. |
| **Dependencies** | Files, internal modules and external libraries | `IMPORTS` edges, each anchored to an import statement. Static import cycles are reported as a note. |
| **Execution path** | A route-to-data walk | Static call path from detected routes or likely entry points. **Not a runtime trace.** |
| **Impact** | Reverse references to the focused element | Who may be affected by a change. Static reachability, **not a guarantee**. |

The Overview and Architecture views include a note when system grouping is
inferred. Execution and Impact carry explicit "static, not runtime" notes.

## Reading the graph

**Depth** is the number of containment or call/data hops shown around the
focused node. It is disabled and explained in the sidebar when no node is
focused or when the current view has no focus-based expansion. Changing depth
reloads only the projection; expansion state is cleared so the count is exact.

Edges are differentiated by more than hue:

| Relationship | Visual encoding |
| --- | --- |
| `CONTAINS` | Thin grey, long dash, small arrow |
| `IMPORTS` | Blue, long dash, medium arrow |
| `CALLS` | Cyan, solid and animated, heavy stroke |
| `REQUESTS` / `TRIGGERS` | Orange, solid and animated |
| `READS_FROM` / `WRITES_TO` | Green/amber, solid |
| `TESTS` / `IMPLEMENTS` | Teal/grey, dot-dash |

Node type tiles are also shape-coded: functions, methods, components, routes,
tests and external services use circular tiles; files, folders, classes, systems
and APIs use rounded-square tiles. File and symbol cards show the language or
tool's original full-colour logo (TypeScript, JavaScript, Python, Rust, Go,
Java, C/C++/C#, Kotlin, Swift, Ruby, PHP, HTML/CSS, JSON, YAML, SQL variants,
shell/PowerShell, Docker, Git, React/Vue/Svelte, Jupyter, GraphQL, Markdown and
so on; Devicon `*-original` SVGs, monochrome Simple Icons in original brand
colour as fallback), while structural nodes keep their meaning-coded icon.
Cards carry a typed
label chip. Parallel relations between the same two cards use different side
pairs so their labels stay separate instead of stacking into noise. Nested UI
surfaces use concentric corners: an inner card, field or button
always has a smaller radius than the panel that contains it.

## What "verified" means

Every node and edge stores an `origin` and a `confidence`:

- `static` — parsed directly from source (declarations, imports, resolved calls,
  literal arguments and returns).
- `heuristic:*` — derived grouping or aggregation. Labelled as inferred in the
  UI.
- `unresolved` — a dynamic call site that could not be tied to a target. It is
  recorded on the source node's `properties.unresolved_calls` and omitted from
  the graph.

Evidence snippets are stored with file, line range and a content hash. When a
claim depends on a call argument or return value, the analyzer only records it
when the expression is statically knowable; it does not infer runtime values.

See [docs/evidence-and-trust.md](docs/evidence-and-trust.md) for the full rules.

## AI is opt-in

- Disabled by default (`enabled: false`).
- **Ollama** on a loopback address works without consent because nothing leaves
  the machine.
- **OpenAI-compatible** or any non-loopback URL requires explicit external
  consent. The OpenAI provider additionally requires an API key.
- Before sending anything, the UI can show a context preview. Transcripts are
  redacted with the same secret patterns used for evidence and capped by
  `max_context_chars`.
- Explanations are structured, grounded in the selected subject, cached by source
  hash, and never silently written back into the graph as verified facts.

The AI never edits the graph, never executes code, and never receives a whole
repository.

## Privacy and security

- **Loopback only** by default (`127.0.0.1:8756`). CORS is restricted to local
  origins.
- **No uploads.** The analyzer reads files in place. Code is not copied into a
  remote service.
- **Path sandboxing.** Every file request resolves inside the selected project
  root; absolute paths outside it are rejected. Filesystem roots and system
  directories cannot be added as projects.
- **No execution.** Python is parsed with `ast`; JS/TS is parsed with tree-sitter
  and the TypeScript compiler API in memory. Neither imports nor runs project
  code.
- **Secret exclusion.** `.env`, keys, credentials, keystores and similar files are
  skipped. Credential-like strings in evidence or AI context are redacted before
  display or transmission.
- **Ignored noise.** `.git`, `node_modules`, build output and `.gitignore` matches
  are excluded from analysis.
- **Local SQLite.** The graph lives in `backend/data/code_atlas.sqlite3`; delete
  the project or the database to remove it.

See [docs/architecture.md](docs/architecture.md#security-model) for the threat
model and limits.

## Configuration

Environment variables (all optional):

| Variable | Default | Purpose |
| --- | --- | --- |
| `CODE_ATLAS_HOST` | `127.0.0.1` | Bind address |
| `CODE_ATLAS_PORT` | `8756` | API port |
| `CODE_ATLAS_DATA_DIR` | `backend/data` | Data directory |
| `CODE_ATLAS_DB` | `backend/data/code_atlas.sqlite3` | SQLite file |
| `CODE_ATLAS_MAX_FILE_BYTES` | `1000000` | Skip larger files |
| `CODE_ATLAS_MAX_FILES` | `20000` | Scan file cap |
| `CODE_ATLAS_MAX_SCAN_SECONDS` | `240` | Scan time budget |
| `CODE_ATLAS_MAX_TOTAL_BYTES` | `250000000` | Total source budget |

AI settings live in the database and are managed through the app; the API key is
never returned, only whether one is set.

## Project layout

```
backend/
  app/
    analysis/     scanner, Python/JS parsers, graph builder, views, watcher
    api/          FastAPI routers (projects, graph, inspector, search, AI, ...)
    ai/           providers, redaction/context builder, cache, settings
    services/     projects, inspector, search, suggestions, workflows
    jobs.py       background analysis manager + SSE events
    security.py   path sandboxing, secret detection/redaction
    models.py     SQLAlchemy schema (nodes, edges, evidence, cache, ...)
  tools/ts-semantic/  read-only TypeScript Compiler API helper
  tests/          Pytest suite
frontend/
  src/
    components/   graph canvas, inspector, sidebar, picker, search, ...
    lib/          typed API client, types, visuals, formatting
    store/        Zustand store (graph, jobs, selection, theme)
examples/
  taskflow/       real FastAPI + React example analyzed by the app
docs/
  architecture.md
  evidence-and-trust.md
```

## Tests

Backend:

```powershell
cd backend
python -m pytest -q
```

Frontend:

```powershell
cd frontend
npm run test
npm run build
```

The suite covers scanning and ignore rules, Python/JS parsing, graph resolution,
views, workflows, API behavior, path/secret security, AI consent and caching, the
store's event handling, optional hierarchy expansion, focused-child retention
and depth expansion, and key UI states including the desktop title bar. On this
checkout: **47 backend tests** and **39 frontend tests**.

## Known limits

- Static analysis only. Dynamic dispatch, monkey patching, reflection, computed
  imports and runtime-generated code are reported as unresolved rather than
  guessed.
- Framework detection is heuristic. A system card is a helpful grouping, not an
  authoritative deployment boundary.
- The Execution view is a static path, not a profile or trace.
- JavaScript/TypeScript call resolution is best with the TypeScript helper
  installed; without it, tree-sitter symbol tables still provide structure but
  fewer call edges.
- Watch mode uses filesystem notifications; some editors write in bursts, so
  analyses may coalesce.
- AI output is an explanation, not evidence. Verify against the inspector.

## License

No license file is included yet. Treat this as a local project until one is
chosen.
