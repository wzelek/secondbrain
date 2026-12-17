import { describe, expect, it } from "vitest";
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
});
