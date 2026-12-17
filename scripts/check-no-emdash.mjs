/**
 * Fail if an em dash (U+2014) appears in any tracked text file.
 * Convention: use commas, colons, or hyphens instead.
 * Generated npm lockfiles are excluded (registry metadata), as are binary
 * assets (they do not match the text extensions below).
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const DASH = String.fromCharCode(0x2014);
const TEXT_EXT = /\.(md|py|ts|tsx|js|mjs|cjs|json|yml|yaml|html|css|txt|bat|ps1|sh)$/i;
const files = execSync("git ls-files", { encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .filter((f) => TEXT_EXT.test(f) && !f.endsWith("package-lock.json"));

let bad = false;
for (const f of files) {
  let lines;
  try {
    lines = readFileSync(f, "utf8").split("\n");
  } catch {
    continue;
  }
  lines.forEach((line, i) => {
    if (line.includes(DASH)) {
      console.error(`${f}:${i + 1}: em dash found`);
      bad = true;
    }
  });
}
if (bad) process.exit(1);
console.log(`No em dashes in ${files.length} tracked text files.`);
