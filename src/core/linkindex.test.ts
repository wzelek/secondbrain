import { describe, expect, it } from "vitest";
import { allBrokenLinks, buildLinkIndex, resolveLink } from "./linkindex.js";

describe("buildLinkIndex", () => {
  it("computes outgoing links and backlinks", () => {
    const notes = new Map([
      ["A.md", "Links to [[B]] and [[C]]."],
      ["B.md", "Links back to [[A]]."],
      ["C.md", "No links."],
    ]);
    const index = buildLinkIndex(notes);
    expect(index.notes.get("A.md")?.outgoing.map((l) => l.target)).toEqual(["B", "C"]);
    expect(index.notes.get("B.md")?.incoming).toContain("A.md");
    expect(index.notes.get("C.md")?.incoming).toEqual(["A.md"]);
    expect(index.notes.get("A.md")?.incoming).toEqual(["B.md"]);
  });

  it("resolves links with .md extension omitted", () => {
    const notes = new Map([
      ["A.md", "[[B]]"],
      ["B.md", ""],
    ]);
    const index = buildLinkIndex(notes);
    expect(index.notes.get("A.md")?.outgoing[0].resolved).toBe("B.md");
  });

  it("resolves exact paths", () => {
    const notes = new Map([
      ["A.md", "[[folder/B]]"],
      ["folder/B.md", ""],
    ]);
    const index = buildLinkIndex(notes);
    expect(index.notes.get("A.md")?.outgoing[0].resolved).toBe("folder/B.md");
  });

  it("resolves folder-relative links before ambiguous basenames", () => {
    const notes = new Map([
      ["folder/A.md", "[[B]]"],
      ["folder/B.md", ""],
      ["other/B.md", ""],
    ]);
    const index = buildLinkIndex(notes);
    // Step 2 of resolution tries the linking note's own folder first, so
    // folder/B.md wins over the equally-named other/B.md.
    expect(index.notes.get("folder/A.md")?.outgoing[0].resolved).toBe("folder/B.md");
  });

  it("picks shortest path among ambiguous basenames", () => {
    const notes = new Map([
      ["A.md", "[[Note]]"],
      ["very/deep/path/Note.md", ""],
      ["Note.md", ""],
    ]);
    const index = buildLinkIndex(notes);
    expect(index.notes.get("A.md")?.outgoing[0].resolved).toBe("Note.md");
  });

  it("marks unresolvable links as broken", () => {
    const notes = new Map([["A.md", "[[Missing]] and [[Also Missing|here]]"]]);
    const index = buildLinkIndex(notes);
    const broken = index.notes.get("A.md")?.broken ?? [];
    expect(broken.map((l) => l.target)).toEqual(["Missing", "Also Missing"]);
    expect(allBrokenLinks(index)).toHaveLength(2);
  });

  it("does not count self-links as backlinks", () => {
    const notes = new Map([["A.md", "Self [[A]] reference"]]);
    const index = buildLinkIndex(notes);
    expect(index.notes.get("A.md")?.incoming).toEqual([]);
  });

  it("collects tags per note", () => {
    const notes = new Map([
      ["A.md", "#project #idea"],
      ["B.md", "#Project nested"],
    ]);
    const index = buildLinkIndex(notes);
    expect(index.notes.get("A.md")?.tags).toEqual(["project", "idea"]);
    // Tag map is lowercased and nested tags kept as written.
    expect(index.tags.get("project")).toEqual(["A.md", "B.md"]);
  });

  it("ignores links inside code blocks", () => {
    const notes = new Map([
      ["A.md", "```\n[[B]]\n```\n[[C]]"],
      ["B.md", ""],
      ["C.md", ""],
    ]);
    const index = buildLinkIndex(notes);
    expect(index.notes.get("A.md")?.outgoing.map((l) => l.target)).toEqual(["C"]);
    expect(index.notes.get("B.md")?.incoming).toEqual([]);
  });

  it("validates heading resolution", () => {
    const notes = new Map([
      ["A.md", "[[B#Real Heading]] and [[B#Fake Heading]]"],
      ["B.md", "# Real Heading\nbody"],
    ]);
    const index = buildLinkIndex(notes);
    const outgoing = index.notes.get("A.md")?.outgoing ?? [];
    expect(outgoing[0].headingResolved).toBe(true);
    expect(outgoing[1].headingResolved).toBe(false);
  });

  it("records embeds separately from plain links", () => {
    const notes = new Map([
      ["A.md", "![[B]] and [[C]]"],
      ["B.md", ""],
      ["C.md", ""],
    ]);
    const index = buildLinkIndex(notes);
    const outgoing = index.notes.get("A.md")?.outgoing ?? [];
    expect(outgoing[0].embed).toBe(true);
    expect(outgoing[1].embed).toBe(false);
    // Embeds still count for backlinks.
    expect(index.notes.get("B.md")?.incoming).toContain("A.md");
  });

  it("handles empty vault", () => {
    const index = buildLinkIndex(new Map());
    expect(index.notes.size).toBe(0);
    expect(index.tags.size).toBe(0);
  });
});

describe("resolveLink", () => {
  const byPath = new Set(["a/b.md", "c.md"]);
  const byBase = new Map([
    ["b", ["a/b.md"]],
    ["c", ["c.md"]],
  ]);

  it("prefers exact path over basename", () => {
    expect(resolveLink("a/b", "x.md", byPath, byBase)).toBe("a/b.md");
    expect(resolveLink("a/b.md", "x.md", byPath, byBase)).toBe("a/b.md");
  });

  it("falls back to basename", () => {
    expect(resolveLink("b", "x.md", byPath, byBase)).toBe("a/b.md");
    expect(resolveLink("c", "x.md", byPath, byBase)).toBe("c.md");
  });

  it("returns null for unknown targets", () => {
    expect(resolveLink("nope", "x.md", byPath, byBase)).toBeNull();
  });
});
