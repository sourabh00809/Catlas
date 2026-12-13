import { clamp, safeStorageGet, safeStorageSet } from "./utils";

export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 440;
export const SIDEBAR_DEFAULT_WIDTH = 278;
export const SIDEBAR_COLLAPSED_WIDTH = 40;

export const INSPECTOR_MIN_WIDTH = 280;
export const INSPECTOR_MAX_WIDTH = 560;
export const INSPECTOR_DEFAULT_WIDTH = 340;
export const INSPECTOR_COLLAPSED_WIDTH = 40;

export const WORKSPACE_LAYOUT_STORAGE_PREFIX = "code-atlas-layout";

export interface WorkspaceLayoutPrefs {
  sidebarWidth: number;
  inspectorWidth: number;
  sidebarCollapsed: boolean;
  inspectorCollapsed: boolean;
}

export const DEFAULT_WORKSPACE_LAYOUT: WorkspaceLayoutPrefs = {
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  inspectorWidth: INSPECTOR_DEFAULT_WIDTH,
  sidebarCollapsed: false,
  inspectorCollapsed: false,
};

export function workspaceLayoutStorageKey(projectId: string | null): string {
  return `${WORKSPACE_LAYOUT_STORAGE_PREFIX}:${projectId ?? "global"}`;
}

export function clampSidebarWidth(width: number): number {
  return Math.round(clamp(width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH));
}

export function clampInspectorWidth(width: number): number {
  return Math.round(clamp(width, INSPECTOR_MIN_WIDTH, INSPECTOR_MAX_WIDTH));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function readWorkspaceLayout(key: string): WorkspaceLayoutPrefs {
  const raw = safeStorageGet(key);
  if (!raw) return { ...DEFAULT_WORKSPACE_LAYOUT };
  try {
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayoutPrefs>;
    return {
      sidebarWidth: clampSidebarWidth(num(parsed.sidebarWidth, DEFAULT_WORKSPACE_LAYOUT.sidebarWidth)),
      inspectorWidth: clampInspectorWidth(num(parsed.inspectorWidth, DEFAULT_WORKSPACE_LAYOUT.inspectorWidth)),
      sidebarCollapsed: bool(parsed.sidebarCollapsed, DEFAULT_WORKSPACE_LAYOUT.sidebarCollapsed),
      inspectorCollapsed: bool(parsed.inspectorCollapsed, DEFAULT_WORKSPACE_LAYOUT.inspectorCollapsed),
    };
  } catch {
    return { ...DEFAULT_WORKSPACE_LAYOUT };
  }
}

export function writeWorkspaceLayout(key: string, prefs: WorkspaceLayoutPrefs): void {
  safeStorageSet(key, JSON.stringify(prefs));
}
