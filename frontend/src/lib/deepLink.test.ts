import { describe, expect, it } from "vitest";

import { buildCatlasLink, parseCatlasLink } from "./deepLink";

describe("buildCatlasLink / parseCatlasLink", () => {
  it("round-trips an open link", () => {
    const link = buildCatlasLink({
      project: "D:\\work\\demo",
      projectId: "proj_abc123",
      view: "architecture",
      nodeId: "node-1",
      file: "src\\main.ts",
      line: 42,
    });
    const parsed = parseCatlasLink(link);
    expect(parsed).toEqual({
      action: "open",
      version: 1,
      project: "D:\\work\\demo",
      projectId: "proj_abc123",
      view: "architecture",
      nodeId: "node-1",
      file: "src/main.ts",
      line: 42,
    });
  });

  it("round-trips an analyze link and rejects IDE-scheme links", () => {
    const link = buildCatlasLink({ action: "analyze", project: "/home/u/demo" });
    const parsed = parseCatlasLink(link);
    expect(parsed?.action).toBe("analyze");
    expect(parsed?.project).toBe("/home/u/demo");
    expect(parseCatlasLink("vscode://catlas.catlas-lens/open?v=1&project=/x")).toBeNull();
  });

  it("rejects unknown versions, views, and traversal", () => {
    expect(parseCatlasLink("catlas://open?v=2&project=/x")).toBeNull();
    const badView = parseCatlasLink("catlas://open?v=1&view=nope&line=0");
    expect(badView?.view).toBeUndefined();
    expect(badView?.line).toBeUndefined();
    const traversal = parseCatlasLink("catlas://open?v=1&file=../secret.txt");
    expect(traversal?.file).toBeUndefined();
    expect(parseCatlasLink("https://example.com/open?v=1")).toBeNull();
    expect(parseCatlasLink("not a url")).toBeNull();
  });

  it("drops malformed node ids", () => {
    const parsed = parseCatlasLink("catlas://open?v=1&node=..%2Fetc&line=3.5");
    expect(parsed?.nodeId).toBeUndefined();
    expect(parsed?.line).toBeUndefined();
  });
});
