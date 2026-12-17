#!/usr/bin/env bash
# Catlas Launcher for macOS and Linux ({bash launcher/catlas-launcher.sh [check|download|open]}).
#
# Thin, theme-aware wrapper around the shared zero-dependency engine in
# cli.mjs: it finds Node.js, then forwards every argument. On macOS the
# installer step opens the .dmg; on Linux it launches the AppImage (or tells
# you the apt command for the .deb). Channel/theme come from
# ~/.catlas/launcher.json, CATLAS_UPDATE_CHANNEL, and NO_COLOR — see cli.mjs.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="$SCRIPT_DIR/cli.mjs"
RELEASES_URL="https://github.com/sourabh00809/Catlas/releases"

if ! command -v node >/dev/null 2>&1; then
  echo "Catlas Launcher needs Node.js 18+ on PATH to run its download engine." >&2
  echo "Install it from https://nodejs.org/ — or grab an installer directly:" >&2
  echo "  $RELEASES_URL" >&2
  if command -v open >/dev/null 2>&1; then open "$RELEASES_URL" || true; fi
  exit 1
fi

# Default action matches the other launchers: download + open the installer.
if [ "$#" -eq 0 ]; then
  set -- open
fi

exec node "$CLI" "$@"
