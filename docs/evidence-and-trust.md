# Evidence and trust

Code Atlas is designed to be useful without pretending to know more than it does.
This document defines what the graph is allowed to claim, how confidence is
assigned, and what is deliberately left out.

## The rule

A node or edge is only stored when the analyzer can point to the source construct
that justifies it. Edges carry:

- `origin` — how the fact was produced,
- `confidence` — how strong the justification is,
- `evidence_ids` — rows containing file, line range, snippet and content hash.

The UI shows the origin and a confidence label. The inspector shows the evidence
snippets and can open the file at those lines.

## Origin taxonomy

| Origin | Produced by | Trust |
| --- | --- | --- |
| `structural` | Project/folder/file hierarchy | Exact containment |
| `static` | Direct syntax (declarations, imports, class headers, literals) | Verified |
| `static:python-ast` | Python `ast` node | Verified |
| `static:tree-sitter` | tree-sitter syntax node | Verified |
| `static:typescript-compiler-api` | Legacy TypeScript helper resolution (only in databases written before `ANALYSIS_VERSION` 9) | Verified at the time; no longer produced |
| `static:resolved` | Static symbol-table resolution | Strong, still static |
| `static:path-match` | Import path matches a project file | Strong |
| `static:call-graph` | Call edge derived from a resolved call graph | Strong |
| `heuristic` | Framework/route/ORM convention or grouping | Disclosed as inferred |
| `heuristic:system-grouping` | Inferred architectural system | Disclosed as inferred |
| `heuristic:aggregation` | Aggregate edge between systems | Disclosed as inferred |

Any `heuristic*` origin is labelled "inferred" in the UI, even when its numeric
confidence is high.

## Confidence

| Score | UI label | Meaning |
| --- | --- | --- |
| `>= 0.95` | verified | Directly supported by syntax or static symbol-table resolution |
| `0.80 – 0.94` | likely | Strong static inference (for example path matching) |
| `< 0.80` | inferred | Heuristic grouping or convention |
| missing | unknown | No score available |

Edges that cannot be tied to a concrete target are not emitted at all. The
absence of an edge is not evidence that no relationship exists; it means the
relationship was not statically provable.

## Evidence by edge type

| Edge | Recorded only when | Evidence |
| --- | --- | --- |
| `CONTAINS` | A folder/file/symbol exists at that path/range | Declaration or path |
| `IMPORTS` | An import/export statement names the target | Import statement |
| `CALLS` | A call expression resolves to one known symbol | Call expression |
| `EXTENDS`, `IMPLEMENTS` | The class/interface header names the target | Class header |
| `USES` | A component or identifier reference resolves | JSX/identifier line |
| `HANDLES` | A route decorator/registration binds a handler | Decorator/registration |
| `REQUESTS` | An HTTP client call has a statically known URL/method | Request call |
| `READS_FROM`, `WRITES_TO` | An ORM/SQL call maps to a known model/table | Query/ORM call |
| `PASSES_DATA_TO` | An argument expression is statically known | Argument expression |
| `RETURNS_TO` | A return expression is statically known and consumed | Return expression |
| `TESTS` | A test call/import targets a known symbol | Test body |
| `TRIGGERS` | A dispatch table/registration names a handler | Configuration |

Framework-specific facts (for example a FastAPI route decorator or a React
component) are extracted from syntax. They are `static` facts about the code, not
claims about runtime behavior.

## Unresolved calls

Dynamic dispatch is the normal case in real code. When the analyzer sees a call
but cannot name a single target — a callback parameter, a computed property, a
dictionary of handlers, reflection, `getattr`, `eval` — it does **not** draw a
`CALLS` edge.

Instead the caller node stores entries under `properties.unresolved_calls`, for
example:

```json
{
  "line": 42,
  "expression": "handlers[task.kind](task)",
  "reason": "dynamic dispatch through a computed key"
}
```

The sidebar reports how many unresolved calls exist. The inspector lists them on
the caller so you know where the map is incomplete. This is intentional: a
missing edge with an explanation is more trustworthy than a guessed edge.

Before counting, the analyzer excludes calls that are not internal edges at all:
language builtins and exception types, names bound to external imports, and
ordinary container/string/path methods (`items`, `get`, `resolve`, ...). Those
would otherwise dominate the total on a real repository without representing a
gap in the project graph. What remains is genuinely dynamic or untyped dispatch.

## Data flow

Data-flow edges describe only what the source expression states:

- a literal or statically known argument passed to a resolved target,
- a statically known return value consumed by a caller,
- a database read/write through a recognized ORM or SQL call,
- an outbound request with a known method/URL.

Code Atlas does not infer runtime values, mutate state, follow variables through
arbitrary control flow, or simulate execution. The Data flow view is a map of
statically knowable data relationships, not a taint or runtime analysis.

## Execution and impact

The Execution view is a **static call path**. It starts from detected HTTP routes
(or likely top-level functions when no routes exist) and walks resolved call and
data edges forward. Conditions, dynamic dispatch and runtime configuration can
change what actually runs; the view says so in its notes.

The Impact view is the reverse: elements that reference the focused element
through calls, handlers, tests or uses. It answers "what might be affected by a
change", not "what will definitely break".

## Inferred systems

The Overview and Architecture views group files into `Module` nodes using
frameworks, folder names, routes and imports. This is a reading aid:

- each system is backed by real files that can be opened,
- aggregate edges are derived from real edges between member files,
- both the node and its edges are marked `heuristic:system-grouping` /
  `heuristic:aggregation` and labelled inferred,
- the view carries a note explaining that this is not a runtime architecture.

If no system grouping is available, Overview falls back to top-level folders and
says so.

## Guidance and walkthroughs

Guided questions and walkthroughs are generated from the stored graph (routes,
entry points, hubs, data access, tests). They are navigation shortcuts, not new
facts. Opening one selects a real node and a real view, where the normal evidence
rules apply.

## AI explanations

AI output is clearly separate from evidence:

- it is disabled by default and loopback-only unless consented,
- it receives a redacted, size-bounded context built from the selected subject,
- it is cached by source hash and provider/model/prompt version,
- it never edits nodes, edges or confidence,
- the inspector keeps the evidence list visible next to any generated text.

Treat an AI explanation as a reading aid. Verify claims against the evidence
snippets and, when in doubt, open the source.

## Failure behavior

The analyzer prefers an incomplete graph with disclosures over a complete-looking
graph with invented facts:

- parse failures are recorded per file and do not abort the project,
- no semantic subprocess exists to fail: JS/TS resolution is an in-process
  static pass over tree-sitter facts, so a missing Node.js install cannot
  degrade the graph,
- ambiguous calls → unresolved list, no edge,
- truncated views → `meta.truncated` plus a note,
- no evidence → no verified relationship.
