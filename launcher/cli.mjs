#!/usr/bin/env node
/**
 * Catlas Launcher — cross-platform, zero-dependency.
 *
 * Finds the latest Catlas release for your OS/architecture from GitHub,
 * verifies it against the release SHA256SUMS file, and opens the installer.
 * The same engine backs the Windows (PowerShell) and POSIX (shell) wrappers
 * in this folder, so every launcher behaves identically.
 *
 * Usage:
 *   node cli.mjs [--channel stable|beta] [--theme auto|light|dark|none] [--json]
 *   node cli.mjs check                 report the release you would get
 *   node cli.mjs download              check + download into the cache dir
 *   node cli.mjs open                  check + download + open the installer
 *
 * Config: ~/.catlas/launcher.json  { "channel": "stable", "theme": "auto" }
 * Env overrides: CATLAS_UPDATE_CHANNEL, CATLAS_RELEASE_REPO, NO_COLOR.
 * Cache dir: $CATLAS_LAUNCHER_CACHE or ~/.catlas/launcher-cache
 */
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, statSync, createWriteStream, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

export const REPO = process.env.CATLAS_RELEASE_REPO || "sourabh00809/Catlas";
export const RELEASES_URL = `https://github.com/${REPO}/releases`;

// ---------------------------------------------------------------------------
// Version + asset selection (pure, unit-tested in cli.test.mjs)
// ---------------------------------------------------------------------------

export function parseVersion(text) {
  const match = String(text ?? "").trim().replace(/^v/, "").match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  return { major: +match[1], minor: +match[2], patch: +match[3], prerelease: match[4] ?? "" };
}

export function compareVersions(a, b) {
  const va = typeof a === "string" ? parseVersion(a) : a;
  const vb = typeof b === "string" ? parseVersion(b) : b;
  if (!va || !vb) return 0;
  for (const key of ["major", "minor", "patch"]) {
    if (va[key] !== vb[key]) return va[key] < vb[key] ? -1 : 1;
  }
  if (va.prerelease === vb.prerelease) return 0;
  if (!va.prerelease) return 1; // release > prerelease
  if (!vb.prerelease) return -1;
  const pa = va.prerelease.split(".");
  const pb = vb.prerelease.split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const xa = pa[i] ?? "";
    const xb = pb[i] ?? "";
    if (xa === xb) continue;
    const na = /^\d+$/.test(xa) ? +xa : NaN;
    const nb = /^\d+$/.test(xb) ? +xb : NaN;
    if (!Number.isNaN(na) && !Number.isNaN(nb)) return na < nb ? -1 : 1;
    return xa < xb ? -1 : 1;
  }
  return 0;
}

/** Pick the right downloadable for a platform from release asset names. */
export function pickAsset(assets, platform = process.platform, arch = process.arch) {
  const usable = (assets ?? []).filter((a) => {
    const name = a.name ?? "";
    return !/\.blockmap$/i.test(name) && !/\.yml$/i.test(name) && !/^SHA256SUMS/i.test(name);
  });
  const byPattern = (re) => usable.find((a) => re.test(a.name));
  const isArm = /arm64|aarch64/.test(arch);

  if (platform === "win32") {
    // Prefer the NSIS setup installer (it lets the user choose a folder),
    // then any other non-portable .exe, then .msi.
    return (
      byPattern(/setup.*\.exe$/i) ??
      byPattern(/\.msi$/i) ??
      usable.find((a) => /\.exe$/i.test(a.name) && !/portable/i.test(a.name)) ??
      usable.find((a) => /\.exe$/i.test(a.name)) ??
      null
    );
  }
  if (platform === "darwin") {
    const armDmg = usable.find((a) => /arm64/i.test(a.name) && /\.dmg$/i.test(a.name));
    const x64Dmg = usable.find((a) => /\.dmg$/i.test(a.name));
    const zip = usable.find((a) => /\.zip$/i.test(a.name));
    return (isArm ? armDmg ?? x64Dmg ?? zip : x64Dmg ?? zip ?? armDmg) ?? null;
  }
  // Linux and everything else: AppImage first, then deb, then rpm.
  return (
    byPattern(/\.AppImage$/i) ??
    byPattern(/\.deb$/i) ??
    byPattern(/\.rpm$/i) ??
    null
  );
}

export function findChecksum(sumsText, fileName) {
  if (!sumsText || !fileName) return null;
  for (const line of sumsText.split(/\r?\n/)) {
    const match = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (match && match[2].trim() === fileName) return match[1].toLowerCase();
  }
  return null;
}

// ---------------------------------------------------------------------------
// Config + theme
// ---------------------------------------------------------------------------

export function configDir() {
  return join(homedir(), ".catlas");
}

export function cacheDir() {
  return process.env.CATLAS_LAUNCHER_CACHE || join(configDir(), "launcher-cache");
}

