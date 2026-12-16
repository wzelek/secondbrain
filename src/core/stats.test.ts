import { describe, expect, it } from "vitest";
import { computeStats, countWords, extractOutline, visibleText } from "./stats.js";

describe("countWords", () => {
  it("counts latin words", () => {
    expect(countWords("hello world")).toBe(2);
    expect(countWords("one,two;three!")).toBe(3);
  });

  it("counts each CJK character as a word", () => {
    expect(countWords("知识")).toBe(2);
    expect(countWords("笔记应用")).toBe(4);
    expect(countWords("hello 知识")).toBe(3);
  });

  it("keeps hyphenated and apostrophed words together", () => {
    expect(countWords("well-known don't")).toBe(2);
  });

  it("counts empty text as zero", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("   \n ")).toBe(0);
  });
});

describe("visibleText", () => {
  it("strips frontmatter", () => {
    const text = visibleText("---\ntitle: x\n---\nbody");
    expect(text).not.toContain("title");
    expect(text).toContain("body");
  });

  it("strips code fences", () => {
    const text = visibleText("before\n```\ncode here\n```\nafter");
    expect(text).not.toContain("code here");
    expect(text).toContain("before");
    expect(text).toContain("after");
  });

  it("reduces wikilinks to display text", () => {
    expect(visibleText("[[Note|display]]")).toContain("display");
    expect(visibleText("[[Note]]")).toContain("Note");
  });

  it("reduces markdown links to text", () => {
    expect(visibleText("[text](https://example.com)")).toContain("text");
  });

  it("strips heading and list markers", () => {
    const text = visibleText("# Heading\n- item\n1. ordered");
    expect(text).toContain("Heading");
    expect(text).not.toContain("#");
    expect(text).not.toMatch(/^\s*-\s/m);
  });
});

describe("computeStats", () => {
  it("computes word and character counts", () => {
    const stats = computeStats("# Title\n\nHello world content.");
    expect(stats.words).toBeGreaterThanOrEqual(3); // Title + Hello world content
    expect(stats.characters).toBeGreaterThan(0);
    expect(stats.lines).toBe(3);
    expect(stats.readingMinutes).toBeGreaterThanOrEqual(1);
  });

  it("ignores frontmatter in counts", () => {
    const withFm = computeStats("---\nlong: metadata\nhere\n---\nshort");
    const withoutFm = computeStats("short");
    expect(withFm.words).toBe(withoutFm.words);
  });
});

describe("extractOutline", () => {
  it("lists headings with levels", () => {
    const outline = extractOutline("# A\n## B\n### C");
    expect(outline.map((h) => h.level)).toEqual([1, 2, 3]);
    expect(outline.map((h) => h.text)).toEqual(["A", "B", "C"]);
  });

  it("skips headings inside code", () => {
    const outline = extractOutline("# real\n```\n# fake\n```");
    expect(outline).toHaveLength(1);
  });

  it("ignores frontmatter", () => {
    const outline = extractOutline("---\n# not a heading: x\n---\n# real");
    expect(outline.map((h) => h.text)).toEqual(["real"]);
  });
});
