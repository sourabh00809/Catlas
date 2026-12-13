import { describe, expect, it } from "vitest";

import {
  confidenceLabel,
  edgeTypeLabel,
  formatNumber,
  formatPercent,
  lineLabel,
  projectStatusTone,
  shortPath,
  titleCase,
} from "./format";

describe("format helpers", () => {
  it("formats numbers compactly and handles missing values", () => {
    expect(formatNumber(null)).toBe("—");
    expect(formatNumber(999)).toBe("999");
    expect(formatNumber(1500)).toBe("1.5k");
    expect(formatNumber(15000)).toBe("15k");
    expect(formatNumber(1_500_000)).toBe("1.5M");
  });

  it("formats percentages and confidence labels", () => {
    expect(formatPercent(0.732)).toBe("73%");
    expect(formatPercent(undefined)).toBe("—");
    expect(confidenceLabel(0.96)).toBe("verified");
    expect(confidenceLabel(0.85)).toBe("likely");
    expect(confidenceLabel(0.4)).toBe("inferred");
    expect(confidenceLabel(null)).toBe("unknown");
  });

  it("humanises edge types and identifiers", () => {
    expect(edgeTypeLabel("READS_FROM")).toBe("reads from");
    expect(edgeTypeLabel("CALLS")).toBe("calls");
    expect(edgeTypeLabel("TRIGGERS")).toBe("triggers");
    expect(titleCase("use_task-store")).toBe("Use Task Store");
  });

  it("shortens absolute paths and builds line labels", () => {
    expect(shortPath("C:\\projects\\code-atlas\\examples\\taskflow\\main.py", 2)).toBe(
      "…/taskflow/main.py",
    );
    expect(shortPath("src/app.ts", 3)).toBe("src/app.ts");
    expect(shortPath(null)).toBe("");
    expect(lineLabel("backend/app/api/routes.py", 13)).toBe("…/app/api/routes.py:13");
  });

  it("maps project statuses to tones", () => {
    expect(projectStatusTone("ready")).toBe("success");
    expect(projectStatusTone("scanning")).toBe("warning");
    expect(projectStatusTone("error")).toBe("danger");
    expect(projectStatusTone("created")).toBe("muted");
  });
});
