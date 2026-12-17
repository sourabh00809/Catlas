# Changelog

All notable changes to Catlas are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
The single source of truth for the version number is the root
[`VERSION`](VERSION) file — see [docs/releases.md](docs/releases.md).

## [1.0.0] — 2026-12-17

First stable release.

### Removed

- Overview and Impact graph views (backend and UI); Architecture is the
  default view.
- Guided questions (suggestions API, service, and store state).
- `catlas://` deep links (OS protocol registration, Copy link, and the
  attach-without-analyze project option).
- Catlas Lens VS Code extension track (extension package, webview bundle,
  backend auth/runtime discovery, resolve endpoint).

### Fixed

- Security: the SPA fallback could serve files outside `frontend/dist` via
  encoded `../` paths; candidates are now resolved and confined to dist.
- Security: the source-file preview returned credential-like strings
  unredacted; previews now redact and report the count, like evidence
  snippets already did.
- Launcher: downloads now fail closed when no SHA-256 checksum is published
  for the asset, abort past a 1 GiB cap (removing the partial file), and use
  web-stream conversion so downloads work on modern Node versions.
- Analysis jobs: deleting a project mid-analysis cancels its job instead of
  running to a failed save; a failed job start no longer wedges the project
  as permanently "already running"; watch mode no longer reports itself on
  when the watcher failed to start.
- Search: SQL prefilter instead of scoring every node per keystroke, and
  queries with no match no longer return type-weight-only results.
- Graph loads: a slow earlier load can no longer overwrite a newer
  view/focus projection.
- Desktop startup retries on a fresh port if the probed port is taken
  between probing and the backend binding it.

## [0.1.0] — 2026-12-13

First public release.

### Added

- Local-first static analysis (Python `ast` + tree-sitter JS/TS) producing an
  evidence-backed typed graph: systems, folders, files, symbols, routes,
  data stores and relationships, each anchored to a source line.
- Eight graph views: Overview, Architecture, Files, Call graph, Data flow,
  Dependencies, Execution path and Impact.
- Progressive drill-down with balanced-matrix expansion packing, movable
  groups and box selection, four-sided curved links, and directional
  hover/selection affordances.
- Evidence inspector with facts, relations, pins, back-navigation and
  syntax-highlighted source (GitHub Primer light/dark themes).
- Guided questions and walkthroughs generated from the real graph.
- Desktop app for Windows, macOS and Linux (Electron) with a bundled backend,
  custom title bar, in-app sessions, and an opt-in stable/beta updater.
- Catlas Launcher (`launcher/`): zero-dependency, theme-aware, SHA-256
  verified downloads for every platform.
- Animated Catlas-mark boot splash (Electron loading page + renderer boot).
- Repository release automation: tag-driven installers, `electron-updater`
  metadata, `SHA256SUMS.txt`, and a version-consistency CI gate.

### Removed

- AI explanation and account surfaces, along with the dormant backend AI
  provider subsystem. Analysis is fully local; there is no provider, key or
  outbound request.
- The Tauri proof-of-concept shell and its migration notes. Electron is the
  only desktop architecture.

### Privacy

- Loopback-only server; no uploads; analyzed code is never executed.
- Secret-file exclusion and credential redaction in evidence snippets.
