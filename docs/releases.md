# Releases, versions, and updates

Catlas is versioned with [SemVer](https://semver.org): `MAJOR.MINOR.PATCH`
(`v1.0.0`, `v1.1.0`, …). Pre-releases append a suffix (`v1.1.0-beta.1`) and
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

## Code signing

Installers are currently **unsigned**: Windows shows a SmartScreen prompt and
macOS blocks the first launch (steps in [install.md](install.md)). Signing is
wired into the release workflow and activates automatically once the secrets
below exist in repo **Settings → Secrets and variables → Actions** — nothing
else needs to change. Until then every build stays unsigned and succeeds.

Never commit certificates: `.pfx`/`.p12`/`.pem` files are gitignored. Store
them only as CI secrets (base64-encode files before pasting:
`base64 -w0 cert.pfx`).

### Windows (Authenticode)

Option A — OV certificate file (works in CI as-is):

1. Buy an **OV** code-signing certificate (DigiCert, Sectigo, SSL.com, …) and
   export cert + private key as `.pfx`. (EV certificates bind the key to a
   hardware token and cannot be exported to a file — use Option B for EV.)
2. Add secrets `WIN_CSC_LINK` (base64 of the `.pfx`) and
   `WIN_CSC_KEY_PASSWORD`. electron-builder discovers them and signs every
   executable and installer; the publisher name is derived from the
   certificate automatically.
3. Verify: `(Get-AuthenticodeSignature .\Catlas-Setup-<version>-x64.exe).SignerCertificate.Subject`

Option B — Azure Trusted Signing (no local key): create a Trusted Signing
account and certificate profile, then add `win.azureSignOptions` to
`desktop/package.json` per the
[electron-builder docs](https://www.electron.build/docs/features/code-signing/code-signing-win)
and provide Azure credentials as secrets. Requires an Azure account.

### macOS (Developer ID + notarization)

1. Join the [Apple Developer Program](https://developer.apple.com/programs/)
   ($99/year) and create a **Developer ID Application** certificate. Export
   cert + key from Keychain Access as `.p12`.
2. Add secrets: `CSC_LINK` (base64 of the `.p12`), `CSC_KEY_PASSWORD`,
   `APPLE_ID` (your Apple ID email), `APPLE_APP_SPECIFIC_PASSWORD` (app-specific
   password from <https://appleid.apple.com>), and `APPLE_TEAM_ID`.
3. The mac job detects `APPLE_ID` and automatically adds hardened-runtime +
   notarization flags; signing itself is picked up from `CSC_LINK`.
4. Verify: `spctl --assess --type execute --verbose=4 /Applications/Catlas.app`
   and `xcrun stapler validate /Applications/Catlas.app`.

After provisioning secrets, cut the next release tag — that build ships
signed. Signed updates also let electron-updater verify the publisher on
Windows (`app-update.yml` carries the certificate's publisher name).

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
