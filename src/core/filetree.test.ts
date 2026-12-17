import { describe, expect, it } from "vitest";
import {
  baseName,
  buildTree,
  compareNodes,
  descendantPaths,
  extension,
  isDescendant,
  nextAvailablePath,
  parentPath,
  renamePath,
  stripMdExtension,
  validatePath,
  type FileNode,
} from "./filetree.js";

describe("validatePath", () => {
  it("accepts valid note paths", () => {
    expect(validatePath("Note.md").ok).toBe(true);
    expect(validatePath("Projects/Roadmap 2026.md").ok).toBe(true);
    expect(validatePath("a/b/c/deep.md").ok).toBe(true);
  });

  it("accepts valid folder paths", () => {
    expect(validatePath("Projects", true).ok).toBe(true);
    expect(validatePath("a/b", true).ok).toBe(true);
  });

  it("rejects non-markdown note files", () => {
    expect(validatePath("script.js").ok).toBe(false);
    expect(validatePath("archive.zip").ok).toBe(false);
  });

  it("rejects traversal and absolute paths", () => {
    expect(validatePath("../escape.md").ok).toBe(false);
    expect(validatePath("/absolute.md").ok).toBe(false);
    expect(validatePath("a/../../b.md").ok).toBe(false);
    expect(validatePath("C:/windows.md").ok).toBe(false);
  });

  it("rejects invalid characters", () => {
    expect(validatePath("bad:name.md").ok).toBe(false);
    expect(validatePath("bad*name.md").ok).toBe(false);
    expect(validatePath('quote"name.md').ok).toBe(false);
  });

  it("rejects segments ending with space or dot", () => {
    expect(validatePath("a /b.md").ok).toBe(false);
    expect(validatePath("c./d.md").ok).toBe(false);
    expect(validatePath("dot.").ok).toBe(false);
    expect(validatePath(" spaced ").ok).toBe(false);
  });

  it("rejects empty names", () => {
    expect(validatePath("").ok).toBe(false);
    expect(validatePath(".md").ok).toBe(false);
    expect(validatePath("a//b.md").ok).toBe(false);
  });
});

describe("path helpers", () => {
  it("extracts parent and base", () => {
    expect(parentPath("Note.md")).toBe("");
    expect(parentPath("a/Note.md")).toBe("a");
    expect(parentPath("a/b/Note.md")).toBe("a/b");
    expect(baseName("a/b/Note.md")).toBe("Note.md");
  });

  it("extracts extension", () => {
    expect(extension("Note.md")).toBe(".md");
    expect(extension("a/b.photo.png")).toBe(".png");
    expect(extension("noext")).toBe("");
  });

  it("strips markdown extension case-insensitively", () => {
    expect(stripMdExtension("Note.md")).toBe("Note");
    expect(stripMdExtension("Note.MD")).toBe("Note");
    expect(stripMdExtension("Note")).toBe("Note");
  });

  it("renames keeping the folder", () => {
    expect(renamePath("a/Note.md", "New.md")).toBe("a/New.md");
    expect(renamePath("a/Note.md", "New")).toBe("a/New.md");
  });

  it("detects descendants", () => {
    expect(isDescendant("a", "a/b.md")).toBe(true);
    expect(isDescendant("a", "a/b/c.md")).toBe(true);
    expect(isDescendant("a", "ab.md")).toBe(false);
    expect(isDescendant("a", "a")).toBe(false);
  });
});

describe("nextAvailablePath", () => {
  it("returns the path when free", () => {
    expect(nextAvailablePath(new Set(["other.md"]), "Note.md")).toBe("Note.md");
  });

  it("appends numbers on collision", () => {
    const existing = new Set(["Note.md", "Note 1.md"]);
    expect(nextAvailablePath(existing, "Note.md")).toBe("Note 2.md");
  });

  it("keeps the folder", () => {
    const existing = new Set(["a/Note.md"]);
    expect(nextAvailablePath(existing, "a/Note.md")).toBe("a/Note 1.md");
  });
});

describe("buildTree", () => {
  const node = (name: string): FileNode | undefined => root.children?.find((c) => c.name === name);
  let root: FileNode;

  function build(paths: string[]): void {
    root = buildTree(paths);
  }

  it("groups files into implicit folders", () => {
    build(["Note.md", "Projects/Roadmap.md", "Projects/Ideas.md", "Projects/Deep/x.md"]);
    expect(root.kind).toBe("folder");
    const projects = node("Projects");
    expect(projects?.kind).toBe("folder");
    expect(projects?.children?.map((c) => c.name)).toEqual(["Deep", "Ideas.md", "Roadmap.md"]);
  });

  it("sorts folders before files", () => {
    build(["z.md", "a/f.md"]);
    expect(root.children?.map((c) => c.name)).toEqual(["a", "z.md"]);
  });

  it("handles empty input", () => {
    build([]);
    expect(root.children).toEqual([]);
  });

  it("compareNodes is case-insensitive", () => {
    const a: FileNode = { name: "apple", path: "apple.md", kind: "file" };
    const b: FileNode = { name: "Banana", path: "Banana.md", kind: "file" };
    expect(compareNodes(a, b)).toBeLessThan(0);
  });

  it("descendantPaths collects nested files", () => {
    const paths = ["a/1.md", "a/b/2.md", "c/3.md"];
    expect(descendantPaths(paths, "a").sort()).toEqual(["a/1.md", "a/b/2.md"]);
  });

  it("renders an empty folder as a folder when listed in folders", () => {
    const root = buildTree(["Box"], new Set(["Box"]));
    const box = root.children?.find((c) => c.name === "Box");
    expect(box?.kind).toBe("folder");
    expect(box?.children).toEqual([]);
  });

  it("renders a leaf not in folders as a file", () => {
    const root = buildTree(["Note.md", "Box"], new Set(["Box"]));
    const note = root.children?.find((c) => c.name === "Note.md");
    const box = root.children?.find((c) => c.name === "Box");
    expect(note?.kind).toBe("file");
    expect(box?.kind).toBe("folder");
  });

  it("merges an empty-folder leaf with an existing folder from file paths", () => {
    // "Box" is both an (empty-folder) leaf and the parent of a file.
    const root = buildTree(["Box/x.md", "Box"], new Set(["Box"]));
    const boxes = root.children?.filter((c) => c.name === "Box");
    expect(boxes).toHaveLength(1);
    expect(boxes?.[0].kind).toBe("folder");
    expect(boxes?.[0].children?.map((c) => c.name)).toEqual(["x.md"]);
  });

  it("without a folders set, every leaf is a file (back-compat)", () => {
    const root = buildTree(["Box"]);
    expect(root.children?.find((c) => c.name === "Box")?.kind).toBe("file");
  });
});
