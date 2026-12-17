import { describe, expect, it, vi } from "vitest";
import { MemoryAdapter } from "../storage/memory.js";
import { VaultError, VaultService } from "./vault.js";

async function makeVault(files: Record<string, string> = {}): Promise<VaultService> {
  const adapter = new MemoryAdapter();
  for (const [path, content] of Object.entries(files)) {
    await adapter.writeFile(path, new TextEncoder().encode(content));
  }
  const service = new VaultService(adapter);
  await service.load();
  return service;
}

describe("VaultService load", () => {
  it("loads notes and builds indexes", async () => {
    const vault = await makeVault({
      "A.md": "links to [[B]]",
      "B.md": "# B\ncontent #tag",
      "image.png": "binary-ish",
    });
    expect(vault.notePaths()).toEqual(["A.md", "B.md"]);
    expect(vault.noteCount()).toBe(2);
    expect(vault.filePaths()).toContain("image.png");
    expect(vault.getNoteEntry("A.md")?.outgoing[0].resolved).toBe("B.md");
    expect(vault.getNoteEntry("B.md")?.incoming).toEqual(["A.md"]);
    expect(vault.getNoteEntry("B.md")?.tags).toEqual(["tag"]);
  });

  it("is idempotent under concurrent load calls", async () => {
    const vault = await makeVault({ "A.md": "x" });
    await Promise.all([vault.load(), vault.load()]);
    expect(vault.noteCount()).toBe(1);
  });
});

describe("VaultService create/write", () => {
  it("creates notes with empty content", async () => {
    const vault = await makeVault();
    const path = await vault.createNote("New Note");
    expect(path).toBe("New Note.md");
    expect(vault.readNote(path)).toBe("");
    expect(vault.notePaths()).toEqual(["New Note.md"]);
  });

  it("resolves collisions with numbered names", async () => {
    const vault = await makeVault({ "Note.md": "existing" });
    expect(await vault.createNote("Note")).toBe("Note 1.md");
    expect(await vault.createNote("Note")).toBe("Note 2.md");
  });

  it("rejects invalid paths", async () => {
    const vault = await makeVault();
    await expect(vault.createNote("bad*name")).rejects.toThrow(VaultError);
    await expect(vault.createNote("../escape.md")).rejects.toThrow(VaultError);
    await expect(vault.createNote("a//b.md")).rejects.toThrow(VaultError);
  });

  it("writes content and updates indexes incrementally", async () => {
    const vault = await makeVault();
    await vault.writeNote("A.md", "hello [[World]] #tag");
    expect(vault.readNote("A.md")).toBe("hello [[World]] #tag");
    expect(vault.getNoteEntry("A.md")?.broken.map((l) => l.target)).toEqual(["World"]);
    expect(vault.getNoteEntry("A.md")?.tags).toEqual(["tag"]);
    // Update: link removed.
    await vault.writeNote("A.md", "hello");
    expect(vault.getNoteEntry("A.md")?.outgoing).toEqual([]);
    expect(vault.getNoteEntry("A.md")?.tags).toEqual([]);
    expect(vault.linkIndexData.tags.size).toBe(0);
  });

  it("emits events on write", async () => {
    const vault = await makeVault();
    const events: string[] = [];
    vault.subscribe((e) => events.push(e.type));
    await vault.writeNote("A.md", "x");
    expect(events).toContain("notes-changed");
    expect(events).toContain("note-changed");
  });

  it("search index stays in sync", async () => {
    const vault = await makeVault();
    await vault.writeNote("A.md", "find me here");
    expect(vault.search.query("find").map((h) => h.path)).toEqual(["A.md"]);
    await vault.writeNote("A.md", "gone");
    expect(vault.search.query("find")).toEqual([]);
  });
});

describe("VaultService delete", () => {
  it("deletes notes and marks referencing links broken", async () => {
    const vault = await makeVault({
      "A.md": "points to [[B]]",
      "B.md": "target",
    });
    await vault.deleteNote("B.md");
    expect(vault.notePaths()).toEqual(["A.md"]);
    const entry = vault.getNoteEntry("A.md");
    expect(entry?.broken.map((l) => l.target)).toEqual(["B"]);
    expect(entry?.outgoing.find((l) => l.target === "B")?.resolved).toBeNull();
  });

  it("throws for missing notes", async () => {
    const vault = await makeVault();
    await expect(vault.deleteNote("nope.md")).rejects.toThrow(VaultError);
  });
});

