# Performance findings and migration options

Status: **research complete. Option C (optimise the current stack) is implemented
and measured. The phase A Tauri shell proof of concept is built and measured; on
this Windows machine it does not reduce memory or startup time, so the migration
is paused pending a product decision. The TypeScript semantic helper has since
been deleted entirely (§9): the static symbol table now does all JS/TS
resolution, with golden-graph parity on the fixture corpus. §10 records the
packaged-build validation, a canvas profile at ~1,000 rendered nodes, and a
startup-import measurement.**
Measured 2026-12-13 against the working tree at `D:\projects\code-atlas`
(0.1.0, Electron 35, FastAPI + SQLAlchemy + SQLite, React 18 + React Flow).

This document answers one question: *what actually makes Catlas feel slow, and
which language/platform change would measurably fix it?* It deliberately does
not assume that "Electron is slow because it is Electron" or that "Rust is
fast". Every claim below is either measured on this machine or sourced from an
external benchmark, and the source is named.

---

## 1. What was measured

Method: launched the packaged-style desktop app with
`electron . --remote-debugging-port=9222`, attached over the Chrome DevTools
Protocol, drove the UI, timed API calls, and separately timed the backend
pipeline against this repository with a temporary script (removed afterwards).
Python-side profiling used `cProfile` on the view builders and on the analysis
stages. Numbers are medians unless stated.

### 1.1 Memory and CPU at idle

| Process | RSS |
| --- | --- |
| Electron GPU process | ~358 MB |
| Electron renderer | ~148 MB |
| Electron main | ~96 MB |
| Electron utility | ~48 MB |
| Python backend | ~163 MB |
| **Total** | **~813 MB** |

Idle CPU was ~0.3% of one core. So the app is *not* CPU-bound at rest; the
weight is almost entirely the Chromium/Electron process baseline plus the
Python runtime.

### 1.2 Cold start

| Milestone | Time |
| --- | --- |
| Backend `/api/health` reachable | ~2.08 s |
| App URL loaded | ~2.22 s |
| First graph node painted | ~2.57 s |

`python -c "import app.main"` alone costs **~2.59 s** on this machine. That is
the single largest startup term: importing FastAPI, SQLAlchemy, NetworkX,
tree-sitter grammars and the service layer before the first request can be
answered. Electron's own startup is comparatively small.

### 1.3 Cold analysis (129 files)

| Stage | Time | Share |
| --- | --- | --- |
| Scan | ~0.80 s | 10% |
| Parse (tree-sitter / `ast`) | ~1.17 s | 14% |
| **TypeScript semantic helper** | **~4.58 s** | **57%** |
| Graph build | ~0.52 s | 6% |
| Persist | ~1.02 s | 13% |
| **Total** | **~8.11 s** | |

Warm (incremental) analysis of the same tree: **~1.59 s**. Peak backend RSS
during analysis: ~110 MB. The bottleneck is unambiguous: spawning Node and
loading the TypeScript compiler API in `backend/tools/ts-semantic/analyze.mjs`
dominates the cold path. Tree-sitter parsing — the part people usually blame —
is *not* the problem. (That helper no longer exists; see §9 for the removal
and its measurements.)

### 1.4 Graph view latency (the "laggy UI" symptom)

Before any change, the graph endpoint took **215–408 ms per view** on the
178-file / 1,789-node / 5,923-edge project used for the test. `cProfile` of
`GraphViews` attributed:

- ~0.29 s in `_canonical_parent` → `_project_id`, an **O(n²)** scan: for every
  node it re-queried the project id instead of reusing one value.
- ~0.20 s in SQLAlchemy **ORM hydration** — constructing 1,789 `Node` and 5,923
  `Edge` objects row by row.

Fix applied (behaviour-preserving, tests green): cache the project id once and
build the containment child/parent indexes a single time in
`backend/app/analysis/views.py`. Core view construction dropped from
**~0.15–0.30 s to ~0.145–0.184 s**; the endpoint is now bounded by ORM
hydration, which is the next Python-side cost. Full backend suite: **51 passed**.

### 1.5 Renderer

