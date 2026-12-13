import {
  Boxes,
  Braces,
  Component,
  Database,
  FileCode2,
  Folder,
  FolderTree,
  FunctionSquare,
  Globe,
  Library,
  ListTree,
  Network,
  Route,
  TestTube2,
  Variable,
  Waypoints,
  type LucideIcon,
} from "lucide-react";

export interface NodeVisual {
  icon: LucideIcon;
  color: string;
  label: string;
  width: number;
  height: number;
  /** Shape-coded icon tile so types remain distinct without relying on hue. */
  iconRadius: string;
}

const DEFAULT_VISUAL: NodeVisual = {
  icon: Braces,
  color: "#8F8F8F",
  label: "symbol",
  width: 222,
  height: 72,
  iconRadius: "8px",
};

// A restrained palette: structural symbols use the Catlas teal accent, and
// colour is reserved for semantic categories (routes, APIs, data, tests).
const BLUE = "#2AD1C5";
const BLUE_SOFT = "#66E3DA";
const GREY = "#8F8F8F";
const GREY_LIGHT = "#AEAEAE";
const AMBER = "#D9A514";
const GREEN = "#3FBF74";
const TEAL = "#22B8A6";
const ORANGE = "#E8792E";

const VISUALS: Record<string, NodeVisual> = {
  Project: { icon: Boxes, color: BLUE, label: "project", width: 240, height: 78, iconRadius: "10px" },
  Directory: { icon: Folder, color: GREY, label: "folder", width: 214, height: 68, iconRadius: "8px" },
  File: { icon: FileCode2, color: GREY_LIGHT, label: "file", width: 230, height: 72, iconRadius: "8px" },
  Module: { icon: FolderTree, color: BLUE, label: "system", width: 238, height: 78, iconRadius: "10px" },
  Function: { icon: FunctionSquare, color: BLUE, label: "function", width: 230, height: 72, iconRadius: "9999px" },
  Method: { icon: Waypoints, color: BLUE_SOFT, label: "method", width: 230, height: 72, iconRadius: "9999px" },
  Class: { icon: Boxes, color: GREY_LIGHT, label: "class", width: 230, height: 72, iconRadius: "8px" },
  Interface: { icon: ListTree, color: GREY_LIGHT, label: "interface", width: 230, height: 72, iconRadius: "8px" },
  Variable: { icon: Variable, color: AMBER, label: "variable", width: 214, height: 66, iconRadius: "7px" },
  Component: { icon: Component, color: BLUE, label: "component", width: 230, height: 72, iconRadius: "9999px" },
  Route: { icon: Route, color: GREEN, label: "route", width: 238, height: 72, iconRadius: "9999px" },
  API: { icon: Globe, color: ORANGE, label: "external api", width: 238, height: 72, iconRadius: "9px" },
  Database: { icon: Database, color: AMBER, label: "data store", width: 222, height: 72, iconRadius: "8px" },
  Library: { icon: Library, color: GREY, label: "library", width: 206, height: 64, iconRadius: "7px" },
  Test: { icon: TestTube2, color: TEAL, label: "test", width: 226, height: 70, iconRadius: "9999px" },
  ExternalService: { icon: Network, color: ORANGE, label: "external", width: 230, height: 70, iconRadius: "9999px" },
};

export function nodeVisual(type: string): NodeVisual {
  return VISUALS[type] ?? DEFAULT_VISUAL;
}

export interface EdgeVisual {
  color: string;
  dashed: boolean;
  dashArray?: string;
  showLabel: boolean;
  width: number;
  arrowSize: number;
  animated?: boolean;
}

