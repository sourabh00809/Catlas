# Architecture

Code Atlas is a local web application with two processes in development:

```
┌──────────────────────────────┐        /api (proxy)        ┌──────────────────────────────┐
│  React + Vite frontend       │ ─────────────────────────▶ │  FastAPI backend             │
│  React Flow + Zustand        │ ◀───── SSE events ──────── │  analyzers + SQLite          │
│  127.0.0.1:5173 (dev)        │                            │  127.0.0.1:8756              │
└──────────────────────────────┘                            └──────────────┬───────────────┘
                                                                          │ reads (never writes)
                                                                          ▼
                                                              ┌──────────────────────────┐
                                                              │  Selected local project  │
                                                              │  (read-only analysis)    │
                                                              └──────────────────────────┘
```

In production the frontend is built to `frontend/dist` and served by FastAPI, so
there is a single local process at `127.0.0.1:8756`.

## Core invariants

1. **The database graph is canonical.** React Flow nodes, positions, zoom and
   selection are view state. They are never persisted as the source of truth.
2. **A relationship without evidence is not a verified edge.** Edges carry an
   origin, confidence and evidence ids. Unknown calls are recorded as unresolved.
3. **Analyzed code is never executed.** Python is read with `ast`; JS/TS is read
   with tree-sitter and the TypeScript compiler API in memory.
4. **Nothing leaves the machine by default.** AI is disabled and loopback-only
   unless the user explicitly configures and consents to an external provider.
5. **Every path operation is sandboxed.** File reads resolve inside the selected
   project root and secret files are excluded.

## Backend components

| Module | Responsibility |
| --- | --- |
| `app/config.py` | Paths, port, analysis limits, allowed origins, version constants |
| `app/security.py` | Root validation, path sandboxing, secret path detection, content redaction |
| `app/db.py` / `models.py` | SQLAlchemy engine, sessions, schema |
| `app/analysis/scanner.py` | Metadata walk, language detection, `.gitignore` handling, skip rules |
| `app/analysis/python_analyzer.py` | Python AST → raw facts |
| `app/analysis/js_analyzer.py` | tree-sitter JS/TS/TSX → raw facts + symbol tables |
| `app/analysis/pipeline.py` | Incremental orchestration, cache, TypeScript helper, persistence |
| `app/analysis/graph_builder.py` | Resolution into nodes, edges and evidence |
| `app/analysis/views.py` | Read-only projections for the eight graph views, child counts and one-level expansion |
| `app/analysis/watcher.py` | Per-project watchdog observers |
| `app/jobs.py` | Background analysis manager and job lifecycle |
| `app/events.py` | In-process SSE broker |
| `app/services/` | Projects, inspector, search, suggestions, workflows |
| `app/ai/` | Consent, context building/redaction, providers, explanation cache |
| `backend/tools/ts-semantic/analyze.mjs` | Read-only TypeScript Compiler API helper |

## Data model

SQLite lives at `backend/data/code_atlas.sqlite3` by default.

| Table | Contents |
| --- | --- |
| `projects` | Root path, status, stats, capabilities, analysis version, watcher flag |
| `file_records` | Every scanned file: language, size, mtime, content hash, parse status |
| `analysis_cache` | Per-file raw parse facts keyed by content hash (incremental reuse) |
| `semantic_cache` | Recent TypeScript helper output keyed by every resolution input; capped at 3 rows |
| `nodes` | Typed graph nodes with file/line ranges, properties, origin, confidence |
| `edges` | Typed directed relationships with origin, confidence, evidence ids |
| `evidence` | Snippets anchored to a node or edge, with file/line range and hash |
| `analysis_jobs` | Job status, stage, progress, error, stats |
| `explanations` | Cached AI output keyed by subject, provider, model, prompt version and source hash |
| `app_settings` | Single-row application settings; AI configuration lives here |

Node types include `Project`, `Directory`, `Module` (inferred system), `File`,
`Class`, `Interface`, `Function`, `Method`, `Component`, `Route`, `API`,
`Database`, `Library`, `Test` and `Variable`.

The canonical graph is normalized. Node ids are deterministic hashes of their
identity (type, file, qualified name), so re-analysis replaces a file's facts
without duplicating the rest of the graph.

## Analysis pipeline

`run_analysis` is incremental by default:

1. **Scan** (`scanning`, ~2–8%) — walk metadata, apply ignore rules, detect
   changed files via mtime/size and content hash. Unchanged files do not have
   their source read.
2. **Parse** (`parsing`, ~16–50%) — parse only changed source files in a bounded
   thread pool. Results are cached with `analysis_version` and content hash.
3. **Semantic pass** (`semantic`, ~55%) — for JS/TS changes, run the TypeScript
   helper to resolve modules, imports, calls and JSX. If unavailable, log the
   reason and continue with tree-sitter facts. Results are reused from memory or
   the capped `semantic_cache` table when every JS/TS content hash, the nearest
   `tsconfig.json`, the package manifests and the helper itself are unchanged.
4. **Build** (`graph`, ~68%) — resolve symbols, imports, calls, inheritance,
   component usage, data flow, API requests and database access into nodes,
   edges and evidence.
5. **Persist** (`persisting`, ~84%) — validate references, replace the project's
   graph transactionally, update stats and capabilities.
6. **Complete** (`done`, 100%) — publish `analysis_complete`, then
   `graph_updated`.

A full analysis (`full=true`) ignores the per-file cache and reparses everything.
The API also queues a pending full pass if one is requested while a job is
running.