export function loadConfig(path = join(configDir(), "launcher.json")) {
  const defaults = { channel: "stable", theme: "auto" };
  let file = {};
  try {
    file = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    file = {};
  }
  const channel =
    process.env.CATLAS_UPDATE_CHANNEL === "beta" || file.channel === "beta" ? "beta" : "stable";
  return { ...defaults, ...file, channel };
}

export function saveConfig(patch, path = join(configDir(), "launcher.json")) {
  const dir = join(path, "..");
  mkdirSync(dir, { recursive: true });
  const merged = { ...loadConfig(path), ...patch };
  writeFileSync(path, `${JSON.stringify(merged, null, 2)}\n`);
  return merged;
}

/** Resolve ANSI styling: Catlas teal, deeper on light terminals. */
export function themeColors(theme, isTTY = Boolean(process.stdout.isTTY)) {
  const plain = { teal: (s) => s, bold: (s) => s, dim: (s) => s };
  if (!isTTY || process.env.NO_COLOR || theme === "none") return plain;
  let mode = theme;
  if (mode === "auto") {
    const bg = (process.env.COLORFGBG ?? "").split(";").pop() ?? "";
    mode = ["15", "7"].includes(bg) ? "light" : "dark";
  }
  const code = mode === "light" ? "36" : "96"; // deep teal vs bright Catlas teal
  return {
    teal: (s) => `\u001b[${code}m${s}\u001b[0m`,
    bold: (s) => `\u001b[1m${s}\u001b[0m`,
    dim: (s) => `\u001b[2m${s}\u001b[0m`,
  };
}

// ---------------------------------------------------------------------------
// GitHub release fetch + download
// ---------------------------------------------------------------------------

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { "user-agent": "catlas-launcher", accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${url}`);
  return res.json();
}

export async function fetchRelease(channel = "stable") {
  if (channel === "beta") {
    const list = await fetchJson(`https://api.github.com/repos/${REPO}/releases?per_page=20`);
    const candidates = (Array.isArray(list) ? list : []).filter((r) => !r.draft);
    candidates.sort((a, b) => compareVersions(b.tag_name, a.tag_name));
    if (!candidates.length) throw new Error("No published Catlas releases found yet.");
    return candidates[0];
  }
  return fetchJson(`https://api.github.com/repos/${REPO}/releases/latest`);
}

// Refuse runaway downloads: installers are far below this, so anything past
// the cap means a broken or hostile endpoint streaming until the disk fills.
export const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024;

export async function downloadFile(url, dest, onProgress, maxBytes = MAX_DOWNLOAD_BYTES) {
  const res = await fetch(url, { redirect: "follow", headers: { "user-agent": "catlas-launcher" } });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get("content-length") ?? 0);
  if (total > maxBytes) {
    throw new Error(`Download of ${total} bytes exceeds the ${maxBytes} byte limit; refusing to continue.`);
  }
  let seen = 0;
  const counter = new Readable({
    read() {},
  });
  // fetch bodies are web ReadableStreams, not Node streams: convert first.
  const stream = Readable.fromWeb(res.body);
  stream.on("data", (chunk) => {
    seen += chunk.length;
    if (seen > maxBytes) {
      stream.destroy();
      counter.destroy(new Error(`Download exceeds the ${maxBytes} byte limit; aborting.`));
      return;
    }
    onProgress?.(seen, total);
    counter.push(chunk);
  });
  stream.on("error", (err) => counter.destroy(err));
  stream.on("end", () => counter.push(null));
  try {
    await pipeline(counter, createWriteStream(dest));
  } catch (err) {
    try { unlinkSync(dest); } catch { /* partial file may not exist */ }
    throw err;
  }
  return dest;
}

export function sha256OfFile(path) {
  const hash = createHash("sha256");
  hash.update(readFileSync(path));
  return hash.digest("hex");
}

async function fetchText(url) {
  const res = await fetch(url, { redirect: "follow", headers: { "user-agent": "catlas-launcher" } });
  if (!res.ok) return "";
  return res.text();
}

function openInstaller(file, platform = process.platform) {
  if (platform === "win32") {
    spawn(file, [], { detached: true, stdio: "ignore", shell: false }).unref();
    return "installer launched";
  }
  if (platform === "darwin") {
    spawn("open", [file], { detached: true, stdio: "ignore" }).unref();
    return "disk image opened — drag Catlas to Applications";
  }
  if (/\.AppImage$/i.test(file)) {
    chmodSync(file, 0o755);
    spawn(file, [], { detached: true, stdio: "ignore" }).unref();
    return "AppImage launched";
  }
  if (/\.deb$/i.test(file)) {
    return `install with:  sudo apt install ${JSON.stringify(file)}`;
  }
  return `open the downloaded file: ${file}`;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const out = { command: "check", channel: null, theme: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "check" || arg === "download" || arg === "open") out.command = arg;
    else if (arg === "--json") out.json = true;
    else if (arg === "--channel") out.channel = argv[++i];
    else if (arg.startsWith("--channel=")) out.channel = arg.slice("--channel=".length);
    else if (arg === "--theme") out.theme = argv[++i];
    else if (arg.startsWith("--theme=")) out.theme = arg.slice("--theme=".length);
    else if (arg === "--stable") out.channel = "stable";
    else if (arg === "--beta") out.channel = "beta";
    else if (arg === "--help" || arg === "-h") out.command = "help";
  }
  return out;
}

