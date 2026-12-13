import { describe, expect, it } from "vitest";
import type { GraphNode } from "./types";
import { colorIconFor, languageIconColor, languageIconFor } from "./languageIcons";

function node(overrides: Partial<GraphNode> = {}): GraphNode {
  return {
    id: "n1",
    project_id: "p1",
    type: "File",
    name: "app.ts",
    qualified_name: "app.ts",
    parent_id: null,
    file_path: "app.ts",
    language: "typescript",
    start_line: null,
    end_line: null,
    start_column: null,
    end_column: null,
    properties: {},
    metadata: {},
    description: null,
    confidence: 1,
    origin: "static",
    ...overrides,
  };
}

describe("language icons", () => {
  it("resolves original full-colour logos for tools and languages", () => {
    expect(colorIconFor(node())?.src).toBeTruthy();
    expect(colorIconFor(node({ name: "app.py", file_path: "app.py", language: "python" }))?.src).toBeTruthy();
    expect(colorIconFor(node({ name: "lib.rs", file_path: "lib.rs", language: "rust" }))?.src).toBeTruthy();
    expect(colorIconFor(node({ name: "main.go", file_path: "main.go", language: "go" }))?.src).toBeTruthy();
    expect(colorIconFor(node({ name: "Dockerfile", file_path: "Dockerfile", language: null }))?.src).toBeTruthy();
    expect(colorIconFor(node({ name: "app.sqlite", file_path: "app.sqlite", language: null }))?.src).toBeTruthy();
  });

  it("uses an original logo for Less as well", () => {
    const less = node({ name: "styles.less", file_path: "styles.less", language: "less" });
    expect(colorIconFor(less)?.src).toBeTruthy();
    expect(languageIconFor(less)).not.toBeNull();
  });

  it("returns no brand glyph for unknown languages", () => {
    const unknown = node({ name: "notes.unknown", file_path: "notes.unknown", language: "unknown" });
    expect(colorIconFor(unknown)).toBeNull();
    expect(languageIconFor(unknown)).toBeNull();
  });

  it("marks the official black/white logos as theme-adaptive", () => {
    const rust = node({ name: "lib.rs", file_path: "lib.rs", language: "rust" });
    const typescript = node({ name: "app.ts", file_path: "app.ts", language: "typescript" });
    expect(colorIconFor(rust)?.themeAdaptive).toBe(true);
    expect(colorIconFor(typescript)?.themeAdaptive).toBe(false);
  });

  it("keeps structural nodes on meaning-coded icons", () => {
    expect(colorIconFor(node({ type: "Directory" }))).toBeNull();
    expect(colorIconFor(node({ type: "Project" }))).toBeNull();
    expect(colorIconFor(node({ type: "Module" }))).toBeNull();
    expect(languageIconFor(node({ type: "Directory" }))).toBeNull();
  });

  it("renders original brand colour without luminance clamping", () => {
    expect(languageIconColor({ path: "p", hex: "F7DF1E", title: "JS" }, "#000")).toBe("#F7DF1E");
    expect(languageIconColor({ path: "p", hex: "#000000", title: "X" }, "#000")).toBe("#000000");
    expect(languageIconColor({ path: "p", hex: "nope", title: "X" }, "#fallback")).toBe("#fallback");
  });
});