### Incremental reuse

The scanner distinguishes "unchanged" from "changed" by metadata and then by
content hash. A cached `RawFile` is reused only when all of these hold:

- the cache row exists for the path,
- its `analysis_version` equals the current `ANALYSIS_VERSION`,
- the content hash matches,
- the file was not forced into the parse set.

When any file changes, the graph projection is rebuilt from the union of cached
and freshly parsed facts. This keeps the canonical graph consistent without a
full reparse.

### Parsers

**Python** — the standard `ast` module extracts modules, imports, classes,
functions/methods, decorators, inheritance, calls, arguments, returns, route
decorators, SQL/ORM access and unresolved call sites. Type annotations are
resolved only when statically knowable.

**JavaScript/TypeScript** — tree-sitter grammars provide structural facts:
imports/exports, functions, classes, interfaces, components, JSX usage, calls,
`extends`/`implements`, tests and unresolved dynamic calls. The TypeScript
Compiler API helper adds semantic module resolution and typed call targets
without executing the project.

**Unresolved calls** — a call whose target cannot be determined (dynamic
dispatch, computed member, reflection, callback parameter) is not emitted as a
`CALLS` edge. It is stored in the caller's `properties.unresolved_calls` with the
call site and reason. The UI surfaces the count and the inspector lists them.
Builtins, external-import bindings and universal container/string/path methods
are filtered out first, so the count describes genuine internal ambiguity rather
than standard-library calls.

## Edges

| Type | Meaning | Typical evidence |
| --- | --- | --- |
| `CONTAINS` | Structural membership (project → folder → file → symbol) | Declaration or path |
| `IMPORTS` | Module/file/package import | The import statement line |
| `CALLS` | Statically resolved invocation | The call expression line |
| `EXTENDS` / `IMPLEMENTS` | Class/interface inheritance | Class header |
| `USES` | Component or symbol reference | JSX or identifier use |
| `PASSES_DATA_TO` | A statically known argument passed to a target | Argument expression |
| `RETURNS_TO` | A statically known return value consumed by a caller | Return expression |
| `READS_FROM` / `WRITES_TO` | Database or data-store access | Query/ORM call line |
| `REQUESTS` | Outbound HTTP/API request | Request call and URL |
| `HANDLES` | Route/framework handler binding | Decorator or route registration |
| `TESTS` | Test targets production code | Test call/import |
| `TRIGGERS` | A handler/key triggers another element | Configuration or dispatch |

Interpretations that are not direct syntax (system grouping, aggregate
architecture edges) use `origin="heuristic:system-grouping"` or
`origin="heuristic:aggregation"` and lower confidence. They are never presented
as verified calls.

## Views are projections

`GraphViews` loads the canonical nodes/edges, then returns a bounded subgraph per
view. It never writes. The loaded snapshot is cached per project and analysis
run, so switching views does not re-read thousands of rows; the cache key
changes when an analysis completes.

- **overview** — project + inferred `Module` systems, plus aggregate edges
  between systems.
- **architecture** — systems, top-level folders and the project.
- **files** — folder/file tree; drills into a system, folder or file's imports.
- **callgraph** — symbols and call/inheritance/test edges; a file or system
  focuses on the symbols it defines, and a folder seeds from every analyzed file
  beneath it. Depth walks the call neighbourhood from those symbols.
- **dataflow** — data edges; focused mode walks a bounded neighbourhood.
- **dependencies** — `IMPORTS` graph, focused reverse/forward traversal.
  Unfocused, it also reports static import cycles (found with NetworkX) as a
  note. A cycle is a fact about import statements, not a runtime failure.
- **execution** — forward static walk from routes (or likely entry points), with
  an explicit `static_path` note and depth.
- **impact** — reverse static references to a focused element, with an explicit
  "not a runtime guarantee" note.

Each response includes `meta` (`total_nodes`, `total_edges`, `shown_nodes`,
`shown_edges`, `truncated`, optional focus/view metadata) and `notes`. The graph
endpoint defaults to 600 nodes / 1400 edges, clamped to 20–2500 and 20–5000;
`GraphViews` itself defaults to 220 nodes / 500 edges. Breadcrumbs come from
`CONTAINS` ancestry.

Every node also carries `child_count`, the number of direct `CONTAINS` children
that are not necessarily in the current projection. The UI uses it to show an
expand control only when contents are hidden. The children endpoint
(`GET /api/projects/{id}/graph/children?parent_id=…&limit=…`) returns one level
of children plus the parent→child `CONTAINS` edges and relationships among the
revealed children. Expansion is deliberately one level at a time and works for
folders, files, classes/interfaces and functions/methods, so nested functions,
methods and fields are discoverable without dumping the whole tree.