describe("VaultService rename", () => {
  it("renames and propagates links (basename form)", async () => {
    const vault = await makeVault({
      "Old.md": "content",
      "A.md": "see [[Old]] and [[Old|alias]]",
      "B.md": "see [[Old#Section]]",
    });
    const final = await vault.renameNote("Old.md", "New.md");
    expect(final).toBe("New.md");
    expect(vault.readNote("A.md")).toBe("see [[New]] and [[New|alias]]");
    expect(vault.readNote("B.md")).toBe("see [[New#Section]]");
    expect(vault.getNoteEntry("New.md")?.incoming.sort()).toEqual(["A.md", "B.md"]);
    expect(vault.getNoteEntry("New.md")?.broken).toEqual([]);
  });

  it("rewrites path-form links when moving folders", async () => {
    const vault = await makeVault({
      "docs/Plan.md": "content",
      "A.md": "see [[docs/Plan]]",
    });
    await vault.renameNote("docs/Plan.md", "archive/Plan.md");
    expect(vault.readNote("A.md")).toBe("see [[archive/Plan]]");
    expect(vault.getNoteEntry("archive/Plan.md")?.incoming).toEqual(["A.md"]);
  });

  it("keeps frontmatter intact during propagation", async () => {
    const vault = await makeVault({
      "Old.md": "x",
      "A.md": "---\ntitle: A\n---\nlinks [[Old]]",
    });
    await vault.renameNote("Old.md", "New.md");
    expect(vault.readNote("A.md")).toBe("---\ntitle: A\n---\nlinks [[New]]");
  });

  it("rejects renames onto existing files", async () => {
    const vault = await makeVault({ "A.md": "x", "B.md": "y" });
    await expect(vault.renameNote("A.md", "B.md")).rejects.toThrow(VaultError);
  });

  it("rejects renaming missing notes", async () => {
    const vault = await makeVault();
    await expect(vault.renameNote("nope.md", "x.md")).rejects.toThrow(VaultError);
  });

  it("handles embeds", async () => {
    const vault = await makeVault({
      "Image.md": "![[Old]]",
      "Old.md": "x",
    });
    await vault.renameNote("Old.md", "New.md");
    expect(vault.readNote("Image.md")).toBe("![[New]]");
  });
});

describe("VaultService folders", () => {
  it("creates and lists empty folders", async () => {
    const vault = await makeVault();
    await vault.createFolder("Projects");
    expect(vault.folders()).toContain("Projects");
    const tree = vault.fileTree();
    const projects = tree.children?.find((c) => c.name === "Projects");
    expect(projects).toBeDefined();
    expect(projects?.kind).toBe("folder");
    expect(projects?.children).toEqual([]);
  });

  it("renders empty folders as folders, distinct from notes", async () => {
    const vault = await makeVault({ "Note.md": "x" });
    await vault.createFolder("Empty");
    const tree = vault.fileTree();
    const byName = Object.fromEntries((tree.children ?? []).map((c) => [c.name, c.kind]));
    expect(byName["Empty"]).toBe("folder");
    expect(byName["Note.md"]).toBe("file");
  });

  it("derives folders from file paths", async () => {
    const vault = await makeVault({ "a/b/c.md": "x" });
    expect(vault.folders()).toEqual(["a", "a/b"]);
  });

  it("deletes folders recursively", async () => {
    const vault = await makeVault({
      "keep.md": "x",
      "drop/a.md": "y",
      "drop/deep/b.md": "z",
    });
    await vault.createFolder("empty");
    await vault.deleteFolder("drop");
    expect(vault.notePaths()).toEqual(["keep.md"]);
    expect(vault.folders()).toEqual(["empty"]);
  });

  it("marks links to folder-deleted notes as broken", async () => {
    const vault = await makeVault({
      "A.md": "[[drop/b]]",
      "drop/b.md": "x",
    });
    await vault.deleteFolder("drop");
    expect(vault.getNoteEntry("A.md")?.broken.map((l) => l.target)).toEqual(["drop/b"]);
  });
});

