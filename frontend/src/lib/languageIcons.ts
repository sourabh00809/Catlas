import {
  siC,
  siClojure,
  siCplusplus,
  siCss,
  siDart,
  siDocker,
  siDotnet,
  siElixir,
  siGit,
  siGnubash,
  siGo,
  siGraphql,
  siHaskell,
  siHtml5,
  siJavascript,
  siJson,
  siJupyter,
  siKotlin,
  siLess,
  siLua,
  siMarkdown,
  siMysql,
  siOpenjdk,
  siPhp,
  siPostgresql,
  siPython,
  siReact,
  siRuby,
  siRust,
  siSass,
  siScala,
  siShell,
  siSvelte,
  siSwift,
  siSolidity,
  siSqlite,
  siToml,
  siTypescript,
  siVuedotjs,
  siXml,
  siYaml,
} from "simple-icons";

// Original full-colour logos (Devicon) for tools and languages. Simple Icons
// monochrome glyphs above remain the fallback for anything Devicon lacks.
import colorBash from "devicon/icons/bash/bash-original.svg";
import colorC from "devicon/icons/c/c-original.svg";
import colorClojure from "devicon/icons/clojure/clojure-original.svg";
import colorCpp from "devicon/icons/cplusplus/cplusplus-original.svg";
import colorCsharp from "devicon/icons/csharp/csharp-original.svg";
import colorCss from "devicon/icons/css3/css3-original.svg";
import colorDart from "devicon/icons/dart/dart-original.svg";
import colorDocker from "devicon/icons/docker/docker-original.svg";
import colorElixir from "devicon/icons/elixir/elixir-original.svg";
import colorGit from "devicon/icons/git/git-original.svg";
import colorGo from "devicon/icons/go/go-original.svg";
import colorGraphql from "devicon/icons/graphql/graphql-plain.svg";
import colorHaskell from "devicon/icons/haskell/haskell-original.svg";
import colorHtml from "devicon/icons/html5/html5-original.svg";
import colorJava from "devicon/icons/java/java-original.svg";
import colorJavascript from "devicon/icons/javascript/javascript-original.svg";
import colorJson from "devicon/icons/json/json-original.svg";
import colorJupyter from "devicon/icons/jupyter/jupyter-original.svg";
import colorKotlin from "devicon/icons/kotlin/kotlin-original.svg";
import colorLess from "devicon/icons/less/less-plain-wordmark.svg";
import colorLua from "devicon/icons/lua/lua-original.svg";
import colorMarkdown from "devicon/icons/markdown/markdown-original.svg";
import colorMysql from "devicon/icons/mysql/mysql-original.svg";
import colorPhp from "devicon/icons/php/php-original.svg";
import colorPostgresql from "devicon/icons/postgresql/postgresql-original.svg";
import colorPowershell from "devicon/icons/powershell/powershell-original.svg";
import colorPython from "devicon/icons/python/python-original.svg";
import colorReact from "devicon/icons/react/react-original.svg";
import colorRuby from "devicon/icons/ruby/ruby-original.svg";
import colorRust from "devicon/icons/rust/rust-original.svg";
import colorSass from "devicon/icons/sass/sass-original.svg";
import colorScala from "devicon/icons/scala/scala-original.svg";
import colorSolidity from "devicon/icons/solidity/solidity-original.svg";
import colorSqlite from "devicon/icons/sqlite/sqlite-original.svg";
import colorSvelte from "devicon/icons/svelte/svelte-original.svg";
import colorSwift from "devicon/icons/swift/swift-original.svg";
import colorToml from "devicon/icons/toml/toml-original.svg";
import colorTypescript from "devicon/icons/typescript/typescript-original.svg";
import colorVue from "devicon/icons/vuejs/vuejs-original.svg";
import colorXml from "devicon/icons/xml/xml-original.svg";
import colorYaml from "devicon/icons/yaml/yaml-original.svg";

import type { GraphNode } from "./types";

/** Minimal shape of a Simple Icons brand glyph. */
export interface LanguageIcon {
  path: string;
  hex: string;
  title: string;
}

/** A ready-to-render full-colour logo. */
export interface ColorIcon {
  src: string;
  title: string;
  /**
   * The official art is black/white. Callers invert it for the dark theme so the
   * logo stays legible without substituting an unofficial coloured variant.
   */
  themeAdaptive?: boolean;
}

const ICONS: Record<string, LanguageIcon> = {
  typescript: siTypescript,
  javascript: siJavascript,
  react: siReact,
  python: siPython,
  rust: siRust,
  go: siGo,
  c: siC,
  cpp: siCplusplus,
  csharp: siDotnet,
  java: siOpenjdk,
  kotlin: siKotlin,
  swift: siSwift,
  ruby: siRuby,
  php: siPhp,
  html: siHtml5,
  css: siCss,
  sass: siSass,
  less: siLess,
  json: siJson,
  markdown: siMarkdown,
  shell: siGnubash,
  powershell: siShell,
  mysql: siMysql,
  postgresql: siPostgresql,
  sql: siSqlite,
  vue: siVuedotjs,
  svelte: siSvelte,
  lua: siLua,
  dart: siDart,
  elixir: siElixir,
  haskell: siHaskell,
  clojure: siClojure,
  scala: siScala,
  solidity: siSolidity,
  yaml: siYaml,
  toml: siToml,
  graphql: siGraphql,
  jupyter: siJupyter,
  docker: siDocker,
  git: siGit,
  xml: siXml,
};

