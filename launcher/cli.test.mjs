import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { compareVersions, findChecksum, parseArgs, pickAsset } from "./cli.mjs";

const asset = (name) => ({ name, browser_download_url: `https://example.test/${name}`, size: 1 });

describe("compareVersions", () => {
  it("orders numeric releases", () => {
    assert.equal(compareVersions("0.2.0", "0.1.9"), 1);
    assert.equal(compareVersions("0.1.0", "0.1.0"), 0);
    assert.equal(compareVersions("v1.0.0", "0.9.9"), 1);
  });
  it("sorts prereleases before their release", () => {
    assert.equal(compareVersions("0.2.0-beta.1", "0.2.0"), -1);
    assert.equal(compareVersions("0.2.0-beta.2", "0.2.0-beta.1"), 1);
  });
});

describe("pickAsset", () => {
  const win = [
    asset("Catlas-Portable-0.1.0-x64.exe"),
    asset("Catlas-Setup-0.1.0-x64.exe"),
    asset("Catlas-Setup-0.1.0-x64.exe.blockmap"),
    asset("latest.yml"),
  ];
  it("prefers the Windows setup installer and ignores blockmaps/yml", () => {
    assert.equal(pickAsset(win, "win32", "x64").name, "Catlas-Setup-0.1.0-x64.exe");
  });
  it("falls back to the portable build when there is no setup", () => {
    const onlyPortable = [asset("Catlas-Portable-0.1.0-x64.exe")];
    assert.equal(pickAsset(onlyPortable, "win32", "x64").name, "Catlas-Portable-0.1.0-x64.exe");
  });
  it("picks AppImage on Linux", () => {
    const assets = [asset("Catlas-0.1.0-amd64.deb"), asset("Catlas-0.1.0-x86_64.AppImage")];
    assert.equal(pickAsset(assets, "linux", "x64").name, "Catlas-0.1.0-x86_64.AppImage");
  });
  it("picks the dmg on macOS, arm64 first on Apple Silicon", () => {
    const assets = [
      asset("Catlas-0.1.0-mac-x64.dmg"),
      asset("Catlas-0.1.0-mac-arm64.dmg"),
      asset("Catlas-0.1.0-mac-arm64.zip"),
    ];
    assert.equal(pickAsset(assets, "darwin", "arm64").name, "Catlas-0.1.0-mac-arm64.dmg");
    assert.equal(pickAsset(assets, "darwin", "x64").name, "Catlas-0.1.0-mac-x64.dmg");
  });
  it("returns null when nothing matches", () => {
    assert.equal(pickAsset([asset("SHA256SUMS.txt")], "win32", "x64"), null);
  });
});

describe("findChecksum", () => {
  it("extracts the line for a file", () => {
    const sums = `${"a".repeat(64)}  Catlas Setup 0.1.0.exe\n${"b".repeat(64)}  other.dmg\n`;
    assert.equal(findChecksum(sums, "Catlas Setup 0.1.0.exe"), "a".repeat(64));
    assert.equal(findChecksum(sums, "missing.exe"), null);
  });
});

describe("parseArgs", () => {
  it("parses command and flags", () => {
    assert.deepEqual(parseArgs(["open", "--beta", "--theme=light"]), {
      command: "open",
      channel: "beta",
      theme: "light",
      json: false,
    });
    assert.equal(parseArgs([]).command, "check");
  });
});
