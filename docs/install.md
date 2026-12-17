# Installing Catlas

Catlas is a desktop app. You download one file, double-click it, install it, and
from then on you start it from a normal shortcut. Python and Node.js are **not**
required: the installer carries a bundled analyzer.

- [Windows](#windows): setup wizard with a folder picker
- [macOS](#macos): disk image, drag to Applications
- [Linux](#linux): AppImage or `.deb`
- [Verify the download](#verify-the-download)
- [Where things live](#where-things-live)
- [Uninstall](#uninstall)
- [Silent install](#silent-install-for-admins)
- [Troubleshooting](#troubleshooting)

Every release is published at
<https://github.com/sourabh00809/Catlas/releases/latest>.

## Windows

**Requirements:** Windows 10 1809 or newer, x64, ~500 MB free disk.

1. **Download** `Catlas-Setup-<version>-x64.exe` from the website or the
   releases page (~107 MB for v1.0.0).
2. **Double-click** the file. The Catlas setup window opens.
   Builds are currently unsigned, so SmartScreen may show
   *Windows protected your PC*: choose **More info → Run anyway**. The SHA-256
   hash is published in `SHA256SUMS.txt` if you want to verify first.
3. **Choose who it is for.** *Only for me* installs per-user with no admin
   password; *Anyone who uses this computer* installs for all users and asks
   for elevation. Most people want *Only for me*.
4. **Choose where the program files go.** The wizard defaults to
   `%LOCALAPPDATA%\Programs\Catlas` and offers **Browse…** for any other folder.
5. **Install.** Setup copies the app, registers it in *Settings → Apps*, adds a
   **Start menu** entry and a **desktop shortcut**, and offers to start Catlas
   when it finishes.
6. **Launch it any time** by double-clicking the *Catlas* shortcut or searching
   "Catlas" in the Start menu. The app starts its bundled backend on a free
   loopback port and opens the workspace picker.

Nothing else is downloaded at install time. There is no account, no sign-in,
and no telemetry.

## macOS

**Requirements:** macOS 12 Monterey or newer, Apple Silicon (M-series).
Intel Macs can build from source (see the root README); a prebuilt Intel image
is on the roadmap.

1. **Download** `Catlas-<version>-mac-arm64.dmg`.
2. **Open the disk image**, then drag **Catlas** onto the **Applications**
   folder. macOS has no folder-picker installer, dragging to Applications *is*
   the install, and it is what lets the in-app updater replace the app later.
3. **First launch:** open Applications, right-click (or Control-click) Catlas →
   **Open** → **Open** again. The build is unsigned, so a plain double-click is
   blocked by Gatekeeper the first time. Later launches are normal
   double-clicks, from Launchpad or Spotlight.
4. The `.zip` download is the artifact the in-app updater consumes. You do not
   need it for a manual install.

**Uninstall:** quit Catlas, then drag `Catlas.app` from Applications to Trash.

## Linux

**Requirements:** x64, glibc 2.28+ (Ubuntu 20.04 or newer), FUSE 2 for the
AppImage.

**AppImage: portable, no install step**

```bash
chmod +x Catlas-<version>-x86_64.AppImage
./Catlas-<version>-x86_64.AppImage
```

Move the file anywhere you like (for example `~/Applications`) and add it to
your launcher if your desktop does not do that automatically. If FUSE is
missing, install `libfuse2` or run the AppImage with `--appimage-extract-and-run`.

**Debian / Ubuntu: system install**

```bash
sudo apt install ./Catlas-<version>-amd64.deb
```

This installs to `/opt/Catlas`, adds a **Catlas** entry to the application grid,
and registers the package with dpkg so upgrades and removal go through apt.

**Uninstall:** `sudo apt remove catlas` (or delete the AppImage).

## Verify the download

Every release attaches `SHA256SUMS.txt`.

```powershell
# Windows
Get-FileHash .\Catlas-Setup-1.0.0-x64.exe -Algorithm SHA256
```

```bash
# macOS
shasum -a 256 Catlas-1.0.0-mac-arm64.dmg
# Linux
sha256sum Catlas-1.0.0-x86_64.AppImage
```

Compare the output with the matching line. The
[Catlas Launcher](../launcher/README.md) does this automatically:
`node launcher/cli.mjs open`.

## Where things live

| | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Program files | folder you chose (default `%LOCALAPPDATA%\Programs\Catlas`) | `/Applications/Catlas.app` | `/opt/Catlas` (deb) or wherever the AppImage sits |
| Analysis data | `%APPDATA%\Catlas\data` | `~/Library/Application Support/Catlas/data` | `~/.config/Catlas/data` |
| Uninstall | Settings → Apps → Catlas | drag to Trash | `sudo apt remove catlas` |

The data folder holds the SQLite graph of analyzed projects. Deleting it resets
Catlas completely; the app never writes project data anywhere else, and source
code is never uploaded.

## Uninstall

- **Windows:** *Settings → Apps → Installed apps → Catlas → Uninstall*, or run
  `Uninstall Catlas.exe` from the folder you installed into.
- **macOS:** drag `Catlas.app` to Trash.
- **Linux:** `sudo apt remove catlas`, or delete the AppImage.

Uninstalling keeps your analysis data so a reinstall picks up where you left
off. Remove the data folder from the table above to wipe it.

## Silent install (for admins)

The Windows installer is NSIS, so it supports standard flags:

```powershell
# Per-user, custom folder, no UI
.\Catlas-Setup-1.0.0-x64.exe /S /D=C:\Tools\Catlas
```

`/D=` must be the last argument and must not be quoted. The portable
`Catlas-Portable-<version>-x64.exe` needs no install at all, copy it anywhere
and run it.

## Troubleshooting

**SmartScreen or antivirus warning.** The binaries are unsigned and new, which
looks suspicious to reputation-based filters. Verify the SHA-256 first, then use
*More info → Run anyway*. Signing certificates are planned.

**"Windows protected your PC" every time.** That appears until the download
gains reputation or the app is signed; running the setup once is enough.

**The window opens then closes.** The bundled backend failed to start. Check
`%APPDATA%\Catlas\logs` (macOS/Linux: the equivalent `Catlas/logs` folder), and
make sure no firewall blocks loopback (`127.0.0.1`) connections.

**Port already in use.** Catlas asks the OS for a free port automatically; if
you forced one with `CODE_ATLAS_PORT`, remove it.

**I picked the wrong folder.** Run the installer again and choose a different
path. The old copy can be removed with its uninstaller.

**Updates.** Installed builds check for updates at startup and every four
hours. Manual checks live under *Help → Check for updates*. See
[releases.md](releases.md) for channels and rollback.
