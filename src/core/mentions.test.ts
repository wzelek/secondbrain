import { describe, expect, it } from "vitest";
import { findMentionPositions, findUnlinkedMentions } from "./mentions.js";

describe("findMentionPositions", () => {
  it("finds case-insensitive whole-word matches", () => {
    expect(findMentionPositions("see NOTE here", "note")).toEqual([4]);
    expect(findMentionPositions("Note and note", "Note")).toEqual([0, 9]);
  });

  it("rejects substring matches inside longer words", () => {
    expect(findMentionPositions("Notebook and notes", "Note")).toEqual([]);
  });

  it("matches at string boundaries", () => {
    expect(findMentionPositions("Note", "Note")).toEqual([0]);
    expect(findMentionPositions("a Note", "Note")).toEqual([2]);
  });

  it("returns empty for empty needle", () => {
    expect(findMentionPositions("abc", "")).toEqual([]);
  });

  it("matches multi-word titles", () => {
    expect(findMentionPositions("my project plan", "project plan")).toEqual([3]);
  });
});

describe("findUnlinkedMentions", () => {
  const notes = new Map<string, string>([
    ["Alpha.md", "I am alpha"],
    ["Beta.md", "beta content"],
    ["Gamma.md", "gamma"],
    ["Reader.md", "Mentions Alpha and Beta but not Zebra"],
  ]);

  it("finds mentioned-but-unlinked notes", () => {
    const result = findUnlinkedMentions("Reader.md", notes.get("Reader.md")!, notes, new Set());
    const paths = result.map((m) => m.path);
    expect(paths).toContain("Alpha.md");
    expect(paths).toContain("Beta.md");
    expect(paths).not.toContain("Gamma.md"); // not mentioned
    expect(paths).not.toContain("Reader.md"); // self excluded
  });

  it("excludes notes that are already linked", () => {
    const result = findUnlinkedMentions(
      "Reader.md",
      notes.get("Reader.md")!,
      notes,
      new Set(["Alpha.md"]),
    );
    const paths = result.map((m) => m.path);
    expect(paths).not.toContain("Alpha.md"); // linked → not unlinked
    expect(paths).toContain("Beta.md");
  });

  it("includes a context snippet", () => {
    const result = findUnlinkedMentions("Reader.md", notes.get("Reader.md")!, notes, new Set());
    const alpha = result.find((m) => m.path === "Alpha.md");
    expect(alpha?.snippet).toContain("Alpha");
  });

  it("ignores frontmatter when scanning", () => {
    const withFm = new Map([
      ["A.md", "content"],
      ["B.md", "---\ntitle: B\n---\nbody mentions A"],
    ]);
    const result = findUnlinkedMentions("B.md", withFm.get("B.md")!, withFm, new Set());
    // "A" appears in the body; frontmatter title shouldn't create a false A mention.
    expect(result.map((m) => m.path)).toContain("A.md");
  });

  it("matches titles adjacent to punctuation (word boundaries)", () => {
    const ns = new Map([
      ["Cat.md", "x"],
      ["Target.md", "I see cat-like behavior and Cat here"],
    ]);
    const result = findUnlinkedMentions("Target.md", ns.get("Target.md")!, ns, new Set());
    // "cat" in "cat-like" is followed by '-' (a non-word char) → boundary ok.
    expect(result.map((m) => m.path)).toContain("Cat.md");
  });

  it("does not match inside a longer word", () => {
    const ns = new Map([
      ["Cat.md", "x"],
      ["Target.md", "the category is vague"], // "cat" inside "category"
    ]);
    const result = findUnlinkedMentions("Target.md", ns.get("Target.md")!, ns, new Set());
    expect(result.map((m) => m.path)).not.toContain("Cat.md");
  });

  it("ranks most-mentioned first", () => {
    const ns = new Map([
      ["Once.md", "x"],
      ["Twice.md", "x"],
      ["Src.md", "Twice twice once"],
    ]);
    const result = findUnlinkedMentions("Src.md", ns.get("Src.md")!, ns, new Set());
    expect(result[0].path).toBe("Twice.md");
  });
});