Expansion is also position-stable: the base projection is laid out once, and
newly revealed children are packed into a balanced **matrix** on the shortest
clear side of their parent without moving any card already on screen. The same
matrix treatment applies **everywhere**, not only to expansions: every rendered
containment cluster with three or more direct children is repacked by
`packContainedMatrix` in the base projection too. Children that own rendered
descendants move as whole subtree **blocks**, deepest clusters settle first, and
outer cells size themselves to the already-packed blocks, so nested folders are
never torn apart. A strict guardrail (`enforceBalancedMatrix`) then runs after
each expansion: if the complete rendered child set — new plus pre-existing
siblings — is still one straight row or column, the cluster is repacked into the
balanced matrix around its parent, moving each child's subtree with it. The grid
never collapses into a single horizontal or vertical run: `matrixDimensions`
chooses the shape with the smallest `|rows − columns|`, then the fewest wasted
cells, then prefers landscape (`columns ≥ rows`) for `LR` / portrait
(`rows ≥ columns`) for `TB` — a perfect square for `n = k²`, at most one
row/column apart otherwise (a single new card stays in one cell, and two cards
cannot form a two-dimensional grid); cells are sized to the widest/tallest block
plus a gap. Every
existing card reserves clearance around it, and the whole grid slides the
minimum distance needed to clear nearby cards; candidate sides (below/above,
right/left, in view direction first) are ranked by displacement with a penalty
for non-growth sides, so frames stay near the parent. The **camera never
moves on expand or collapse**: the viewport and zoom are left exactly where
they were, so the parent stays in view; expanding a card is purely additive in
place. The automatic re-fit for **Ignore unlinked nodes** keys off the base
projection's node ids, not expansion-added ids.
With no explicit selection or focus,
the canvas centres and highlights a deterministic main/head node instead of a
stale or arbitrary one: project root, explicitly named main/head, containment
root, call-graph head, then highest importance, with stable name/id tie-breaks.
Stale selections are cleared when a new projection loads. Focusing a child never drops it,
even in aggregate views; the view adds the focused node, its ancestors and its
descendants up to the selected depth as containment context. Focus is always
retained by the node budget, so it cannot silently fall back to only the
parent-level graph. The depth control therefore means containment hops in
overview/architecture and relationship hops in call graph, data flow,
dependencies, execution and impact. It is disabled with explanatory text when no
node is focused or the view has no focus-based expansion.

## Visual encoding

Edge semantics never rely on colour alone. Each relationship family has its own
stroke colour, width, dash pattern, arrow size and occasional animation
(`CONTAINS` long grey dashes, `IMPORTS` long blue dashes, solid cyan `CALLS`,
solid orange `REQUESTS`, etc.). Node types combine a colour with a shape-coded
icon tile (circular for callable/behavioural symbols, rounded-square for
structural containers). Only one relationship label is drawn per unordered
endpoint pair, chosen by relation priority, so many edges between two cards do
not stack labels.

Nested surfaces follow concentric radii: the outer panel uses
`var(--radius)` (12 px), cards step down to 8 px and controls/fields to 6 px,
using `max(0px, …)` so deep nesting never produces a negative radius. Pills use
a full `9999px` radius. This applies to the sidebar, inspector, project picker,
search palette, workflow panel, toasts and graph cards.

## Jobs and live updates

`AnalysisManager` serializes jobs per project in a background thread. Each job
publishes events through the in-process broker; `GET
/api/projects/{id}/events` streams them as Server-Sent Events.

Event types:

- `job_progress` — `{ job_id, stage, progress, message }`
- `analysis_complete` — stats are final; the project row is refreshed
- `graph_updated` — the canonical graph changed; reload graph and guidance
- `analysis_failed` — `{ job_id, error }`, with the job marked failed

The frontend treats SSE as the primary signal and polls `GET
/api/projects/{id}/job` every 1.4 s while an analysis is active. A module-level
`notifiedJobId` guard prevents duplicate completion toasts when both paths fire.

## Watcher

`watcher_manager` runs one watchdog observer per project when enabled. File
changes are debounced/coalesced and request an incremental analysis with the
changed paths forced into the parse set. Watch mode is stored on the project and
resumed on backend startup. It requires filesystem events; network shares may be
unreliable.

## AI subsystem

1. **Settings** — provider (`ollama` or `openai`-compatible), model, base URL,
   optional API key, `max_context_chars`, `external_consent`.
2. **Consent** — a provider is external when its URL host is not loopback
   (`localhost`, `127.0.0.1`, `::1`, `0.0.0.0`). External providers require
   `external_consent`; OpenAI also requires an API key.
3. **Context** — built from the selected node/edge/project/workflow: facts,
   evidence snippets, neighbours and notes. Secret literals are redacted and the
   payload is capped.
4. **Provider call** — `httpx` with `trust_env=False` and redirects disabled, so
   a local endpoint is not silently routed through a proxy. Requests ask for
   JSON and parse it tolerantly.
5. **Cache** — explanations are cached in SQLite by project, subject, provider,
   model, prompt version and source hash. Regenerating is explicit and invalidates
   on source change.
6. **Failure modes** — disabled AI → 409, missing consent → 403, provider/network
   error → 502, bad input → 400.

AI output is explanatory text, not evidence. It is displayed separately and
never mutates the graph.

## Security model

**Assets:** source code, secrets in the project, the configured API key, the
local graph database.

**Trust boundaries:** browser ↔ local API, local API ↔ analyzed folder, local
API ↔ AI provider.

**Controls:**

- Bind to `127.0.0.1` by default; CORS is an explicit local-origin allowlist.
- `validate_project_root` rejects filesystem roots and system directories.
- `safe_resolve` resolves every requested path and requires it to remain inside
  the project root; null bytes are rejected.
- `/file` only serves paths that were part of the analyzed project.
- Secret filenames/suffixes are excluded from scanning and source preview.
- Evidence snippets and AI context pass through `redact_secrets`.
- Analysis limits cap file size, file count, scan time and total bytes.
- No `subprocess`, `eval` or import of analyzed code exists in the analysis
  path. The TypeScript helper type-checks in memory only.
- AI requests use `trust_env=False`, no redirects, bounded context, and an
  explicit consent gate for non-loopback endpoints.

**Explicit non-goals / limits:**