const HELP = `Catlas Launcher

Usage:
  node cli.mjs [check|download|open] [--channel stable|beta] [--theme auto|light|dark|none] [--json]

Commands:
  check     Show the release this machine would install (default)
  download  Download it into ${"~/.catlas/launcher-cache"} (verifies SHA256SUMS)
  open      Download, verify, then open the installer / AppImage

Config: ~/.catlas/launcher.json { "channel": "stable|beta", "theme": "auto|light|dark|none" }
Env: CATLAS_UPDATE_CHANNEL, CATLAS_LAUNCHER_CACHE, NO_COLOR
Releases: ${RELEASES_URL}
`;

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.command === "help") {
    process.stdout.write(HELP);
    return;
  }
  const config = loadConfig();
  const channel = args.channel === "beta" || args.channel === "stable" ? args.channel : config.channel;
  const theme = args.theme ?? config.theme ?? "auto";
  const colors = themeColors(theme);
  const platform = process.platform;
  const arch = process.arch;

  const release = await fetchRelease(channel);
  const asset = pickAsset(release.assets ?? [], platform, arch);
  const version = String(release.tag_name ?? "").replace(/^v/, "");

  if (args.command === "check") {
    if (args.json) {
      process.stdout.write(`${JSON.stringify({ version, channel, platform, arch, asset: asset?.name ?? null, url: asset?.browser_download_url ?? null }, null, 2)}\n`);
      return;
    }
    process.stdout.write(
      `${colors.bold(colors.teal("Catlas"))} ${version}  ${colors.dim(`(${channel} channel, ${platform}/${arch})`)}\n`,
    );
    if (asset) {
      process.stdout.write(`  download:  ${asset.name}\n  ${colors.dim(asset.browser_download_url)}\n`);
      process.stdout.write(`  Run "${colors.teal("open")}" to download and launch the installer.\n`);
    } else {
      process.stdout.write(`  No installer asset for ${platform}/${arch} in this release.\n  Browse all downloads: ${RELEASES_URL}/tag/${release.tag_name}\n`);
    }
    return;
  }

  if (!asset) throw new Error(`No Catlas installer asset for ${platform}/${arch} in ${release.tag_name}.`);
  const dir = cacheDir();
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, asset.name);

  if (!existsSync(dest) || Number(asset.size ?? 0) !== statSync(dest).size) {
    process.stdout.write(`${colors.teal("Downloading")} Catlas ${version} — ${asset.name}\n`);
    await downloadFile(asset.browser_download_url, dest, (seen, total) => {
      if (total > 0) {
        const pct = Math.min(100, Math.round((seen / total) * 100));
        process.stdout.write(`\r  ${pct}%  `);
      }
    });
    process.stdout.write("\n");
  } else {
    process.stdout.write(`Already downloaded: ${colors.dim(dest)}\n`);
  }

  // Verify against the release SHA256SUMS. Fail closed: without a published
  // checksum for this asset, never download-and-open an unverified installer.
  const sumsAsset = (release.assets ?? []).find((a) => /^SHA256SUMS/i.test(a.name ?? ""));
  const expected = sumsAsset
    ? findChecksum(await fetchText(sumsAsset.browser_download_url), asset.name)
    : null;
  if (!expected) {
    throw new Error(`No SHA-256 checksum published for ${asset.name}; refusing to open an unverified installer.`);
  }
  const actual = sha256OfFile(dest);
  if (actual !== expected) {
    throw new Error(`Checksum mismatch for ${asset.name} (expected ${expected}, got ${actual}). Delete ${dest} and retry.`);
  }
  process.stdout.write(`${colors.teal("Verified")} SHA-256 checksum.\n`);

  if (args.command === "download") {
    process.stdout.write(`Saved to ${colors.dim(dest)}\n`);
    return;
  }
  process.stdout.write(`${colors.teal("Next:")} ${openInstaller(dest, platform)}\n`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main().catch((error) => {
    process.stderr.write(`catlas-launcher: ${error instanceof Error ? error.message : String(error)}\n`);
    process.stderr.write(`All downloads: ${RELEASES_URL}\n`);
    process.exitCode = 1;
  });
}
