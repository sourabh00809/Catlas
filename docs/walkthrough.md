# Walkthrough — recording script & chapters

Two artifacts ship today:

- **`walkthrough.mp4`** (in the private `catlas-web` repo, embedded on the
  site): a 51-second captioned slideshow built from exact app screenshots by
  `catlas-web/scripts/make-walkthrough.py`. It covers every view.
- **This script** for the eventual narrated YouTube recording. Record the
  desktop app against `examples/taskflow` following the beats
  below, then swap the YouTube URL in `catlas-web/index.html` (video frame +
  footer) and in the root README badge/link.

## Shot list (≈5–6 minutes)

| Time | On screen | Narration beat |
| --- | --- | --- |
| 00:00 | Animated Catlas-mark splash → project picker | "AI wrote it. Catlas shows you what it actually does." Open `examples/taskflow`, click **Analyze this folder**. |
| 00:40 | Architecture, fit-to-view | Inferred systems: Backend, Frontend, Database, Tests. Point out the "heuristic" honesty labels. |
| 01:20 | Architecture → Files; expand `backend` | Containment edges; real language logos; expand reveals one level, packed in a matrix. |
| 02:10 | Call graph; hover a node | Directional flow lanes on neighbours; `i`/`o` badges; switch to **Ignore unlinked nodes**. |
| 03:00 | Data flow → Dependencies | Reads/writes and imports, each anchored to a source line. |
| 03:50 | Execution path; click a route, then its function | Route → function → method → repository. Stress: static path, not a trace. |
| 04:40 | Inspector: facts → evidence → Open source | `run_action`: parameters, source snippet, unresolved-call disclosure. Pin it, browse elsewhere, return. |
| 05:30 | Light theme toggle; `Ctrl+K` search; title-bar Update button | Themes, keyboard-first flow, stable/beta update channels, launcher CLI line. End card: GitHub URL + coffee QR. |

## Recording notes

- Window at ≥1440×900 so the inspector fits beside the graph.
- Use the bundled `examples/taskflow` — no personal paths on screen.
- Keep the old AI/Account UI out of frame: both were removed before this
  script was written; do not re-enable them for the recording.
- Export 1080p, chapters enabled (timestamps above), title:
  *Catlas walkthrough — see what your AI-written codebase actually does*.
