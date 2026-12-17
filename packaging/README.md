# Packaging Catlas

Catlas ships as a self-contained desktop app (Electron shell + bundled Python
analyzer). End users need **no Python and no Node.js** — just an installer.

## Installers (per GitHub Release)

| Platform | Downloads | Notes |
| --- | --- | --- |
| Windows 10/11 (x64) | `Catlas-Setup-<version>-x64.exe`, `Catlas-Portable-<version>-x64.exe` | Setup is an assisted NSIS wizard: install for one user or all users, choose any install folder, Start menu + desktop shortcuts, launches after install |
| macOS 12+ (Apple Silicon) | `Catlas-<version>-mac-arm64.dmg`, `Catlas-<version>-mac-arm64.zip` | Drag to Applications; zip is the artifact `electron-updater` consumes |
| Linux (x64) | `Catlas-<version>-x86_64.AppImage`, `Catlas-<version>-amd64.deb` | AppImage needs FUSE; `.deb` installs via apt/dpkg and adds a launcher entry |

Every release also publishes `SHA256SUMS.txt` (verify before installing, see
below) and the `electron-updater` metadata (`latest.yml` / `latest-mac.yml` /
`latest-linux.yml`) used by the in-app updater.

End-user installation steps for each OS: [docs/install.md](../docs/install.md).

## Minimum requirements

| | Minimum | Recommended |
| --- | --- | --- |
| OS | Windows 10 1809+ · macOS 12 Monterey+ · Linux glibc 2.28+ (Ubuntu 20.04+) | Latest stable of your OS |
| CPU | Any modern dual-core x64 (or Apple Silicon) | Quad-core |
| RAM | 4 GB | 8 GB+ for large monorepos |
| Disk | 500 MB free (installer is ~125 MB; analysis data lives in your user profile) | 1 GB |
| Display | 1024×640 window (the app enforces this minimum so panels never collide) | 1440×900+ |
| Network | None — analysis is local-only | — |

Build-from-source requirements are stricter: **Python 3.11+** and
**Node.js 20 LTS** (see the root README). The packaged app bundles both
runtimes, so these are only for contributors.

## Verify a download

```powershell
# Windows (PowerShell)
Get-FileHash "Catlas-Setup-0.1.0-x64.exe" -Algorithm SHA256
```

```bash
# macOS / Linux
shasum -a 256 "Catlas-0.1.0-mac-arm64.dmg"   # macOS
sha256sum "Catlas-0.1.0-x86_64.AppImage"     # Linux
```

Compare the result with the matching line in the release's `SHA256SUMS.txt`.
The launcher (`launcher/`) performs this check for you automatically.

## Uninstall & data locations

- **Windows:** uninstall via Settings → Apps (per-user install) or delete the
  portable `.exe`. Analysis data: `%APPDATA%/Catlas/data`.
- **macOS:** drag `Catlas.app` to Trash. Data: `~/Library/Application Support/Catlas/data`.
- **Linux:** remove the AppImage, or `sudo apt remove catlas`. Data: `~/.config/Catlas/data`.

Deleting the data directory (or the SQLite file inside it) removes every
analyzed project graph — nothing is stored anywhere else.

## Build locally

```powershell
cd frontend && npm ci && npm run build
cd ../backend && pip install -r requirements.txt pyinstaller && python build_backend.py
cd ../desktop && npm ci
npm run dist:win   # or dist:mac / dist:linux on the matching OS
npm run dist       # native package for the current OS
```