/** Original full-colour logos for languages/tools, keyed by icon key. */
const COLOR_ICONS: Record<string, string> = {

  typescript: colorTypescript,
  javascript: colorJavascript,
  react: colorReact,
  python: colorPython,
  rust: colorRust,
  go: colorGo,
  c: colorC,
  cpp: colorCpp,
  csharp: colorCsharp,
  java: colorJava,
  kotlin: colorKotlin,
  swift: colorSwift,
  ruby: colorRuby,
  php: colorPhp,
  html: colorHtml,
  css: colorCss,
  sass: colorSass,
  less: colorLess,
  json: colorJson,
  markdown: colorMarkdown,
  shell: colorBash,
  powershell: colorPowershell,
  mysql: colorMysql,
  postgresql: colorPostgresql,
  sql: colorSqlite,
  vue: colorVue,
  svelte: colorSvelte,
  lua: colorLua,
  dart: colorDart,
  elixir: colorElixir,
  haskell: colorHaskell,
  clojure: colorClojure,
  scala: colorScala,
  solidity: colorSolidity,
  yaml: colorYaml,
  toml: colorToml,
  graphql: colorGraphql,
  jupyter: colorJupyter,
  docker: colorDocker,
  git: colorGit,
  xml: colorXml,
};

/**
 * Official logos whose artwork is black (or a black/white gradient). They are
 * real brand marks, not missing colour: invert them in the dark theme instead of
 * swapping in an unofficial recolour.
 */
const THEME_ADAPTIVE_COLOR_ICONS = new Set([
  "markdown",
  "rust",
  "solidity",
  "json",
]);

/** Language ids and file extensions resolve to the same brand icon. */
const ALIASES: Record<string, string> = {
  ts: "typescript",
  typescript: "typescript",
  tsx: "react",
  typescriptreact: "react",
  js: "javascript",
  javascript: "javascript",
  jsx: "react",
  javascriptreact: "react",
  mjs: "javascript",
  cjs: "javascript",
  node: "javascript",
  py: "python",
  pyi: "python",
  python: "python",
  rs: "rust",
  rust: "rust",
  go: "go",
  golang: "go",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  "c++": "cpp",
  cxx: "cpp",
  hh: "cpp",
  hpp: "cpp",
  hxx: "cpp",
  cs: "csharp",
  csharp: "csharp",
  "c#": "csharp",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  kotlin: "kotlin",
  swift: "swift",
  rb: "ruby",
  ruby: "ruby",
  php: "php",
  html: "html",
  htm: "html",
  css: "css",
  scss: "sass",
  sass: "sass",
  less: "less",
  json: "json",
  jsonc: "json",
  json5: "json",
  md: "markdown",
  mdx: "markdown",
  markdown: "markdown",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  fish: "shell",
  shell: "shell",
  shellscript: "shell",
  ps1: "powershell",
  powershell: "powershell",
  mysql: "mysql",
  psql: "postgresql",
  postgres: "postgresql",
  postgresql: "postgresql",
  sqlite: "sql",
  sql: "sql",
  vue: "vue",
  svelte: "svelte",
  lua: "lua",
  dart: "dart",
  ex: "elixir",
  exs: "elixir",
  elixir: "elixir",
  hs: "haskell",
  haskell: "haskell",
  clj: "clojure",
  cljs: "clojure",
  clojure: "clojure",
  scala: "scala",
  sol: "solidity",
  solidity: "solidity",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  graphql: "graphql",
  gql: "graphql",
  ipynb: "jupyter",
  jupyter: "jupyter",
  docker: "docker",
  dockerfile: "docker",
  git: "git",
  gitignore: "git",
  xml: "xml",
};

/** Container/semantic nodes keep their meaning-coded Lucide icon. */
const SEMANTIC_TYPES = new Set([
  "Project",
  "Directory",
  "Module",
  "Route",
  "API",
  "Database",
  "Library",
  "ExternalService",
  "Input",
  "Output",
  "Event",
  "Condition",
  "Loop",
  "Error",
]);

function extensionOf(node: GraphNode): string {
  const display = node.properties?.display_extension;
  if (typeof display === "string" && display.trim()) {
    return display.trim().replace(/^\./, "").toLowerCase();
  }
  const path = node.file_path ?? node.name ?? "";
  const base = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (base === "dockerfile") return "dockerfile";
  if (base === ".gitignore" || base === "gitignore") return "gitignore";
  const dot = base.lastIndexOf(".");
  if (dot >= 0 && dot < base.length - 1) return base.slice(dot + 1);
  return "";
}

function iconKeyFor(node: GraphNode): string | null {
  if (SEMANTIC_TYPES.has(node.type)) return null;
  const language = (node.language ?? "").trim().toLowerCase();
  const key = ALIASES[language] ?? ALIASES[extensionOf(node)];
  return key ?? null;
}

/**
 * Resolve a node's language or file extension to the language/tool's own brand
 * glyph. Structural and semantic nodes deliberately return `null`.
 */
export function languageIconFor(node: GraphNode): LanguageIcon | null {
  const key = iconKeyFor(node);
  return key ? (ICONS[key] ?? null) : null;
}

/**
 * Resolve a node to its original full-colour logo when one ships for the
 * language or tool. Callers render `src` as an image; `languageIconFor`
 * monochrome glyphs remain the fallback.
 */
export function colorIconFor(node: GraphNode): ColorIcon | null {
  const key = iconKeyFor(node);
  if (!key || !COLOR_ICONS[key]) return null;
  return {
    src: COLOR_ICONS[key],
    title: ICONS[key]?.title ?? key,
    themeAdaptive: THEME_ADAPTIVE_COLOR_ICONS.has(key),
  };
}

/** Original brand colour, falling back when the value cannot be rendered. */
export function languageIconColor(icon: LanguageIcon, fallback: string): string {
  const hex = icon.hex.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(hex)) return fallback;
  return `#${hex}`;
}