- The local API has no authentication. Any process that can reach the loopback
  port can call it. This is acceptable for a single-user desktop tool but not
  for a shared host.
- CORS is not an authentication boundary; it only limits browser origins.
- A malicious repository can still consume CPU/memory within the configured
  limits, or contain confusing names/snippets.
- A user can point an external provider at an internal host after granting
  consent. The consent gate makes that an explicit action, not a silent default.
- The API key is stored in the local SQLite database. It is never returned by the
  API, but it is not encrypted at rest.

## Frontend

- **Vite + React 18 + TypeScript.** The dev server proxies `/api` to
  `127.0.0.1:8756`.
- **Zustand** stores projects, the current graph response, view/depth/focus,
  one-level expansion payloads, selection and details, jobs, guidance, search, AI
  settings, inspector pins, the pre-focus snapshot, theme and toasts. Expansions
  are merged over the base projection in the canvas and cleared whenever the
  view, focus, depth, project or graph reloads. Temporary groups live only in the
  canvas and are dropped on the same reloads. Only `theme`, `selectedProjectId`
  and `view` are persisted. `focusOn` captures a `FocusSnapshot` of the current
  projection (graph, view, depth, expansions, selection and inspector trail);
  `clearFocus` restores it directly instead of re-projecting, so a focused detour
  is lossless. Focusing never auto-expands a node's hidden children. If the item
  is already rendered in the base projection or an expansion, `focusOn` keeps the
  currently visible graph and expansions intact and only changes focus/selection;
  a hidden target reloads with `includeChildren: false`, and
  `pruneFocusExpansion` removes any `CONTAINS` descendants a view would
  otherwise include. Double-click on a canvas card and **Focus in graph** use this
  path; per-card expansion remains an explicit separate action. `pinnedInspector`
  is independent of graph focus: pinning keeps a node/edge, and `selectPinned`
  reopens it while preserving the back trail.
