# Catlas Launcher

One small, zero-dependency engine (`cli.mjs`) with a friendly wrapper per OS.
The launchers are **update-aware** (stable/beta channels, SHA-256 verified
downloads) and **theme-aware** (they follow your terminal/window light-dark
theme and use the Catlas teal accent; `NO_COLOR` and `--theme none` always win).

## Quick start

| Platform | Run |
| --- | --- |
| Windows | `PowerShell -File launcher\catlas-launcher.ps1` (GUI: Check / Download / Download + install) |
| macOS / Linux | `bash launcher/catlas-launcher.sh open` |
| Anywhere (Node 18+) | `node launcher/cli.mjs open` |

Commands: `check` (report the release you'd get), `download` (fetch +
verify into `~/.catlas/launcher-cache`), `open` (download + launch the
installer/AppImage). Flags: `--channel stable|beta`, `--theme auto|light|dark|none`,
`--json`.

## Configuration

`~/.catlas/launcher.json`:

```json
{ "channel": "stable", "theme": "auto" }
```

Environment overrides: `CATLAS_UPDATE_CHANNEL=beta`,
`CATLAS_LAUNCHER_CACHE=/path`, `CATLAS_RELEASE_REPO=owner/repo`, `NO_COLOR=1`.

Downloads are verified against the release's `SHA256SUMS.txt`; if no checksum
is published for the asset, the launcher refuses to open it. The launcher never runs anything with elevated privileges — for the
Linux `.deb` it prints the `sudo apt install` command for you to run.

## Tests

```bash
node --test launcher/cli.test.mjs
```