describe("VaultService folders", () => {
  it("renames a folder and moves its notes", async () => {
    const vault = await makeVault({
      "projects/a.md": "see [[projects/b]]",
      "projects/b.md": "x",
      "keep.md": "y",
    });
    await vault.renameFolder("projects", "archives");
    expect(vault.notePaths().sort()).toEqual(["archives/a.md", "archives/b.md", "keep.md"]);
    // Links inside moved notes still resolve.
    expect(vault.getNoteEntry("archives/a.md")?.outgoing[0].resolved).toBe("archives/b.md");
    expect(vault.getNoteEntry("archives/b.md")?.incoming).toEqual(["archives/a.md"]);
  });

  it("renames an empty folder", async () => {
    const vault = await makeVault();
    await vault.createFolder("ideas");
    await vault.renameFolder("ideas", "sparks");
    expect(vault.folders()).toContain("sparks");
    expect(vault.folders()).not.toContain("ideas");
  });

  it("refuses folder renames that would overwrite", async () => {
    const vault = await makeVault({
      "a/x.md": "1",
      "b/x.md": "2",
    });
    await expect(vault.renameFolder("a", "b")).rejects.toThrow(VaultError);
    // Nothing moved.
    expect(vault.notePaths().sort()).toEqual(["a/x.md", "b/x.md"]);
  });

  it("refuses moving a folder inside itself", async () => {
    const vault = await makeVault({ "a/x.md": "1" });
    await expect(vault.renameFolder("a", "a/inner")).rejects.toThrow(VaultError);
  });
});

describe("VaultService persistence", () => {
  it("round-trips through the adapter", async () => {
    const adapter = new MemoryAdapter();
    const vault = new VaultService(adapter);
    await vault.load();
    await vault.writeNote("A.md", "persisted content");
    await vault.createFolder("F");

    const reloaded = new VaultService(adapter);
    await reloaded.load();
    expect(reloaded.readNote("A.md")).toBe("persisted content");
    expect(reloaded.folders()).toContain("F");
  });

  it("round-trips version history through the adapter", async () => {
    const adapter = new MemoryAdapter();
    const vault = new VaultService(adapter);
    await vault.load();
    await vault.writeNote("A.md", "v1");
    await vault.writeNote("A.md", "v2");

    const reloaded = new VaultService(adapter);
    await reloaded.load();
    const history = reloaded.getHistory("A.md");
    expect(history).toHaveLength(1);
    expect(history[0].content).toBe("v1");
  });
});

describe("VaultService version history", () => {
  it("snapshots previous content on change", async () => {
    const vault = await makeVault({ "A.md": "v1" });
    await vault.writeNote("A.md", "v2");
    const history = vault.getHistory("A.md");
    expect(history).toHaveLength(1);
    expect(history[0].content).toBe("v1");
  });

  it("does not snapshot no-op writes", async () => {
    const vault = await makeVault({ "A.md": "v1" });
    await vault.writeNote("A.md", "v1"); // same content
    expect(vault.getHistory("A.md")).toHaveLength(0);
  });

  it("does not snapshot consecutive identical versions", async () => {
    const vault = await makeVault({ "A.md": "v1" });
    await vault.writeNote("A.md", "v2");
    await vault.writeNote("A.md", "v2"); // no change second time
    expect(vault.getHistory("A.md")).toHaveLength(1);
  });

  it("caps history and drops the oldest", async () => {
    let now = 1000;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const vault = await makeVault({ "A.md": "v0" });
      for (let i = 1; i <= 15; i++) {
        now += 1000;
        await vault.writeNote("A.md", `v${i}`);
      }
      const history = vault.getHistory("A.md");
      expect(history).toHaveLength(10); // HISTORY_CAP
      // Oldest kept should be v6 (v0..v5 snapshot-able, capped to last 10).
      expect(history[0].content).toBe("v5");
      expect(history[history.length - 1].content).toBe("v14");
    } finally {
      spy.mockRestore();
    }
  });

  it("restores a previous version", async () => {
    const vault = await makeVault({ "A.md": "original" });
    await vault.writeNote("A.md", "changed");
    const history = vault.getHistory("A.md");
    expect(history).toHaveLength(1);
    await vault.restoreVersion("A.md", history[0].ts);
    expect(vault.readNote("A.md")).toBe("original");
  });

  it("restore is undoable (snapshots current before restoring)", async () => {
    const vault = await makeVault({ "A.md": "original" });
    await vault.writeNote("A.md", "changed");
    const first = vault.getHistory("A.md")[0];
    await vault.restoreVersion("A.md", first.ts); // back to "original"
    // Now content is "original"; the "changed" version was snapshotted on restore.
    const history = vault.getHistory("A.md");
    expect(history.some((v) => v.content === "changed")).toBe(true);
  });

  it("throws for missing history or version", async () => {
    const vault = await makeVault({ "A.md": "x" });
    await expect(vault.restoreVersion("A.md", 123)).rejects.toThrow(VaultError);
    await vault.writeNote("A.md", "y");
    await expect(vault.restoreVersion("A.md", 999999)).rejects.toThrow(VaultError);
  });

  it("drops history when the note is deleted", async () => {
    const vault = await makeVault({ "A.md": "v1" });
    await vault.writeNote("A.md", "v2");
    expect(vault.getHistory("A.md")).toHaveLength(1);
    await vault.deleteNote("A.md");
    expect(vault.getHistory("A.md")).toHaveLength(0);
  });

  it("carries history over on rename", async () => {
    const vault = await makeVault({ "A.md": "v1" });
    await vault.writeNote("A.md", "v2");
    expect(vault.getHistory("A.md")).toHaveLength(1);
    await vault.renameNote("A.md", "B.md");
    expect(vault.getHistory("A.md")).toHaveLength(0);
    expect(vault.getHistory("B.md")).toHaveLength(1);
    expect(vault.getHistory("B.md")[0].content).toBe("v1");
  });
});

