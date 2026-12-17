import { readSavedViews, savedViewsStorageKey, writeSavedViews, type SavedGraphView } from "./GraphCanvas";

// This test only exercises the pure persistence helpers re-exported by
// GraphCanvas; rendering tests live in GraphCanvas.test.ts.
import { describe, expect, it } from "vitest";

describe("saved graph views", () => {
  it("stores snapshots per project", () => {
    const key = savedViewsStorageKey("project-a");
    const view: SavedGraphView = {
      id: "v1",
      name: "View 1",
      view: "architecture",
      depth: 2,
      hiddenEdgeTypes: ["CONTAINS"],
      dimmedOpacity: 0.45,
      focusHopDepth: 2,
      linkDirectionFilter: "mutual",
      linkTypeFilter: "CALLS",
      showMinimap: false,
      edgeLabelMode: "always",
    };
    writeSavedViews(key, [view]);
    expect(readSavedViews(key)).toEqual([view]);
    expect(readSavedViews(savedViewsStorageKey("project-b"))).toEqual([]);
  });
});
