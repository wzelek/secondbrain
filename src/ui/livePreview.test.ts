import { describe, expect, it } from "vitest";
import { computeLivePreview } from "./livePreview.js";

describe("computeLivePreview", () => {
  it("marks wikilinks with absolute offsets", () => {
    const doc = "see [[Note]] here";
    const d = computeLivePreview(doc);
    expect(d.marks).toEqual([[4, 12, "sb-live-wikilink"]]);
  });

  it("marks embeds separately", () => {
    const doc = "![[img.png]]";
    const d = computeLivePreview(doc);
    expect(d.marks).toEqual([[0, 12, "sb-live-embed"]]);
  });

  it("marks broken links when a resolver says unresolved", () => {
    const doc = "[[Real]] and [[Ghost]]";
    const d = computeLivePreview(doc, (t) => t === "Real");
    expect(d.marks).toEqual([
      [0, 8, "sb-live-wikilink"],
      [13, 22, "sb-live-wikilink sb-live-wikilink-broken"],
    ]);
  });

  it("does not add broken class for embeds", () => {
    const doc = "![[img.png]]";
    const d = computeLivePreview(doc, () => false);
    expect(d.marks[0][2]).toBe("sb-live-embed");
  });

  it("adds heading line classes", () => {
    const doc = "# Title\nbody\n## Sub";
    const d = computeLivePreview(doc);
    expect(d.lines).toEqual([
      [0, "sb-live-h1"],
      [2, "sb-live-h2"],
    ]);
  });

  it("marks task lines", () => {
    const doc = "- [ ] todo\n- done\n1. [x] done too";
    const d = computeLivePreview(doc);
    expect(d.lines).toEqual([
      [0, "sb-live-task"],
      [2, "sb-live-task"],
    ]);
  });

  it("skips frontmatter in line numbers and offsets", () => {
    const doc = "---\ntitle: x\n---\n# Head\n[[Link]]";
    const d = computeLivePreview(doc);
    // Frontmatter = 3 lines; "# Head" is line 3 (0-based), "[[Link]]" line 4.
    expect(d.lines).toContainEqual([3, "sb-live-h1"]);
    const linkMark = d.marks.find((m) => m[2] === "sb-live-wikilink");
    expect(linkMark).toBeDefined();
    expect(doc.slice(linkMark![0], linkMark![1])).toBe("[[Link]]");
  });

  it("handles empty document", () => {
    const d = computeLivePreview("");
    expect(d.marks).toEqual([]);
    expect(d.lines).toEqual([]);
  });

  it("handles CRLF input", () => {
    const d = computeLivePreview("# Head\r\n[[Link]]");
    const linkMark = d.marks.find((m) => m[2] === "sb-live-wikilink");
    expect(linkMark).toBeDefined();
  });

  it("does not mark links inside code fences", () => {
    const doc = "```\n[[Code]]\n```\n[[Real]]";
    const d = computeLivePreview(doc);
    expect(d.marks).toHaveLength(1);
    expect(doc.slice(d.marks[0][0], d.marks[0][1])).toBe("[[Real]]");
  });
});