At 35–59 rendered nodes the canvas ran at **~80–90 fps** idle; zoom p99 frame
time was **~44–66 ms**. That is not "severely laggy" at this graph size. The
600-node cap was **not** exercised. So for small graphs the felt delay is
dominated by the API round-trip in 1.4, not by React Flow.

**Conclusion from measurement:** the pain has three separate causes —
(1) an algorithmic bug in the view layer, now fixed; (2) a 4.6 s cold Node/TS
helper; (3) the Electron/Chromium + Python memory baseline. Only (3) is a
platform question, and it is a *memory* question more than a speed question.

---

## 2. External evidence about the candidate platforms

Sources: the Oxc project benchmarks, a Web-to-desktop framework comparison on
Windows x64 release builds, the Computer Language Benchmarks Game, and the
TypeScript native-port (TypeScript 7 / Go) announcement.

| Claim | Evidence |
| --- | --- |
| Oxc parser ≥3× faster than swc, ~5× faster than Biome | Oxc benchmark suite |
| Oxc module resolver ~30× faster than webpack `enhanced-resolve` | Oxc benchmark suite |
| Oxc transformer ~4× faster than swc | Oxc benchmark suite |
| TypeScript 7 native (Go) port: ~10× faster builds, ~half the memory | Microsoft announcement |
| Rust vs Go on CPU-bound tasks: often ~2–6× faster | Benchmarks Game |
| Python numeric loops ~50–100× slower than Java | Benchmarks Game (but this app's hot paths are C-backed tree-sitter/SQLite) |
| Electron empty app ~282 MB RAM vs Tauri ~313 MB (Windows x64 release) | Web-to-desktop comparison |
| Build size ~374 MB (Electron) vs ~3 MB (Tauri) | same |
| Startup ~193 ms (Electron) vs ~658 ms (Tauri) | same |

Three things follow, and they contradict the naive plan:

1. **Tauri does not automatically reduce RAM on Windows.** Both hosts render
   with Chromium (Electron bundles it; Tauri uses the system WebView2). The
   comparison above measured Tauri *higher* at idle. The real Tauri win is
   installer size, not resident memory.
2. **Rewriting Python → Rust would not fix the biggest cold cost**, because
   that cost is a Node/TypeScript process, not Python. The correct fix there is
   a faster TypeScript front end (Oxc) or the native TS port — independent of
   the backend language.
3. **Rust is genuinely faster for CPU-bound work**, so it is the right target
   for the graph builder and view projections *if* they are proven hot after
   the algorithmic fixes. It is not a free win for I/O and SQLite, where
   Python already delegates to C.

---

## 3. Options

Effort is for one experienced engineer; "gain" is what the measurements above
predict, not marketing.

### A. Staged Rust backend + Tauri 2 shell, keep the React UI *(recommended)*

Replace Electron with a Tauri 2 shell and move the backend from Python to Rust
module by module behind the existing HTTP/SSE contract, keeping
`frontend/` untouched at first.

- Effort: ~1–2 weeks for the shell + one vertical slice; ~3–5 months for full
  parity across the 8.7k-line backend, watcher, AI subsystem, updater and
  packaging.
- Gain: installer size drops from hundreds of MB to single-digit MB; memory
  drops by the Chromium-vs-WebView2 delta *only* (expect modest, possibly
  negative at idle on Windows); cold analysis can drop from ~8 s toward ~2–3 s
  by replacing the Node TS helper with Oxc and removing Python start-up; view
  latency can drop well below 100 ms once hydration is a direct row read
  instead of ORM object construction.
- Risk: parity is the whole cost. Rust reimplementation of resolution
  heuristics is where subtle graph differences appear. Needs a golden-graph
  fixture corpus before touching the builder.
- Prerequisite: Rust toolchain + Tauri prerequisites are **not installed**
  (no MSVC Build Tools / `vswhere`). Disk: C 13.4 GB free, D 27.6 GB free.

### B. Full native Rust UI (no web view)

Replace React Flow with a native canvas/GPU renderer.

- Effort: ~6–12 months. The canvas alone is 3,606 lines of React
  (`frontend/src/components/GraphCanvas.tsx`) encoding matrix packing, group
  boundaries, shortest-side edge routing, hover link affordances, camera
  invariants and export. That behaviour is the product.
- Gain: removes the last web runtime; best possible memory and frame time at
  very large graphs (1,000+ nodes).
- Risk: highest. Almost every documented UI invariant in
  `docs/architecture.md` would need re-proving. Not justified by the current
  measurements, which show 80–90 fps at realistic graph sizes.

### C. Optimize the current stack only

No platform change: finish the Python-side work (drop ORM hydration in favour
of row/column reads), replace the TS helper with Oxc, lazy-import the backend,
trim the graph payload, and virtualize/level-of-detail the canvas.

- Effort: ~1–3 weeks.
- Gain: removes the measured 4.6 s helper cost, cuts view latency further,
  cuts cold start. Memory baseline barely changes (~813 MB stays).
- Risk: low. No parity risk because behaviour is unchanged.

### D. Rust backend only, keep Electron

Move the analysis engine to Rust but keep the Electron shell.

- Effort: ~3–5 months for parity, same as A minus the shell work.
- Gain: faster cold analysis and views; **no** memory or installer win, since
  Electron remains.
- Risk: you pay most of A's cost and keep A's biggest downside.

---

## 4. Recommendation

Do **C now, then A**, and treat B as out of scope until a 1,000+ node profile
proves the web renderer is the limit.

Reasoning:

- The measurements do not support "replace Electron to fix lag". They support
  "fix the O(n²) view bug" (done), "replace the 4.6 s Node TS helper", and
  "stop paying Python import and ORM costs on the hot path".
- C is days of work with near-zero parity risk and addresses ~57% of cold
  analysis plus the remaining view latency.
- A is then a *packaging and memory* project with a clear, testable contract
  (same HTTP/SSE API), which is the only sane way to migrate 8.7k lines without
  a big-bang rewrite. Keep the React UI so the 12.5k-line frontend and its
  documented invariants remain untouched.
- Oxc is the correct TypeScript front end regardless of backend language, and
  it is also the migration path toward the native TS port later.

### Phased plan for A (if approved)

0. **Safety net.** `git init`, commit the current tree, record the 51-test
   baseline, and capture golden graph JSON for a fixture corpus (this repo plus
   2–3 small projects) so parity is diffable.
1. **Shell POC.** Tauri 2 window that loads the existing built frontend and
   proxies `/api` to the existing Python backend. No backend change. Verify
   window chrome, updater story, and installer size on Windows.
2. **Kill the helper (in Python).** Swap `analyze.mjs` for an Oxc-based pass
   (or the official `oxc` NAPI binding) behind the same facts contract; prove
   identical `RawFile` output on the fixture corpus. This alone is most of the
   cold-analysis win and can ship inside option C.
3. **Backend slice 1: views.** Reimplement `GraphViews` projections in Rust
   reading the same SQLite schema with direct row mapping; diff responses
   against Python golden output.
4. **Backend slice 2: graph builder.** Port resolution stage by stage, diffing
   nodes/edges/evidence after each stage.
5. **Backend slices 3–n:** scanner, parsers (tree-sitter Rust bindings are
   mature), pipeline/jobs/SSE, services, AI, watcher, updater.
6. **Cutover.** Ship the Rust backend behind the same port and event contract;
   keep the Python implementation selectable for one release as a fallback.

Stop points: after 2 (measurable win, no risk), after 3 (view latency), after
4 (analysis parity). Each is independently shippable.

---

## 5. Risks and open questions

- **Parity.** The graph is the product. Any resolution heuristic that changes
  silently degrades trust. Golden-graph diffs are mandatory before step 4.
- **Tauri memory is not a guaranteed win on Windows** (section 2). Validate on
  this machine before committing to A; do not sell it as a RAM fix.
- **No version control.** The repo is not a git repository. A multi-month
  rewrite without a baseline commit is unsafe; step 0 is not optional.
- **Toolchain.** Rust + Tauri need MSVC Build Tools (~2–4 GB). Disk headroom is
  thin on C. Install target must be chosen deliberately.
- **Updater and signing.** `electron-updater` behavior (generic feed, channels,
  `quitAndInstall`) must be re-created for Tauri and re-tested; production
  signing/notarization is already an open item in the current app.
- **Unmeasured:** behaviour at the 600-node cap and at 2,500 nodes after
  expansion. A 1,000-node profile should precede any decision about B.

---

## 6. Decision requested

Choose one:

- **A** — staged Rust + Tauri migration, keep the React UI *(recommended after C)*.
- **B** — full native Rust UI rewrite.
- **C** — optimize the current stack only.
- **D** — Rust backend only, keep Electron.

If A or D: approve installing the Rust toolchain and initialize git first.

---

## 7. Implemented: option C (2026-12-13)

All changes preserve behavior; the backend suite grew from 51 to 54 tests and
passes. The repository is now a git repository with a pre-change baseline
commit (`b6a5eda`).

### 7.1 Changes

| Area | Change | File |
| --- | --- | --- |
| Graph reads | Column selects + direct dict rows instead of SQLAlchemy ORM object hydration | `backend/app/analysis/views.py` |
| Graph reads | Per-analysis in-memory snapshot cache (LRU, 3 projects), keyed by project id + `last_analyzed_at`; invalidates on every completed analysis | same |
| Startup | `networkx` imported only inside `import_cycles` (dependencies view) | same |
| Startup | `httpx` imported inside the AI call functions instead of at module import | `backend/app/ai/providers.py` |
| Startup | Watchdog imported only when a project has watch mode enabled | `backend/app/main.py`, `backend/app/api/projects.py` |
| Analysis | Semantic-result cache in memory and in a capped SQLite table (`semantic_cache`, 3 rows), keyed by JS/TS content hashes, nearest `tsconfig.json`, package manifests, helper script and helper lock | `backend/app/analysis/pipeline.py`, `backend/app/models.py` |
| Correctness | Focused `files` view on a directory no longer raises `KeyError: 'path'` | `backend/app/analysis/views.py` |

The semantic cache is byte-for-byte safe: a fresh helper run and a cached run
produced identical nodes, edges and evidence (`2014 / 6824 / 7199`, same
SHA-256 of the serialized graph), both from memory and after a database
round-trip.

### 7.2 Measured results

| Metric | Before | After |
| --- | --- | --- |
| Graph endpoint, unfocused (1,597 nodes / 4,596 edges project) | 122–140 ms | **7–15 ms** |
| Core `GraphViews` build only | 124–140 ms | **2.4–6.5 ms** (warm cache) |
| Focused 317-node call graph endpoint incl. validation + JSON | — | **~15 ms** (439 KB) |
| Backend health reachable (`uvicorn app.main:app`) | 1.67–1.97 s | **1.15–1.42 s** |
| `import app.main` in isolation | ~1.48 s | **~0.86 s** |
| Re-analysis of an unchanged project (128 files) | 5.88 s | **2.33 s** |
| First analysis in a new process, unchanged inputs (SQLite cache) | 5.88 s | **2.39 s** |
| First analysis with a cleared per-file cache and no semantic row | 5.9–14.5 s | unchanged (helper-bound) |

The last row is the honest limit of C: the first analysis of new JS/TS content
still pays the TypeScript compiler helper. Caching removes that cost whenever
the JS/TS inputs are unchanged, including after an app restart. Replacing the
helper with a faster front end is phase A (Oxc) and carries real parity risk,
because type-based call resolution is not something a parser alone provides.

### 7.3 Still open

- First cold analysis remains dominated by `ts.createProgram` (parsing ~440
  `.d.ts` files). Measured variants (`types: []`, reduced `lib`) saved only
  ~13% and were rejected as not worth a semantic change. (Resolved in §9 by
  deleting the helper entirely.)
- The desktop shell and Python runtime baseline (~813 MB with the project
  loaded) are unchanged by C. Phase A was expected to answer this; see §8.
- Canvas behavior at 600–2,500 nodes is still unmeasured.

---

## 8. Implemented: phase A Tauri shell proof of concept (2026-12-13)

The Rust toolchain, MSVC Build Tools (VC tools + Windows SDK 10.0.26100) and
WebView2 runtime were installed. `desktop-tauri/` is a Tauri 2 shell that
reuses the existing backend and built frontend without changing either.

### 8.1 What the shell does

- Finds a free loopback port (prefers 8756, honours `CODE_ATLAS_PORT`).
- Starts `python -m app.main` in `backend/` with the same environment contract
  as `desktop/main.cjs`, redirecting its output to `backend.log`.
- Shows a loading page, polls a Rust command for backend state, then navigates
  the webview to `http://127.0.0.1:<port>/`.
- Kills the backend process tree with `taskkill /T` on exit.
- Supports `CODE_ATLAS_BACKEND_URL` to attach to a running backend instead of
  spawning one (used for isolated measurements).
- Release binary: **6.1 MB** (`cargo build --release`, LTO, no bundle).

Not reimplemented yet: the `window.codeAtlasDesktop` bridge (folder picker,
custom window controls, updater), single-instance handling, packaging, signing.

### 8.2 Verified behaviour

- The real app loads from the Python backend in the Tauri window; project
  `CalcEngine` (1,789 nodes) renders in React Flow.
- All seven views switch and render. First render after a click measured 58–490
  ms in the release build (the slow cases include the first paint of that view).
- No JavaScript exceptions during startup or view switching.
- The backend is gone after the shell exits (`/api/health` unreachable).
- Cold first-ever WebView2 launch: 4.8 s to the app page. Warm: 2.2–2.9 s.

### 8.3 Head-to-head memory and startup

Both shells used the same database (`%APPDATA%\Catlas\data`, project
`CalcEngine`), the same 1440×920 window, a 15 s settle, and the same measurement
script: sum of the process tree's Windows working set (≈ RSS) and private bytes.
Each row is a separate run; ranges show the observed spread.

| Process group | Electron 35 (Chromium 134) | Tauri 2 + WebView2 158 |
| --- | --- | --- |
| Shell / browser process | 97 MB WS / 72 MB private | **27–32 / 5–6** |
| Renderer | 220–239 / 168–185 | **138–194 / 83–138** |
| GPU process | **262–305 / 244–304** | 380–498 / 399–537 |
| Utility processes | 50–51 / 14 | 42–63 / 20–21 |
| Python backend | 117–120 / 106–109 | 117–121 / 105–109 |
| **Total** | **763–813 / 625–668** | **890–1049 / 667–953** |

Startup to the app URL (process start → CDP reports the backend origin,
100 ms polling):

| Shell | Runs |
| --- | --- |
| Electron 35 | 1.75 s, 2.14 s |
| Tauri 2 debug | 2.50 s, 2.56 s, 3.12 s |
| Tauri 2 release | 2.21 s, 2.89 s |

Control experiments:

- **Blank page in WebView2** (same shell, no app UI, idle backend): 425 MB total
  WS; GPU 67 MB. So the GPU cost comes from rendering this UI, not from the
  shell being present.
- **Direct load** (no loading page, backend already running): 763 MB for
  webview + shell, GPU 392 MB. Navigation between two documents is not the
  cause either.
- **CDP attached** does not explain it: Tauri was 890–1049 MB with CDP and
  931–1038 MB without.
- Electron was in a heavier persisted UI state (118 rendered nodes) than Tauri
  (11), so the renderer comparison favours Tauri; the total still does not.

### 8.4 Interpretation

- The expected Tauri win is real but partial: the Rust shell is ~65–70 MB
  lighter than Electron's main process, and the renderer is ~50–80 MB lighter.
- That win is more than consumed by WebView2's GPU process, which is ~120–230 MB
  larger than Electron's on this machine while rendering the same UI. The
  result is a **net memory regression of roughly 80–240 MB**, not a reduction.
- Startup does not improve. The Python backend still costs ~1.15–1.4 s and the
  webview only starts after the Rust shell, so the measured app-page time is
  equal or worse than Electron.
- The one clear win is distribution weight: a 6.1 MB shell against a 284 MB
  Electron runtime (the current packaged app is 354 MB). That is a packaging
  benefit, not a speed or RAM benefit, and it shrinks once Python and the
  TypeScript helper are bundled.
- Neither shell changes the floor: ~110–120 MB Python plus a Chromium GPU and
  renderer. Removing that floor needs a native renderer (option B), which the
  existing 80–90 fps measurements do not justify.

### 8.5 Outcome

Stop phase A as a performance project. The shell POC stays in the repository as
a verified experiment and as the starting point if distribution size becomes a
product goal. Option C remains the shipped path. The remaining analysis win is
independent of the shell: replacing the TypeScript helper (Oxc or the native
TypeScript port) inside Python, as described in §3 step 2. (§9 took a simpler
route: the helper was deleted, not replaced.)

---

## 9. Implemented: TypeScript helper removal (2026-12-13)

**Decision: delete `backend/tools/ts-semantic/` entirely, instead of porting it
to Oxc.** Corpus measurements showed the helper added only ~0.2–0.6% of edges
over the static symbol table — and the additions were mostly noise
(interface-property calls, a self-call) rather than real relationships. Two
genuine static gaps accounted for almost everything real that was missing, and
both were fixed in the static resolver instead:

- `.d.ts` declaration files are now tried as module-resolution targets
  (`frontend/src/desktop.d.ts` imports from `AccountDialog.tsx` and
  `TitleBar.tsx` resolve again).
- Dynamic `import()` now contributes name bindings (`const { greet } = await
  import(...)`, `mod.greet(...)`), so calls on lazily loaded modules resolve.
  It deliberately emits **no** `IMPORTS` edge — a lazy import is a binding,
  not a static dependency.

### 9.1 Parity evidence

Golden graphs (same tree, scan+parse+build harness; edge identity = type,
source, target, label) before/after:

| Corpus | Old, helper on | Old, static only | New static | Notes |
| --- | --- | --- | --- | --- |
| taskflow (example) | 504 edges | 501 | **501** | New = old static exactly. The 3 helper-only edges are noise (a `handler` self-call and two interface-property calls). Through the real pipeline harness (which also analyzes empty `__init__.py` files) old and new produce the *identical* 230-node / 505-edge graph, same SHA-256 (`284c5809…`). That digest is now pinned by `test_taskflow_golden_graph_matches_snapshot`. |
| CalcEngine | 5,923 | 5,884 | **5,890** | New = old static + the recovered dynamic-import edges (net +6: `CalculatorShell → getCalculatorBySlug`, `handleExportPDF → generateCalculatorPDF`, their `PASSES_DATA_TO`/`RETURNS_TO`, the lazy `Navbar → CommandPalette` `USES`, and the module aggregate updating 46 → 48 calls). The 39 helper-only edges are gone. |
| This repo | 6,843 | — | **6,831** | Same tree both runs (capture harness). Helper-only edges removed; the 2 `.d.ts` `IMPORTS` edges above are present in the new graph. Node counts identical in all three corpora. |

What is lost, honestly: type-based resolution for genuinely ambiguous calls.
Those now resolve statically or land in `unresolved_calls` like any other
dynamic dispatch — they are no longer guessed from types. In the corpora above
that cost netted ~0.2–0.6% of edges, predominantly noise.

### 9.2 Cold-analysis time (helper deleted)

Single runs on this Windows machine (Node v24), scan+parse+(helper)+build,
excluding persistence:

| Corpus (JS/TS files) | With helper | New static | Helper share of old total |
| --- | --- | --- | --- |
| taskflow (13) | 0.88 s (helper 0.81 s) | **0.06 s** | 92% |
| This repo (60) | 5.48 s (helper 4.00 s) | **1.42 s** | 73% |
| CalcEngine (170) | 7.73 s (helper 4.70 s) | **3.20 s** | 61% |

### 9.3 What changed

- `backend/tools/ts-semantic/` deleted (tracked helper + its `node_modules`).
- `pipeline.py`: helper invocation, fingerprint and merge removed; the
  `semantic` stage now reports the static pass (`engine: static-symbol-table`).
- `graph_builder.py`: semantic branches removed; resolution is
  `symbol-table` / `static:resolved` (`CONFIDENCE_STATIC`). Capabilities now
  report `semantic_engine: "static symbol table + python-ast + tree-sitter"`
  and `typescript_semantic: false`.
- `facts.py` / `js_analyzer.py`: `RawImport.is_dynamic`, `RawFile.dynamic_imports`,
  dynamic-import extraction.
- `ANALYSIS_VERSION` 8 → 9 (cached parse data changed; stale caches reparse).
- `SemanticCache` model removed. Existing databases keep an orphaned
  `semantic_cache` table; it is never read or written again and does not
  affect `create_all`.
- Desktop packaging: no `ts-semantic` extraResource, no
  `CODE_ATLAS_NODE_BIN` / `CODE_ATLAS_NODE_RUN_AS_NODE` /
  `CODE_ATLAS_TS_HELPER_DIR` env vars in `desktop/main.cjs`, and the helper
  `npm ci` step removed from `.github/workflows/build-desktop.yml`. The
  backend no longer needs Node.js at runtime at all.
- Tests: 56 backend tests pass, including new `.d.ts`, dynamic-import and
  golden-snapshot tests in `tests/test_graph_builder.py`.

Option C remains the shipped path; the Tauri POC stays as a verified
experiment (§8).

---

## 10. Follow-ups measured (2026-12-13)

### 10.1 Packaged build validated end-to-end

`npm run dist:win` builds cleanly with the §9 changes: NSIS installer
**125 MB**, portable exe **115 MB**, `win-unpacked/resources` contains only
`backend/` (PyInstaller onedir, ~70 MB), `frontend/dist/` and `app.asar` —
no `ts-semantic`. Both the unpacked app and a silent NSIS install
(`/S`, then clean uninstall) were launched with **Node.js removed from
`PATH`**: the bundled backend became healthy in ~1.5 s, created and fully
analyzed the taskflow example through the packaged binary (230 nodes /
505 edges, `analysis_version` 9 — matching the §9 golden digest), and the
graph views endpoint answered normally. The backend no longer needs Node
at runtime in any form.

### 10.2 Canvas at scale (headless Chrome/CDP, CalcEngine)

Method: built frontend served by the backend, driven over CDP at
1440×920; frame times from a `requestAnimationFrame` sampler. Caveats:
headless software rendering (SwiftShader) with a 90 Hz vsync cap, so
absolute fps is a lower bound vs. the GPU-backed Electron build; relative
degradation is the signal. `onlyRenderVisibleElements`
(`GraphCanvas.tsx`) culls offscreen cards, so DOM counts are
viewport-bound while logical counts come from the view meta.

| Scenario | Logical nodes | DOM nodes / edges | Result |
| --- | --- | --- | --- |
| Unfocused views (overview, architecture, files, callgraph, dependencies) | 7–35 | 6–19 / ≤36 | Idle median frame 11.1 ms (~90 fps cap), p99 ≤ 11.8 ms, no dropped frames |
| Files focused on `src`, all visible cards expanded once | 93 | 105 / 25 | Settles in ~2.6 s (11 expansions incl. fetches + layout) |
| + zoom-out reveals offscreen cards, expand again | 379 | 394 / 329 | Settles in ~7.9 s (30 expansions) |
| + two more expansion rounds | ≥975 (meta saturated) | 1,054 / 801 | Batch settle 134 s / 39 s — layout cost explodes at this size |

At **1,054 DOM nodes / 801 edges**: idle stays at the 11.1 ms median
(one 167 ms hitch); zoom-in spikes (p99 67 ms, max 255 ms, 4 frames
> 50 ms); pan degrades to p95 33 ms (~30 fps). So the renderer itself
copes at ~1,000 rendered nodes, interaction hitches appear, and the real
scaling wall is **layout/packing time during expansion**, not frame rate.
Batch-expanding 175 cards in one go is not a realistic user gesture, but
per-expansion layout cost grows superlinearly — that is the first thing to
profile if large-graph expansion ever feels slow. The endpoint caps
(600 nodes / 1,400 edges by default, max 2,500 / 5,000) plus viewport
virtualization keep DOM rendering well below the full 1,789-node graph
in normal use. No renderer rewrite is justified by these numbers.

### 10.3 Startup imports: framework-bound, not worth chasing

`import app.main` costs **1.13 s** median (fresh interpreter, 3 runs).
`-X importtime` attributes ~494 ms cumulative to the FastAPI chain and
~180 ms to SQLAlchemy; our own modules are small (`app.models` self
21 ms, `app.schemas` 21 ms). The tree-sitter stack totals **~7 ms**
(`tree_sitter` 2.7 ms + javascript 1.8 ms + typescript 2.2 ms), so
deferring the grammar imports in `js_analyzer.py` would save <1% of
startup — measured and rejected as cosmetic. Remaining startup cost is
the web-framework baseline itself; reducing it further would mean
deferring router registration, which risks the API/OpenAPI contract for
~100–200 ms. Not done.

