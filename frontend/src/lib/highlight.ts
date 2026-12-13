import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import dart from "highlight.js/lib/languages/dart";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import graphql from "highlight.js/lib/languages/graphql";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import less from "highlight.js/lib/languages/less";
import lua from "highlight.js/lib/languages/lua";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

const LANGUAGES: Record<string, Parameters<typeof hljs.registerLanguage>[1]> = {
  bash,
  c,
  cpp,
  csharp,
  css,
  dart,
  dockerfile,
  go,
  graphql,
  ini,
  java,
  javascript,
  json,
  kotlin,
  less,
  lua,
  markdown,
  php,
  powershell,
  python,
  ruby,
  rust,
  scss,
  sql,
  swift,
  typescript,
  xml,
  yaml,
};

const registered = new Set<string>();
for (const [name, definition] of Object.entries(LANGUAGES)) {
  hljs.registerLanguage(name, definition);
  registered.add(name);
}

/**
 * Language ids, file extensions and a few special basenames map onto a
 * highlight.js grammar. Unknown languages fall back to escaped plain text.
 */
const ALIASES: Record<string, string> = {
  typescript: "typescript",
  ts: "typescript",
  tsx: "typescript",
  javascript: "javascript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  node: "javascript",
  python: "python",
  py: "python",
  rust: "rust",
  rs: "rust",
  go: "go",
  java: "java",
  kotlin: "kotlin",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  ruby: "ruby",
  rb: "ruby",
  php: "php",
  c: "c",
  h: "c",
  cpp: "cpp",
  cxx: "cpp",
  cc: "cpp",
  hpp: "cpp",
  hh: "cpp",
  csharp: "csharp",
  cs: "csharp",
  "c#": "csharp",
  json: "json",
  jsonc: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "ini",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  bash: "bash",
  sh: "bash",
  zsh: "bash",
  shell: "bash",
  powershell: "powershell",
  ps1: "powershell",
  ps: "powershell",
  css: "css",
  scss: "scss",
  sass: "scss",
  less: "less",
  html: "xml",
  htm: "xml",
  xml: "xml",
  svg: "xml",
  vue: "xml",
  svelte: "xml",
  sql: "sql",
  mysql: "sql",
  postgresql: "sql",
  postgres: "sql",
  sqlite: "sql",
  markdown: "markdown",
  md: "markdown",
  mdx: "markdown",
  dockerfile: "dockerfile",
  docker: "dockerfile",
  graphql: "graphql",
  gql: "graphql",
  lua: "lua",
  dart: "dart",
};

const SPECIAL_BASENAMES: Record<string, string> = {
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  makefile: "bash",
  "cmakelists.txt": "bash",
  ".bashrc": "bash",
  ".zshrc": "bash",
  ".gitignore": "bash",
};

function normalize(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export function languageFromPath(
  path?: string | null,
  language?: string | null,
): string | null {
  const explicit = ALIASES[normalize(language)];
  if (explicit && registered.has(explicit)) return explicit;

  if (!path) return null;
  const base = path.split(/[\\/]/).pop() ?? "";
  const special = SPECIAL_BASENAMES[base.toLowerCase()];
  if (special && registered.has(special)) return special;

  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  const extension = base.slice(dot + 1).toLowerCase();
  const mapped = ALIASES[extension];
  return mapped && registered.has(mapped) ? mapped : null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Highlight a whole snippet to HTML (already escaped by highlight.js). */
export function highlightCode(code: string, language: string | null): string {
  if (!code) return "";
  if (!language || !registered.has(language)) return escapeHtml(code);
  try {
    return hljs.highlight(code, { language, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(code);
  }
}

/**
 * Split highlighted HTML into lines while keeping every open token span alive
 * across line breaks. This lets the source viewer put highlighted code beside
 * its own line-number gutter without breaking multi-line strings/comments.
 */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let current = "";
  let index = 0;
  while (index < html.length) {
    const char = html[index];
    if (char === "<") {
      const end = html.indexOf(">", index);
      if (end === -1) {
        current += html.slice(index);
        break;
      }
      const tag = html.slice(index, end + 1);
      if (tag.startsWith("</")) open.pop();
      else if (!tag.endsWith("/>")) open.push(tag);
      current += tag;
      index = end + 1;
    } else if (char === "\n") {
      current += "</span>".repeat(open.length);
      lines.push(current);
      current = open.join("");
      index += 1;
    } else {
      current += char;
      index += 1;
    }
  }
  lines.push(current);
  return lines;
}

/** Highlight a block and return one HTML string per source line. */
export function highlightLines(code: string, language: string | null): string[] {
  return splitHighlightedLines(highlightCode(code, language));
}
