import { describe, expect, it } from "vitest";

import {
  highlightCode,
  highlightLines,
  languageFromPath,
  splitHighlightedLines,
} from "./highlight";

describe("languageFromPath", () => {
  it("maps common extensions and basenames to a grammar", () => {
    expect(languageFromPath("backend/app/api/routes.py")).toBe("python");
    expect(languageFromPath("frontend/src/components/Inspector.tsx")).toBe("typescript");
    expect(languageFromPath("src/main.go")).toBe("go");
    expect(languageFromPath("C:\\repo\\lib\\engine.rs")).toBe("rust");
    expect(languageFromPath("package.json")).toBe("json");
    expect(languageFromPath("Dockerfile")).toBe("dockerfile");
    expect(languageFromPath("docs/readme.md")).toBe("markdown");
  });

  it("prefers an explicit language and falls back to null when unknown", () => {
    expect(languageFromPath("script.weird", "python")).toBe("python");
    expect(languageFromPath("script.weird")).toBeNull();
    expect(languageFromPath(null)).toBeNull();
    expect(languageFromPath("Makefile")).toBe("bash");
  });
});

describe("highlightCode", () => {
  it("wraps tokens for known languages", () => {
    const html = highlightCode("def list_tasks():\n    return []", "python");
    expect(html).toContain("hljs-keyword");
    expect(html).toContain("list_tasks");
  });

  it("emits the token classes used by the GitHub light/dark palette", () => {
    const html = highlightCode(
      '// note\nconst answer: number = 42;\nfunction greet(name: string) { return "hi " + name; }',
      "typescript",
    );
    // Comments, keywords, numbers, entity/function titles and strings all get
    // their own class so the Primer token colours can be applied in both themes.
    for (const token of [
      "hljs-comment",
      "hljs-keyword",
      "hljs-number",
      "hljs-title",
      "hljs-string",
    ]) {
      expect(html).toContain(token);
    }
  });

  it("escapes markup when no grammar is available", () => {
    const html = highlightCode("<script>alert('x')</script>", null);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });
});

describe("splitHighlightedLines", () => {
  it("keeps one entry per source line and reopens token spans across lines", () => {
    const html = splitHighlightedLines(highlightCode('x = """a\nb\nc"""', "python"));
    expect(html).toHaveLength(3);
    // The opening quote token stays open across the newline; each line must
    // still close its own spans so the markup never leaks between rows.
    for (const line of html) {
      const opens = (line.match(/<span/g) ?? []).length;
      const closes = (line.match(/<\/span>/g) ?? []).length;
      expect(opens).toBe(closes);
    }
  });

  it("highlightLines preserves the original line count", () => {
    const lines = highlightLines("one\ntwo\nthree", null);
    expect(lines).toHaveLength(3);
    expect(lines.join("\n").replace(/<[^>]+>/g, "")).toBe("one\ntwo\nthree");
  });
});