// Each relationship family gets a different stroke pattern *and* width. Colour
// alone was too weak: CALLS and IMPORTS were nearly the same blue, and dotted
// hierarchy lines looked like the canvas dot grid.
const EDGE_VISUALS: Record<string, EdgeVisual> = {
  CONTAINS: { color: "#8A8A8A", dashed: true, dashArray: "6 4", showLabel: false, width: 1.2, arrowSize: 8 },
  IMPORTS: { color: "#3B82F6", dashed: true, dashArray: "10 5", showLabel: true, width: 1.8, arrowSize: 10 },
  CALLS: { color: "#0891B2", dashed: false, showLabel: true, width: 2.2, arrowSize: 12, animated: true },
  RETURNS_TO: { color: "#10B981", dashed: true, dashArray: "10 5", showLabel: false, width: 1.7, arrowSize: 10 },
  PASSES_DATA_TO: { color: "#14B8A6", dashed: true, dashArray: "2 4", showLabel: false, width: 1.7, arrowSize: 10 },
  READS_FROM: { color: "#22C55E", dashed: false, showLabel: true, width: 1.8, arrowSize: 11 },
  WRITES_TO: { color: "#F59E0B", dashed: false, showLabel: true, width: 1.8, arrowSize: 11 },
  EXTENDS: { color: "#8A8A8A", dashed: true, dashArray: "12 4", showLabel: true, width: 1.7, arrowSize: 10 },
  IMPLEMENTS: { color: "#B0B0B0", dashed: true, dashArray: "6 3 1 3", showLabel: true, width: 1.7, arrowSize: 10 },
  USES: { color: "#6366F1", dashed: true, dashArray: "1 4", showLabel: false, width: 1.4, arrowSize: 9 },
  TRIGGERS: { color: "#F97316", dashed: false, showLabel: true, width: 1.9, arrowSize: 11, animated: true },
  HANDLES: { color: "#2563EB", dashed: false, showLabel: true, width: 1.9, arrowSize: 11 },
  TESTS: { color: "#2DD4BF", dashed: true, dashArray: "6 3 1 3", showLabel: true, width: 1.7, arrowSize: 10 },
  REQUESTS: { color: "#F97316", dashed: false, showLabel: true, width: 1.9, arrowSize: 11, animated: true },
};

/**
 * Alt+letter toggle for each relation type (top-right legend chips).
 * Letters are mnemonic first/distinctive letters of the legend label and are
 * unique across known types. Unknown types fall back to their first unused
 * label letter.
 */
export const EDGE_TYPE_SHORTCUTS: Record<string, string> = {
  CALLS: "C",
  CONTAINS: "O",
  IMPORTS: "I",
  IMPLEMENTS: "L",
  EXTENDS: "E",
  READS_FROM: "R",
  RETURNS_TO: "S",
  WRITES_TO: "W",
  PASSES_DATA_TO: "P",
  USES: "U",
  TRIGGERS: "G",
  HANDLES: "H",
  TESTS: "T",
  REQUESTS: "Q",
};

const USED_EDGE_SHORTCUT_LETTERS = new Set(Object.values(EDGE_TYPE_SHORTCUTS));

export function edgeTypeShortcut(type: string): string | null {
  const known = EDGE_TYPE_SHORTCUTS[type];
  if (known) return known;
  const label = type.replace(/[_-]+/g, " ").trim();
  for (const character of label) {
    const letter = character.toUpperCase();
    if (/^[A-Z]$/.test(letter) && !USED_EDGE_SHORTCUT_LETTERS.has(letter)) return letter;
  }
  return null;
}

export function edgeVisual(type: string): EdgeVisual {
  return (
    EDGE_VISUALS[type] ?? {
      color: "#6B7280",
      dashed: true,
      dashArray: "4 4",
      showLabel: false,
      width: 1.5,
      arrowSize: 9,
    }
  );
}

export const VIEW_OPTIONS = [
  { id: "overview", label: "Overview", hint: "Inferred systems and how they relate", direction: "TB" as const },
  { id: "architecture", label: "Architecture", hint: "Systems, folders and module dependencies", direction: "TB" as const },
  { id: "files", label: "Files", hint: "Folder tree and analyzed files", direction: "LR" as const },
  { id: "callgraph", label: "Call graph", hint: "Statically resolved calls", direction: "LR" as const },
  { id: "dataflow", label: "Data flow", hint: "Arguments, returns and data stores", direction: "LR" as const },
  { id: "dependencies", label: "Dependencies", hint: "Imports between files and packages", direction: "LR" as const },
  { id: "execution", label: "Execution path", hint: "Static route-to-data walk (not a runtime trace)", direction: "LR" as const },
  { id: "impact", label: "Impact", hint: "Reverse references to a focused element", direction: "LR" as const },
] as const;
