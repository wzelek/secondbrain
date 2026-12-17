/**
 * Virtual file-tree helpers for vault paths.
 *
 * Paths are vault-relative, "/"-separated, never absolute, never contain
 * ".." or empty segments. Note files end with ".md" (configurable elsewhere).
 */

export interface FileNode {
  name: string;
  path: string;
  kind: "file" | "folder";
  /** Sorted children; undefined for files. */
  children?: FileNode[];
}

// eslint-disable-next-line no-control-regex -- vault paths must reject control characters
const FORBIDDEN_CHARS = /[\\:*?"<>|\u0000-\u001f]/;

export interface PathValidation {
  ok: boolean;
  error?: string;
}

/** Validates a vault-relative path (file or folder). */
export function validatePath(path: string, isFolder = false): PathValidation {
  if (path.length === 0) return { ok: false, error: "Path is empty" };
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) {
    return { ok: false, error: "Path must be vault-relative" };
  }
  if (path !== path.trim()) return { ok: false, error: "Path has leading/trailing whitespace" };
  const segments = path.split("/");
  for (const seg of segments) {
    if (seg.length === 0) return { ok: false, error: "Empty path segment" };
    if (seg === "." || seg === "..") return { ok: false, error: `"${seg}" is not allowed` };
    if (FORBIDDEN_CHARS.test(seg)) return { ok: false, error: `Invalid character in "${seg}"` };
    if (seg.endsWith(" ") || seg.endsWith(".")) {
      return { ok: false, error: `"${seg}" must not end with space or dot` };
    }
  }
  if (!isFolder) {
    const last = segments[segments.length - 1];
    if (!last.toLowerCase().endsWith(".md")) {
      return { ok: false, error: "Note files must end with .md" };
    }
    if (last.toLowerCase() === ".md") return { ok: false, error: "Note name is empty" };
  }
  return { ok: true };
}

/** Returns the parent folder path ("", for top-level). */
export function parentPath(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

/** Returns the final segment of a path. */
export function baseName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? path : path.slice(idx + 1);
}

/** Returns the extension including the dot, lowercase ("", if none). */
export function extension(path: string): string {
  const base = baseName(path);
  const idx = base.lastIndexOf(".");
  return idx <= 0 ? "" : base.slice(idx).toLowerCase();
}

/** Strips a trailing ".md" if present (case-insensitive). */
export function stripMdExtension(path: string): string {
  return path.toLowerCase().endsWith(".md") ? path.slice(0, -3) : path;
}

/** Renames the final segment of a path, keeping the parent folder. */
export function renamePath(path: string, newName: string): string {
  const parent = parentPath(path);
  const cleaned = newName.trim();
  const hadMd = path.toLowerCase().endsWith(".md");
  const withExt = hadMd && !cleaned.toLowerCase().endsWith(".md") ? `${cleaned}.md` : cleaned;
  return parent === "" ? withExt : `${parent}/${withExt}`;
}

/** True when `candidate` is strictly inside `root` (folder ancestry). */
export function isDescendant(root: string, candidate: string): boolean {
  return candidate.startsWith(`${root}/`);
}

/**
 * Given the set of existing paths, returns a non-colliding variant of
 * `desired` by appending " 1", " 2", ... before the extension.
 */
export function nextAvailablePath(existing: ReadonlySet<string>, desired: string): string {
  if (!existing.has(desired)) return desired;
  const parent = parentPath(desired);
  const base = baseName(desired);
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  let counter = 1;
  let candidate: string;
  do {
    candidate = `${stem} ${counter}${ext}`;
    counter++;
  } while (existing.has(parent === "" ? candidate : `${parent}/${candidate}`));
  return parent === "" ? candidate : `${parent}/${candidate}`;
}

/** Case-insensitive natural sort: folders first, then files, then A-Z. */
export function compareNodes(a: FileNode, b: FileNode): number {
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
}

/**
 * Builds a tree from a flat list of paths. Intermediate segments become
 * implicit folders. `folders` (optional) lists paths that are folders even
 * when they are leaves (e.g. empty folders with no files beneath them) —
 * those are rendered as folder nodes instead of files.
 */
export function buildTree(paths: readonly string[], folders?: ReadonlySet<string>): FileNode {
  const root: FileNode = { name: "", path: "", kind: "folder", children: [] };
  for (const path of paths) {
    const segments = path.split("/");
    let node = root;
    for (let i = 0; i < segments.length - 1; i++) {
      const name = segments[i];
      let child = node.children!.find((c) => c.kind === "folder" && c.name === name);
      if (!child) {
        child = { name, path: segments.slice(0, i + 1).join("/"), kind: "folder", children: [] };
        node.children!.push(child);
      }
      node = child;
    }
    const name = segments[segments.length - 1];
    const existing = node.children!.find((c) => c.name === name);
    if (existing) {
      // Promote an existing file leaf to a folder if it is a known folder.
      if (folders?.has(path) && existing.kind === "file") {
        existing.kind = "folder";
        existing.children = existing.children ?? [];
      }
      continue;
    }
    const isFolderLeaf = folders?.has(path) ?? false;
    node.children!.push(
      isFolderLeaf
        ? { name, path, kind: "folder", children: [] }
        : { name, path, kind: "file" },
    );
  }
  sortTree(root);
  return root;
}

function sortTree(node: FileNode): void {
  if (!node.children) return;
  node.children.sort(compareNodes);
  for (const child of node.children) sortTree(child);
}

/** Collects all descendant paths of a folder (including the folder path itself). */
export function descendantPaths(allPaths: readonly string[], folder: string): string[] {
  return allPaths.filter((p) => p === folder || isDescendant(folder, p));
}