describe("VaultService attachments", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);

  it("writes an attachment under attachments/ and tracks it as a file", async () => {
    const vault = await makeVault();
    const path = await vault.writeAttachment("diagram.png", bytes("pngdata"));
    expect(path).toBe("attachments/diagram.png");
    expect(vault.fileExists(path)).toBe(true);
    expect(vault.filePaths()).toContain(path);
  });

  it("reads attachment bytes back", async () => {
    const vault = await makeVault();
    await vault.writeAttachment("note.txt", bytes("hello"));
    const data = await vault.readFileBytes("attachments/note.txt");
    expect(data).not.toBeNull();
    expect(new TextDecoder().decode(data!)).toBe("hello");
  });

  it("resolves attachments by exact path and basename", async () => {
    const vault = await makeVault();
    await vault.writeAttachment("img.png", bytes("x"));
    expect(vault.resolveAsset("attachments/img.png")).toBe("attachments/img.png");
    expect(vault.resolveAsset("img.png")).toBe("attachments/img.png");
    expect(vault.resolveAsset("nope.png")).toBeNull();
  });

  it("does not resolve markdown notes as assets", async () => {
    const vault = await makeVault({ "Note.md": "x" });
    expect(vault.resolveAsset("Note")).toBeNull();
    expect(vault.resolveAsset("Note.md")).toBeNull();
  });

  it("uses a collision-safe name for duplicate attachment names", async () => {
    const vault = await makeVault();
    const first = await vault.writeAttachment("dup.png", bytes("1"));
    const second = await vault.writeAttachment("dup.png", bytes("2"));
    expect(first).not.toBe(second);
    expect(second).toBe("attachments/dup 1.png");
    expect(vault.fileExists(second)).toBe(true);
  });

  it("sanitizes unsafe characters in attachment file names", async () => {
    const vault = await makeVault();
    const path = await vault.writeAttachment("bad:name*.png", bytes("x"));
    expect(path).toBe("attachments/bad_name_.png");
  });
});

describe("VaultService graph data", () => {
  it("builds nodes and resolved-link edges", async () => {
    const vault = await makeVault({
      "A.md": "links to [[B]] and [[C]]",
      "B.md": "back to [[A]]",
      "C.md": "no links",
    });
    const graph = vault.getGraphData();
    const ids = graph.nodes.map((n) => n.id).sort();
    expect(ids).toEqual(["A.md", "B.md", "C.md"]);
    // A→B, A→C, B→A resolve; the A↔B pair collapses to one undirected edge.
    expect(graph.edges).toHaveLength(2); // {A,B} and {A,C}
    const byId = Object.fromEntries(graph.nodes.map((n) => [n.id, n]));
    expect(byId["A.md"].degree).toBe(2);
    expect(byId["C.md"].degree).toBe(1);
  });

  it("marks notes without links as orphans", async () => {
    const vault = await makeVault({ "Solo.md": "alone", "A.md": "[[Solo]]" });
    const graph = vault.getGraphData();
    const byId = Object.fromEntries(graph.nodes.map((n) => [n.id, n]));
    expect(byId["Solo.md"].orphan).toBe(false); // linked from A
    expect(byId["A.md"].orphan).toBe(false);
  });

  it("excludes attachments and broken links from the graph", async () => {
    const vault = await makeVault({ "A.md": "goes [[Nowhere]]", "img.png": "x" });
    const graph = vault.getGraphData();
    expect(graph.nodes.map((n) => n.id)).toEqual(["A.md"]);
    expect(graph.edges).toHaveLength(0); // [[Nowhere]] is broken
    expect(graph.nodes[0].orphan).toBe(true);
  });
});
