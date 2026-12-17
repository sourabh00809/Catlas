# Releases, versions, and updates

Catlas is versioned with [SemVer](https://semver.org): `MAJOR.MINOR.PATCH`
(`v0.1.0`, `v0.2.0`, …). Pre-releases append a suffix (`v0.2.0-beta.1`) and
ship on the **beta** channel; plain tags ship on **stable**.

## One version, everywhere

The root [`VERSION`](../VERSION) file is the single source of truth. Stamp it
into every package (frontend, desktop, backend) with:

```bash
node scripts/sync-version.mjs          # apply VERSION everywhere
node scripts/sync-version.mjs --check  # CI gate: fail on any drift
node scripts/sync-version.mjs 0.2.0    # cut a new version everywhere
```

CI runs `--check` on every push, so a release tag can never ship mismatched
package versions.

## Cutting a release

1. Update `VERSION` (`node scripts/sync-version.mjs <x.y.z>`) and add a
   `CHANGELOG.md` entry.
2. Commit, then tag: `git tag v<x.y.z>` and push the tag.
3. `.github/workflows/release.yml` builds Windows/macOS/Linux installers,
   publishes them to the GitHub Release with `electron-updater` metadata,
   and attaches `SHA256SUMS.txt` for verification.
4. The website ([catlas-web](https://github.com/sourabh00809/catlas-web)) and
   the launchers read the latest release from the GitHub API — no manual
   version bumps needed there.

## How in-app updates work

The desktop app checks for updates on the **stable** channel at startup and
then every 4 hours (opt-in, packaged builds only):

- `CATLAS_UPDATE_URL` — generic `electron-updater` feed URL. Empty (default)
  means the update button honestly reports "not configured" instead of
  pretending.
- `CATLAS_UPDATE_CHANNEL=beta` — follow prereleases.
- `CATLAS_UPDATE_CHECK_INTERVAL_HOURS` — check interval (default 4, `0`
  disables scheduling; manual checks still work).

When a newer version appears the title-bar **Update** button shows
*available → downloading (with %)*, then **Restart to update** runs
`quitAndInstall`. Dismissing a version hides its notice until a newer one
ships. Help → *Check for updates* / *Switch to beta updates* drives the same
pipeline manually. The launcher CLI shares the channel model:
`node launcher/cli.mjs open --channel beta`.

## Rollback

Updates never overwrite user data (analysis lives in the OS user-data dir,
separate from the app binary). To roll back, download the previous release's
installer from the [releases page](https://github.com/sourabh00809/Catlas/releases)
and install it over the current version; downgrading the binary is always
safe because project graphs are rebuilt from source on re-analysis.
