import { describe, expect, it } from "vitest";
import { buildGraphData, filterGraphData, type GraphData } from "./graph.js";

describe("buildGraphData", () => {
  it("creates a node per note with label and tags", () => {
    const data = buildGraphData(
      ["A.md", "B.md"],
      [],
      new Map([
        ["A.md", ["tag1"]],
        ["B.md", []],
      ]),
    );
    expect(data.nodes).toHaveLength(2);
    const a = data.nodes.find((n) => n.id === "A.md");
    expect(a?.label).toBe("A");
    expect(a?.tags).toEqual(["tag1"]);
    expect(a?.orphan).toBe(true); // no edges
  });

  it("counts undirected degree and marks connected nodes non-orphan", () => {
    const data = buildGraphData(
      ["A.md", "B.md", "C.md"],
      [
        { from: "A.md", to: "B.md" },
        { from: "C.md", to: "B.md" },
      ],
      new Map(),
    );
    const byId = Object.fromEntries(data.nodes.map((n) => [n.id, n]));
    expect(byId["A.md"].degree).toBe(1);
    expect(byId["B.md"].degree).toBe(2);
    expect(byId["C.md"].degree).toBe(1);
    expect(byId["A.md"].orphan).toBe(false);
    expect(byId["B.md"].orphan).toBe(false);
  });

  it("collapses duplicate undirected edges (A→B and B→A)", () => {
    const data = buildGraphData(
      ["A.md", "B.md"],
      [
        { from: "A.md", to: "B.md" },
        { from: "B.md", to: "A.md" },
      ],
      new Map(),
    );
    expect(data.edges).toHaveLength(1);
    // Degree counts the single undirected connection once per endpoint.
    const a = data.nodes.find((n) => n.id === "A.md");
    expect(a?.degree).toBe(1);
  });

  it("ignores self-links and edges to unknown nodes", () => {
    const data = buildGraphData(
      ["A.md"],
      [
        { from: "A.md", to: "A.md" },
        { from: "A.md", to: "Ghost.md" },
      ],
      new Map(),
    );
    expect(data.edges).toHaveLength(0);
    expect(data.nodes[0].degree).toBe(0);
    expect(data.nodes[0].orphan).toBe(true);
  });

  it("uses a custom title function", () => {
    const data = buildGraphData(["x/y.md"], [], new Map(), (p) => `title:${p}`);
    expect(data.nodes[0].label).toBe("title:x/y.md");
  });
});

describe("filterGraphData", () => {
  const data: GraphData = {
    nodes: [
      { id: "A.md", label: "Alpha", degree: 1, tags: ["proj"], orphan: false },
      { id: "B.md", label: "Beta", degree: 1, tags: ["idea"], orphan: false },
      { id: "C.md", label: "Gamma", degree: 0, tags: [], orphan: true },
    ],
    edges: [
      { id: "e0", source: "A.md", target: "B.md" },
      { id: "e1", source: "C.md", target: "A.md" },
    ],
  };

  it("returns everything with an empty filter", () => {
    const f = filterGraphData(data, {});
    expect(f.nodes).toHaveLength(3);
    expect(f.edges).toHaveLength(2);
  });

  it("filters by search substring (case-insensitive)", () => {
    const f = filterGraphData(data, { search: "bet" });
    expect(f.nodes.map((n) => n.id)).toEqual(["B.md"]);
    // Edge A→B dropped because A is filtered out.
    expect(f.edges).toHaveLength(0);
  });

  it("hides orphans when requested", () => {
    const f = filterGraphData(data, { hideOrphans: true });
    expect(f.nodes.map((n) => n.id).sort()).toEqual(["A.md", "B.md"]);
    // e1 (C→A) dropped since C is gone.
    expect(f.edges.map((e) => e.id)).toEqual(["e0"]);
  });

  it("filters by tag (with nested-tag prefix matching)", () => {
    const tagged: GraphData = {
      nodes: [
        { id: "A.md", label: "A", degree: 0, tags: ["proj/active"], orphan: true },
        { id: "B.md", label: "B", degree: 0, tags: ["idea"], orphan: true },
      ],
      edges: [],
    };
    const f = filterGraphData(tagged, { tags: ["proj"] });
    expect(f.nodes.map((n) => n.id)).toEqual(["A.md"]);
  });

  it("combines search and hideOrphans", () => {
    // search "Alp" matches only Alpha; hideOrphans is also applied.
    const f = filterGraphData(data, { search: "Alp", hideOrphans: true });
    expect(f.nodes.map((n) => n.id)).toEqual(["A.md"]);
    // Without the search, hideOrphans alone keeps both connected nodes.
    const g = filterGraphData(data, { hideOrphans: true });
    expect(g.nodes.map((n) => n.id).sort()).toEqual(["A.md", "B.md"]);
  });

  it("does not mutate the input", () => {
    const snapshot = JSON.parse(JSON.stringify(data));
    filterGraphData(data, { hideOrphans: true });
    expect(data).toEqual(snapshot);
  });

  it("filters by folder (prefix match, includes subfolders)", () => {
    const foldered: GraphData = {
      nodes: [
        { id: "proj/a.md", label: "A", degree: 1, tags: [], orphan: false },
        { id: "proj/sub/b.md", label: "B", degree: 1, tags: [], orphan: false },
        { id: "notes/c.md", label: "C", degree: 1, tags: [], orphan: false },
        { id: "root.md", label: "Root", degree: 1, tags: [], orphan: false },
      ],
      edges: [
        { id: "e0", source: "proj/a.md", target: "proj/sub/b.md" },
        { id: "e1", source: "proj/a.md", target: "notes/c.md" },
      ],
    };
    const f = filterGraphData(foldered, { folders: ["proj"] });
    expect(f.nodes.map((n) => n.id).sort()).toEqual(["proj/a.md", "proj/sub/b.md"]);
    // Edge e1 (proj/a.md → notes/c.md) dropped since notes/c.md is filtered out.
    expect(f.edges.map((e) => e.id)).toEqual(["e0"]);
  });

  it("matches several folders and ignores empty/trailing-slash folder entries", () => {
    const foldered: GraphData = {
      nodes: [
        { id: "proj/a.md", label: "A", degree: 0, tags: [], orphan: true },
        { id: "notes/c.md", label: "C", degree: 0, tags: [], orphan: true },
        { id: "root.md", label: "Root", degree: 0, tags: [], orphan: true },
      ],
      edges: [],
    };
    const f = filterGraphData(foldered, { folders: ["proj/", "", "notes"] });
    expect(f.nodes.map((n) => n.id).sort()).toEqual(["notes/c.md", "proj/a.md"]);
  });

  it("combines folders with search, tags and hideOrphans", () => {
    const foldered: GraphData = {
      nodes: [
        { id: "proj/a.md", label: "Alpha", degree: 1, tags: ["tag1"], orphan: false },
        { id: "proj/b.md", label: "Beta", degree: 0, tags: ["tag2"], orphan: true },
        { id: "notes/c.md", label: "Alpha2", degree: 1, tags: ["tag1"], orphan: false },
      ],
      edges: [],
    };
    const f = filterGraphData(foldered, {
      folders: ["proj"],
      search: "alpha",
      tags: ["tag1"],
      hideOrphans: true,
    });
    expect(f.nodes.map((n) => n.id)).toEqual(["proj/a.md"]);
  });
});
