import { describe, expect, it } from "vitest";

import {
  clampInspectorWidth,
  clampSidebarWidth,
  DEFAULT_WORKSPACE_LAYOUT,
  readWorkspaceLayout,
  workspaceLayoutStorageKey,
  writeWorkspaceLayout,
} from "./workspaceLayout";

describe("workspace layout persistence", () => {
  it("scopes remembered layout per project", () => {
    expect(workspaceLayoutStorageKey("p1")).not.toBe(workspaceLayoutStorageKey("p2"));
    expect(workspaceLayoutStorageKey(null)).toBe("code-atlas-layout:global");
  });

  it("falls back to defaults for missing or malformed storage", () => {
    expect(readWorkspaceLayout("missing")).toEqual(DEFAULT_WORKSPACE_LAYOUT);
    window.localStorage.setItem("bad", "{not json");
    expect(readWorkspaceLayout("bad")).toEqual(DEFAULT_WORKSPACE_LAYOUT);
  });

  it("clamps widths and restores collapsed flags + widths", () => {
    expect(clampSidebarWidth(1)).toBe(200);
    expect(clampSidebarWidth(9999)).toBe(440);
    expect(clampInspectorWidth(1)).toBe(280);
    expect(clampInspectorWidth(9999)).toBe(560);

    const prefs = {
      sidebarWidth: 326,
      inspectorWidth: 420,
      sidebarCollapsed: true,
      inspectorCollapsed: true,
    };
    writeWorkspaceLayout("key", prefs);
    expect(readWorkspaceLayout("key")).toEqual(prefs);
  });
});
