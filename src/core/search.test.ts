import { describe, expect, it } from "vitest";
import { parseQuery, SearchIndex } from "./search.js";

describe("SearchIndex", () => {
  it("finds notes by content term", () => {
    const index = new SearchIndex();
    index.add("a.md", "The quick brown fox");
    index.add("b.md", "lazy dog");
    const hits = index.query("fox");
    expect(hits.map((h) => h.path)).toEqual(["a.md"]);
  });

  it("is case-insensitive", () => {
    const index = new SearchIndex();
    index.add("a.md", "TypeScript Notes");
    expect(index.query("typescript").map((h) => h.path)).toEqual(["a.md"]);
  });

  it("ranks title matches higher", () => {
    const index = new SearchIndex();
    index.add("notes/quantum.md", "Quantum computing explained here.");
    index.add("other.md", "Mentions quantum once in passing text about other things.");
    const hits = index.query("quantum");
    expect(hits[0].path).toBe("notes/quantum.md");
  });

  it("supports phrase queries", () => {
    const index = new SearchIndex();
    index.add("a.md", "knowledge graph visualization");
    index.add("b.md", "graph of knowledge");
    const hits = index.query('"knowledge graph"');
    expect(hits.map((h) => h.path)).toEqual(["a.md"]);
  });

  it("AND-combines multiple terms", () => {
    const index = new SearchIndex();
    index.add("a.md", "alpha beta");
    index.add("b.md", "alpha gamma");
    expect(index.query("alpha beta").map((h) => h.path)).toEqual(["a.md"]);
    expect(index.query("alpha delta")).toEqual([]);
  });

  it("supports tag: filters", () => {
    const index = new SearchIndex();
    index.add("a.md", "#projects stuff here");
    index.add("b.md", "#books other stuff");
    expect(index.query("tag:projects").map((h) => h.path)).toEqual(["a.md"]);
    expect(index.query("tag:projects stuff").map((h) => h.path)).toEqual(["a.md"]);
  });

  it("supports file: filters", () => {
    const index = new SearchIndex();
    index.add("notes/alpha.md", "hello");
    index.add("other/beta.md", "hello");
    expect(index.query("file:notes").map((h) => h.path)).toEqual(["notes/alpha.md"]);
  });

  it("supports prefix matching", () => {
    const index = new SearchIndex();
    index.add("a.md", "architecture decision records");
    expect(index.query("arch").map((h) => h.path)).toEqual(["a.md"]);
  });

  it("updates on re-add", () => {
    const index = new SearchIndex();
    index.add("a.md", "old content");
    expect(index.query("old")).toHaveLength(1);
    index.add("a.md", "new content");
    expect(index.query("old")).toHaveLength(0);
    expect(index.query("new")).toHaveLength(1);
  });

  it("removes notes", () => {
    const index = new SearchIndex();
    index.add("a.md", "remove me");
    index.remove("a.md");
    expect(index.query("remove")).toHaveLength(0);
    expect(index.size).toBe(0);
  });

  it("ignores frontmatter in body text but keeps title", () => {
    const index = new SearchIndex();
    index.add("a.md", "---\ntitle: Hidden Meta\n---\nVisible body");
    expect(index.query("visible").map((h) => h.path)).toEqual(["a.md"]);
  });

  it("returns snippets around matches", () => {
    const index = new SearchIndex();
    index.add("a.md", `${"x ".repeat(100)}needle${" y".repeat(100)}`);
    const hits = index.query("needle");
    expect(hits[0].snippet).toContain("needle");
    expect(hits[0].snippet.startsWith("…")).toBe(true);
  });

  it("empty query returns nothing", () => {
    const index = new SearchIndex();
    index.add("a.md", "anything");
    expect(index.query("")).toEqual([]);
    expect(index.query("   ")).toEqual([]);
  });

  it("respects limit", () => {
    const index = new SearchIndex();
    for (let i = 0; i < 10; i++) index.add(`n${i}.md`, `shared term ${i}`);
    expect(index.query("shared", 3)).toHaveLength(3);
  });
});

describe("parseQuery", () => {
  it("splits terms, phrases and filters", () => {
    const q = parseQuery('alpha "beta gamma" tag:dev file:notes');
    expect(q.terms).toEqual(["alpha"]);
    expect(q.phrases).toEqual(["beta gamma"]);
    expect(q.tagFilters).toEqual(["dev"]);
    expect(q.fileFilters).toEqual(["notes"]);
  });

  it("lowercases terms", () => {
    expect(parseQuery("Alpha").terms).toEqual(["alpha"]);
  });
});