- **React Flow** renders the projection. Backend nodes have no positions; Dagre
  lays them out per view (compact spacing; `source_id`/`target_id` map to React
  Flow's `source`/`target`). Edges use **curved Bezier** routing (`type:
  "default"`, arrowheads preserved) on every view, in normal, full-window and
  expansion modes. Relations between the same endpoint pair take successive
  shortest side pairs, so each relation keeps its own label at a different point
  rather than merging into one. Every rendered node/boundary
  has invisible source and target handles on **all four sides** (top, right,
  bottom, left). `minimumDistanceHandles` evaluates all 16 source-side/target-side
  combinations for the current rectangles and picks the pair with the shortest
  Euclidean distance between side-center anchors; `sourceHandle`/`targetHandle`
  are recomputed as nodes move or resize and take a `rank` for parallel edges.
  Node hover on a card is
  suppressed while its expansion control is hovered, and the expansion pill has a
  larger hit area and its own hover style. **Directional link affordance:** when a
  card is hovered or explicitly selected, `computeLinkRoles` maps every directly
  connected card to incoming / outgoing / mutual from the focused card's
  perspective (structural `CONTAINS` and hidden relation types are excluded).
  Each neighbour's boundary becomes a relation-coloured marching-dash `<rect>`
  overlay (`link-flow-line`; outgoing relations run `link-flow-reverse`), backed
  by a relation-tinted border/glow and a tiny `i` / `o` / `i/o` badge whose
  tooltip names the relation and the focused card. This disambiguates the merged
  arrows of a dense call group without changing the graph. It fires only on
  hover/selection (not the default main node) and honours
  `prefers-reduced-motion`. File and symbol cards substitute the
  language/tool's original full-colour logo for the generic type icon:
  **Devicon** `*-original` SVGs (e.g. TypeScript, JavaScript, Python, Rust, Go,
  Java, C/C++/C#, Kotlin, Swift, Ruby, PHP, HTML/CSS, JSON, YAML, SQL variants,
  Shell/PowerShell, Docker, Git, React/Vue/Svelte, Jupyter, GraphQL …) render
  as images; monochrome **Simple Icons** glyphs in the original brand colour
  remain the fallback for anything Devicon lacks (e.g. Less); structural nodes
  keep their semantic Lucide icon. `CONTAINS` arrows are not reduced to
  12% opacity merely because another node is active; unrelated containment uses
  45% opacity. Only an explicit type filter can hide `CONTAINS`. Backend
  `GraphViews._result` adds `CONTAINS` to rendered output independently of a
  view's traversal/filter types, rendering an edge only when both real endpoints
  are present; no containment is synthesized. **Expanded children are wrapped in a
  physical, draggable group boundary** (`groupBoundary` node); dragging the
  boundary moves every child together, and per-child `CONTAINS` arrows are
  re-routed. Real `CONTAINS` edges into rendered children become **one arrow per
  source→box pair**, rather than one arrow per child; in the common case where a
  single parent contains several rendered files/folders, its many arrows become
  one. The rendered output keeps a real original edge id and records
  `aggregateCount`. In addition, every structural parent (`Project`, `Directory`,
  `Module`) with at least two rendered direct children gets an **automatic
  containment box**, so containment is visible in every view without an explicit
  expansion. Outermost parents win: children already owned by an expansion,
  manual or automatic box are not duplicated, and nested structural parents stay
  inside the outer box. `CONTAINS` **between children in the same group**, `CONTAINS`
  leaving the group, `CONTAINS` into the group from other sources, every
  non-Contains relation, and every cross-boundary relation remain rendered;
  grouping never swallows a cross link. The boundary reserves 34 px of extra top
  padding so its label (`Parent name · contents · N`) sits above the first row of
  cards instead of on top of them; manual groups use the same geometry with a
  `selection · N` label and the same source/target handles, resizing, dragging,
  shortest-side routing, group movement, aggregate relations and cross-link
  rendering. Every rendered `CONTAINS` cluster with three or more direct
  children is repacked by `packContainedMatrix` from a single Dagre rank into
  the same balanced matrix beside the parent. Nested clusters are packed
  deepest-first and moved as whole subtree blocks; a grid that would cover an
  unrelated card slides to the nearest clear side instead of leaving the cluster
  in a single direction. Generated boxes store
  their user geometry as `offsetX`/`offsetY` **relative to their children's
  derived bounds**, not as an absolute canvas position. When a later recompute
  moves those children — toggling **Ignore unlinked nodes**, focusing a child
  after expansion, or adopting new cards — the box re-anchors and keeps the same
  offset, so it stays attached instead of being left behind. Dragging moves the
  box and its children by the same delta, so the offset is invariant. Every
  position read (`layoutNodes`, `positionsRef`, group `livePosition`, resize
  clamps) shares one live source of truth: `positionsRef`. A boundary drag
  snapshots each child's origin at drag start and re-applies
  `start + total delta` on every move (and once on drag stop) rather than
  accumulating per-event deltas, so repeated drags can never drift; box and
  children always share one displacement. Boundary nodes carry explicit
  `width`/`height`, and resizing clamps generated boxes against the *live*
  contained-card bounds — shrinking stops exactly at the cards and can never
  push the border out; it cannot inflate a box while the user shrinks it.
  Boundaries are an **underlay**: the node carries `zIndex: -1` both as React
  Flow metadata and inline style, reinforced by a CSS rule, so cards and edges
  always paint above the box fill and border even after re-creation, selection
  elevation or dragging.
- **Ignore unlinked nodes.** An `ignoreUnlinked` canvas toggle runs
  `keepConnectedProjection` before Dagre layout. Nodes with no incident edge are
  removed from this rendered projection only; every remaining separate connected
  component is re-laid-out compactly. `fitView` frames currently rendered
  connected nodes with `minZoom: 1` / `maxZoom: 1`, so cards keep normal `1×`
  scale and all content need not fit; it re-runs when the base projection's id
  set changes (keyed on `baseRenderedKey`, independent of expansion-added
  nodes), not when an expansion adds/removes rendered children, and not while
  dragging. Focused and unfocused views are supported.
  Disabling restores the original full rendering; expansions, source data and
  previously rendered positions are not deleted. The checkbox is labelled
  **Ignore unlinked nodes**, and a **Connected only · not full graph** badge plus
  `X of Y nodes` counts make it clear this is a filtered view. Badges are
  `white-space: nowrap`, and the summary panel is wide enough that the scope
  badge stays on one line instead of wrapping. Shortcuts ignore
  keystrokes while this checkbox has focus.
- **Grouping, selection and temporary groups.** A Pan/Box cursor toolbar selects
  the canvas interaction, with keyboard equivalents `V` (pan), `B` (box), `G`
  (group), `Shift+G` (ungroup), `Z` (frame) and `F` (full-window graph);
  shortcuts are ignored while an
  input, textarea, select, contenteditable or dialog has focus. The wrapper gets
  `atlas-pan` or `atlas-box-select`, so the pane and cards show a grab vs.
  crosshair cursor. Pan drags empty space; Box draws a rectangle
  (`selectionOnDrag`, partial mode) while middle/right-drag still pans. In Box
  mode `nodesDraggable` is off, so pressing or dragging on a card selects it
  without moving it. Selected cards can be wrapped into a **temporary manual
  group** (a `groupBoundary` with `kind: "manual"`), and the selected box can be
  ungrouped or framed. A boundary is resizable via `NodeResizer`: growing an
  expansion or automatic box adopts the newly enclosed cards (the parent's own
  children always stay inside; cards already owned by another box are not
  stolen; automatic-only extras exclude cards claimed by any other group so two
  generated boxes cannot merge; only the user can overlap generated boxes
  manually). **Generated (expansion/automatic) boxes clamp shrinking**
  (`clampGeneratedGroupRect`): the requested rectangle is widened back to the
  union of itself and every contained card's bounds plus `GROUP_PADDING` /
  `GROUP_TOP_PADDING`, so shrinking or growing can never leave the border
  detached from its items; shrinking stops exactly at the cards. The user may
  still grow beyond the items. On dragging, the boundary moves every contained
  card by the same delta. Shrinking a **manual** box drops cards that fall
  outside, and removes the box when empty. Resize handles are enlarged and
  edge/corner lines carry a wider transparent hit area so boxes can be grown
  from any corner. When every parent↔child relation inside a group
  shares the same type and direction, the canvas draws **one aggregate arrow** to
  the boundary; mixed relations stay per item. Edges that cross a boundary
  (including links between nested groups) are given a higher z-index and are
  never hidden by the box. Boundaries expose invisible handles so the `contains`
  and aggregate arrows have an anchor. Bottom overlays are driven by a
  `ResizeObserver` on the canvas: under 760 px the toolbar becomes icon-only and
  the minimap hides; under 1180 px the hint row hides and the provenance notes
  collapse into an info button whose panel opens upward, keeping them clear of
  the zoom controls and cursor toolbar.
- **Inspector** fetches `NodeDetail`/`EdgeDetail`, shows facts, relations,
  evidence, source previews and AI controls. Evidence snippets and the **Source
  snippet** are rendered by `HighlightedCode`, and the full **Open source** modal
  highlights each line (line-number gutter kept), using `highlight.js` with
  languages registered explicitly in `lib/highlight.ts`; the language is inferred
  from the file path/extension with an explicit-language override, and unknown
  files fall back to escaped plain text. `verified`/`inferred` badges,
  `verified · 100%` confidence labels and confidence meter bars were removed; the
  underlying `origin`/`confidence` data remains in the graph/evidence. Container
  nodes do not offer source previews. A **pin** action (separate from graph focus)
  keeps the current item in a pinned bar; inspecting something else and clicking
  the bar returns to the pinned item with a back trail. Drilling into a relation
  or edge endpoint appends the current item to a back trail, shown as **Back to
  …** (also `Alt+Left`); the trail carries each parent's scroll offset so
  returning restores its position. Direct graph or search selection resets the
  trail.
- **SSE + polling** keep progress and graph state current.
- **Theme** is applied before paint from `localStorage`
  (`code-atlas-theme`). The light class is `.theme-light`, not `.light`, because
  React Flow adds its own `light` class to the canvas and would otherwise shadow
  the app's CSS variables. Both themes share one neutral grey scale plus the
  Catlas teal brand accent (`#2AD1C5`, a deeper teal on light surfaces) used by
  `--accent`, `--ring`, badges, links, focus/selection and structural node tints;
  semantic colours are reserved for
  success, warning, destructive and graph categories. `--primary` is the ink
  colour used by solid buttons, not a second accent. Code token colours use the
  famous **GitHub (Primer) syntax theme** in both modes: GitHub Dark
  (`.hljs`/prettylights values such as keyword `#ff7b72`, entity `#d2a8ff`,
  constant `#79c0ff`, string `#a5d6ff`) is the default, and `.theme-light`
  switches to GitHub Light (keyword `#d73a49`, entity `#6f42c1`, constant
  `#005cc5`, string `#032f62`). Token roles live in `--syntax-*` variables so
  highlighting stays readable, recognizable and independent of the interface
  accent.

**Desktop shell.** On Windows/Linux the app draws a frameless title bar; all
**File / Edit / View / Window / Help** commands live in one hamburger menu
(`Menu`, not a row of section buttons); each section's items sit inside one
grouped boundary. `F` or `Ctrl/Cmd+Shift+F` (or **Full-Window
Graph**) toggles graph-only mode: sidebar and top bar hide so the canvas fills
the window, inspector becomes a floating drawer, and `Esc` restores panels.
**Multi-session tabs (one app window):** the `+` button (and
`Ctrl/Cmd+Shift+N`) opens another **in-app project session tab inside the same
Electron window** on a fresh session and launches the project picker. There is a
single OS window; the store keeps a `tabs` list where each tab holds a
`SessionSnapshot` (project, graph, view/depth/focus, expansions, selection,
inspector trail, job/analysis, guidance). Switching tabs snapshots the current
session and restores the target one; closing a tab restores a neighbor; at least
one tab remains. Session tabs show a deterministic **letter avatar** (first
letter, color picked from a palette per letter) instead of a dot.

**Title bar (custom caption).** The frameless bar is `h-[40px]`. The leading
slot that previously held the Catlas mark + name + version now renders an
**account slot** (`CircleUserRound`, `aria-label="Account"`, real
`img`/initials when a provider returns `signed-in`, honest `AccountDialog`
otherwise). `AccountState` / `account.current / signIn / signOut / onState` are
provider-optional; when absent, the dialog honestly says no provider; **no fake
identity, avatar, account backend or cloud sync**. On the right side, an
**update button** (`Download` icon, `aria-label="Check for updates"`;
`Restart to install update` when downloaded) sits inside `ml-auto` immediately
before the caption cluster. The label tracks `checking` / `available` /
`downloading` / `downloaded` / `idle` / `disabled` / `error`, with version,
progress, release notes, supported + error + `channel`. Per-version dismissal is
remembered in `code-atlas-dismissed-update-version`. `desktop/preload.cjs`
exposes `update.check / install / current / onState / setChannel`. Help adds
manual check + **stable / beta channel**. Main uses **`electron-updater` only
when `app.isPackaged` and `CATLAS_UPDATE_URL`** are set; it configures a
**generic release feed**, checks at startup, auto-downloads, emits progress,
and `install` calls `quitAndInstall`. `CATLAS_UPDATE_CHANNEL=beta` selects beta;
`CATLAS_UPDATE_CHECK_INTERVAL_HOURS` schedules checks (default **4**, min
**0.25**; `0` disables scheduling; manual checks remain); channel changes check
again. Otherwise it stays honest and disabled (`Check for updates (not
configured in this build)`); **no repository/release URL is invented**. Production
still requires publishing, code signing / notarization and testing the actual
feed + rollback / skipped-version policy. **Custom caption is default.** On
Windows, `CATLAS_NATIVE_TITLEBAR_OVERLAY=1` instead uses Electron
**`titleBarOverlay`** (`height=40`, `color`, `symbolColor`, native caption slots),
renders no in-app caption cluster, reserves **138 px** on the right for
minimize/maximize/close, hides custom Snap Layouts + titlebar context menu in
favour of native shell behavior, syncs `nativeTheme.themeSource` + overlay
colors to app theme, and relies on OS **Snap Layouts**; optional native mode is
implemented but not runtime-tested. IPC `applyTheme`. The caption cluster
(Windows/Linux custom chrome, `bridge.window`) renders three buttons in Windows
order — **Minimize**, **Maximize / Restore**, **Close** — each a `w-[46px]`
strip (`h-full`, `items-stretch`) flush to the top-right, standard **46 px
caption slots** matching other Windows apps; glyphs are a bespoke **10×10
`CaptionGlyph`** set (minimize line; maximize rect; restore double rect; close
X) at `strokeWidth=1`, hover `bg-muted/70`, `active` press state, close hover
`#e81123` + white / `#c50f1f`. Restore swaps the maximize glyph when
`maximized`. Buttons are `titlebar-no-drag`; the rest of the bar uses
`titlebar-drag` (`-webkit-app-region`); `titlebar-no-drag` also covers app
menu, session tabs, account and update; double-click toggles maximize except on
no-drag regions; restore/maximize state streams from the Electron main process
(`code-atlas:window-state`); IPC `window.minimize / toggleMaximize / close`.
Right-click titlebar calls `window.systemMenu`, implemented as a native Electron
system menu (Restore / Move / Size / Minimize / Maximize / Close on Windows);
caption `active`, `forced-colors`, `prefers-*`, close `Esc`, etc. are applied
where supported. On **Windows custom chrome**, hovering maximize opens a custom
**Snap Layouts** panel; `window.snap(layout)` supports left/right half, four
quadrants, maximize and restore; IPC `code-atlas:window-snap` computes work-area
bounds on the matching display. This custom panel is not used in optional native
mode. macOS keeps native traffic lights; it hides the in-app caption cluster but
keeps account + update in the right cluster. Session tabs support **inline
double-click rename** (`renameTab`, optional `title`, max 80 chars; Enter saves,
Escape cancels); clicking an already-selected project session opens the project
picker. Project identity in the desktop topbar is reduced to one switcher;
sidebar project details remain stats + path. Theme stays global; app theme is
synced to native theme. The window/taskbar icon
(`desktop/build/icon.png`, and the multi-size `.ico`/`.icns` builds) is the
Catlas mascot mark on a **transparent background** — no square backdrop — so it
reads like a mascot badge on the OS taskbar. The mascot is rendered without
artificial padding: its square-cropped viewBox lets it scale up to fill the
512×512 canvas (letterboxed only by the mark's own aspect ratio), and the
multi-size `.ico` frames are regenerated from that 512×512 master.

## Workspace layout + graph readability

**Resizable + collapsible panels.** `App.tsx` tracks `sidebarWidth`,
`inspectorWidth`, `sidebarCollapsed`, `inspectorCollapsed`. Defaults are sidebar
**278 px**, inspector **340 px**, inspector empty **320 px → collapsed 40 px
rail**, sidebar collapsed **40 px**. Sidebar width is clamped **200–440 px**;
inspector width **280–560 px**. `PaneSplitter` handles pointer drag + keyboard
(ArrowLeft / ArrowRight); vertical splitters are accessible `separator`s.
Collapse controls render in-panel; collapsed rails reopen. `Ctrl/Cmd+B` toggles
sidebar; `Ctrl/Cmd+Shift+B` toggles inspector. Preferences persist per project
in `localStorage` under `code-atlas-layout:${projectId ?? "global"}`. When no
node/edge is selected, inspector auto-collapses; manual expansion can show the
empty evidence state. Full-window mode hides panels; overlay inspector still
works. **Project identity:** desktop topbar project switcher + session tab +
sidebar project stats/path are consolidated; the titlebar brand mark/name/version
was removed.

**Graph controls.** `dimmedOpacity` (0.1–1, default **0.3**) controls unrelated
card opacity; `focusHopDepth` (1–4) expands connected highlighting by graph
hops; `linkDirectionFilter` = incoming / outgoing / mutual / all (relative to
the shown `LinkRoleInfo`, matching the `i` / `o` / `i/o` badge semantic);
`linkTypeFilter` restricts hover relation type; `maxAnimatedLinks` (0–100,
default **30**) caps marching-dash animation without removing rings/badges;
`edgeLabelMode` = semantic-zoom `auto` (labels hidden below **0.55 zoom**) /
`always` / `never`. Relation-type legend chips hide/show individual edge types
and show raw → rendered arrows or hidden counts; per-type chips also show
**aggregated** arrows + other undrawn + hidden counts where available; reset
filters; `aria-pressed`.
`showMinimap` persists in saved views and toggles Map; narrow/capped projections
still obey existing render caps. `viewQuery` searches rendered node name /
qualified name / type / id / file / description and jumps to a match without
moving layout.

**Saved views + export.** `SavedGraphView` snapshots view, depth, hidden relation
types, `dimmedOpacity`, `focusHopDepth`, `linkDirectionFilter`, `linkTypeFilter`,
`showMinimap`, `edgeLabelMode`; up to **12** per project in `localStorage`
`code-atlas-saved-views:${projectId ?? "global"}`; restore replays
`setView` + `setDepth`, not camera moves outside the explicit saved-view
restore; delete supported. `renderedEdgeCount`, `renderedRelationCount`,
`renderedEdgeTypeCounts`, `hiddenEdgeCount`, `aggregatedEdgeCount`,
`undrawnEdgeCount`, raw `edgeCount`, `renderedNodeCount`, `nodeCount` explain
**raw relations → drawn arrows**; aggregation (`aggregateCount`, re-routed
CONTAINS, group `contains` / shared relation boxes), type filtering, hidden
relation types, truncation, and unrendered dynamic/unresolved notes are shown in
summary / provenance; `CONTAINS` exclusions for hover affordance are separate.
**Export JSON** downloads `{ exportedAt, projectId, view, raw, rendered,
filters }` sanitizing function values. **Export Mermaid** (`.mmd`, `flowchart
LR`, safe `n…` ids + escaped labels/types), **Export DOT** (`.dot`, directed
`digraph`, quoted ids + labels), **Export CSV** (`.csv`, source id/name, target
id/name, type, rendered label, aggregate count, proper quoting), each exports
rendered nodes + edges. **Copy source snippet** in source view; **Open in
editor** uses optional `openInEditor`; main restricts protocol to
`vscode` / `vscode-insiders` / `cursor` / `zed` / `sublime` / `atom`, env
`CATLAS_EDITOR_PROTOCOL`, absolute source paths, numeric line; emits
`protocol://file/<encoded-path>:<line>`; no arbitrary external scheme. **Not
included:** SVG / PNG / PDF / full project dump. **Keyboard shortcuts sheet** (Help;
`F1`, `Shift+?`, `Ctrl/Cmd+/`) lists app / workspace / graph / inspector
shortcuts; `Ctrl+0`, `Ctrl++`, `Ctrl+-`, `F11`, `F5`, `Ctrl+R`, `F1`, session
shortcuts, `V/B/G/Shift+G/Z/F`, `Esc`, `Alt+←`, `i`, `Z` etc. Frameless Windows
accelerators are wired in renderer where not provided by native menus.

**Type scale + contrast + motion.** Compact `0.5625rem`, `0.5938rem`,
`0.625rem`, `0.6563rem`, `!0.6563rem`, `.kbd`, `.link-badge`, canvas edge text,
attribution have a **~12 px minimum; rendered ~13.5 px** (`.75rem`; app root
is 18 px); canvas edge `labelStyle` requests **12 px**, with the computed
minimum floor rendering ~13.5 px. Graph type chips retain relation colour but in
light theme use `color-mix(in srgb, ${visual.color} 45%, black)` for verified
contrast; card type + accent contrast remains a per-type verification item.
**WCAG 2.2 AA targets** (4.5:1 small text, 3:1 UI/focus, 24 px targets,
focus-visible, keyboard, reduced motion, `forced-colors`, `color-scheme`);
measured `PROJECT` / `SYSTEM` type-chip contrast improves from ~1.8 to ~7.1 in
light; rendered 9 px → ~13.5 px canvas labels; dark + light retest. Link marching animation
honours reduced motion + cap; caption `forced-colors`. 

**Camera safety.** On first non-empty projection per project/view, check
rendered card bounds against current viewport; only if nothing intersects, run
`fitView`. After validation, user pan/zoom and expand/collapse are never
reset; expand/collapse invariants remain no reorder + no camera move. Reset
view uses existing `fitView`; `Z` frames selection; `F` full-window. 

**Session recovery + session names.** `code-atlas-session-recovery` stores tab
ids, optional titles, active tab and a lightweight snapshot per tab:
`selectedProjectId`, `view`, `depth`, `focusId`, `selectedNodeId`,
`selectedEdgeId`, `expandedNodeIds`. On bootstrap, recovered tabs are filtered
against projects that still exist; active session + view state is restored;
graph projection is re-fetched; expansions are re-opened in saved order;
inspection detail is re-fetched; session snapshots are written on store changes.
**No graph payloads, analysis results, inspector detail payloads, secrets or
jobs are serialized.** `renameTab(id, title)` trims + caps titles at 80 chars;
empty title restores project/default label. **Inline double-click rename**;
Enter saves, Escape cancels; click active session to switch project. This covers
session restore + renderer crash recovery after reload or process kill when
browser `localStorage` survives on the same origin; **not** OS-level recovery
or full graph/camera/scroll/selection-history restoration. Desktop launch prefers
stable loopback port **`CODE_ATLAS_PORT` or 8756**; if occupied it falls back to
a random port, where renderer-origin `localStorage` cannot recover prior data;
panel layout + saved views are separate persisted keys. 

## Extension points

**Add a language:** implement a parser that produces `RawFile`/`RawSymbol`/
`RawImport`/`RawCall`/`RawRef` facts, register its extensions and language in the
scanner, and route it in `_parse_one`. Resolution in `GraphBuilder` is
language-aware; extend the symbol tables and unresolved-call rules there.

**Add an edge type:** emit it from the builder with evidence, add it to the
relevant view's edge set in `views.py`, and give it a visual style and label in
`frontend/src/lib/visuals.ts` / `format.ts`.

**Add a view:** implement a bounded projection in `GraphViews`, register it in
`VALID_VIEWS` and `build`, add it to `VIEW_OPTIONS`, and (optionally) add a
capability flag in the project payload.

**Bump analysis behavior:** increment `ANALYSIS_VERSION` when cached facts or
graph semantics change. Existing caches then reparse instead of mixing versions.

## Testing

- `backend/tests` covers scanning/ignore rules, Python and JS parsing, graph
  resolution, views, workflows, API contracts, path/secret security, AI consent
  and caching, and pipeline increments.
- `frontend/src/**/*.test.*` covers formatting, store event handling (including
  SSE events and watch mode), UI primitives, the inspector and the project
  picker.
- Vitest runs in a single fork because jsdom + React Flow is memory-heavy on
  constrained machines. RTL cleanup is registered explicitly in
  `src/test/setup.ts`.
