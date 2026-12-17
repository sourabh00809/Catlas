#!/usr/bin/env node
/**
 * Single source of truth for the Catlas version: the root VERSION file.
 *
 *   node scripts/sync-version.mjs           # stamp VERSION into every package
 *   node scripts/sync-version.mjs --check   # fail if any package disagrees
 *   node scripts/sync-version.mjs 0.2.0     # set a new version everywhere
 *
 * SemVer (https://semver.org): MAJOR.MINOR.PATCH with optional -prerelease.
 * Release tags are `v<VERSION>` (see docs/releases.md).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const versionFile = join(root, "VERSION");

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const explicit = args.find((a) => !a.startsWith("--"));

const semver = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
let version = explicit ?? readFileSync(versionFile, "utf8").trim();
if (!semver.test(version)) {
  console.error(`Invalid SemVer version: ${JSON.stringify(version)}`);
  process.exit(1);
}
if (explicit && !checkOnly) writeFileSync(versionFile, `${version}\n`);

const targets = [
  {
    file: "frontend/package.json",
    read: (text) => JSON.parse(text).version,
    write: (text) => {
      const pkg = JSON.parse(text);
      pkg.version = version;
      return `${JSON.stringify(pkg, null, 2)}\n`;
    },
  },
  {
    file: "desktop/package.json",
    read: (text) => JSON.parse(text).version,
    write: (text) => {
      const pkg = JSON.parse(text);
      pkg.version = version;
      return `${JSON.stringify(pkg, null, 2)}\n`;
    },
  },
  {
    file: "backend/app/__init__.py",
    read: (text) => text.match(/__version__\s*=\s*"([^"]+)"/)?.[1] ?? "",
    write: (text) => text.replace(/__version__\s*=\s*"[^"]+"/, `__version__ = "${version}"`),
  },
];

let drift = 0;
for (const target of targets) {
  const path = join(root, target.file);
  const text = readFileSync(path, "utf8");
  const current = target.read(text);
  if (current === version) continue;
  drift += 1;
  if (checkOnly) {
    console.error(`${target.file}: version ${current} != VERSION ${version}`);
  } else {
    writeFileSync(path, target.write(text));
    console.log(`${target.file}: ${current || "(unset)"} -> ${version}`);
  }
}

if (checkOnly && drift > 0) {
  console.error(`Version drift in ${drift} file(s). Run: node scripts/sync-version.mjs`);
  process.exit(1);
}
console.log(`Catlas version ${version} is consistent across ${targets.length} packages.`);
