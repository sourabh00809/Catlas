# Performance findings and migration options

Status: **research complete. Option C (optimise the current stack) is implemented
and measured. Option A staging has not started.**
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
is *not* the problem.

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
  ~13% and were rejected as not worth a semantic change.
- The desktop shell and Python runtime baseline (~813 MB with the project
  loaded) are unchanged. That is option A's job, and Tauri's RAM benefit on
  Windows must be validated rather than assumed.
- Canvas behavior at 600–2,500 nodes is still unmeasured.

