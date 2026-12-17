/**
 * VaultService: the domain core that ties storage, the link index and the
 * search index together. All mutations go through here so indexes stay
 * consistent and the UI can subscribe to changes.
 *
 * Incremental by design: writing one note re-indexes only that note (plus
 * incoming-list bookkeeping), never the whole vault. Renames are rare, so
 * they may afford a full re-index after link propagation.
 */

import { buildLinkIndex, resolveLink, type LinkIndex, type NoteIndexEntry } from "./linkindex.js";
import { SearchIndex } from "./search.js";
import { findUnlinkedMentions, type UnlinkedMention } from "./mentions.js";
import { buildGraphData, type GraphData, type RawEdge } from "./graph.js";
import {
  baseName,
  buildTree,
  isDescendant,
  nextAvailablePath,
  parentPath,
  stripMdExtension,
  validatePath,
  type FileNode,
} from "./filetree.js";
import { extractWikiLinks, stripFrontmatter } from "./wikilinks.js";
import { decodeText, encodeText, type VaultAdapter } from "../storage/adapter.js";

export type VaultEvent =
  | { type: "loaded" }
  | { type: "notes-changed" }
  | { type: "note-changed"; path: string }
  | { type: "note-renamed"; from: string; to: string };

export type VaultListener = (event: VaultEvent) => void;

const FOLDERS_META_KEY = "folders";
const HISTORY_META_KEY = "history";
const NOTE_EXTENSION = ".md";
/** Maximum snapshots kept per note (oldest are dropped). */
const HISTORY_CAP = 10;

/** A saved previous version of a note's content. */
export interface VersionSnapshot {
  /** Epoch milliseconds when the snapshot was taken. */
  ts: number;
  content: string;
}

type HistoryMap = Record<string, VersionSnapshot[]>;

export class VaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultError";
  }
}

export class VaultService {
  private adapter: VaultAdapter;
  private listeners = new Set<VaultListener>();
  /** path -> markdown content, markdown notes only. */
  private notes = new Map<string, string>();
  /** All file paths (notes + attachments). */
  private files = new Set<string>();
  /** Folders that exist but may contain no files yet. */
  private emptyFolders = new Set<string>();
  private linkIndex: LinkIndex = { notes: new Map(), tags: new Map() };
  private searchIndex = new SearchIndex();
  private loading: Promise<void> | null = null;
  /** path -> previous content snapshots (newest last). */
  private history = new Map<string, VersionSnapshot[]>();

  constructor(adapter: VaultAdapter) {
    this.adapter = adapter;
  }

  get adapterKind(): string {
    return this.adapter.kind;
  }

  // ---------------------------------------------------------------- loading

  /** Loads all notes from the adapter and builds indexes. Idempotent. */
  async load(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = this.doLoad();
    try {
      await this.loading;
    } finally {
      this.loading = null;
    }
  }

  private async doLoad(): Promise<void> {
    const files = await this.adapter.listFiles();
    this.files = new Set(files);
    this.notes.clear();
    for (const path of files) {
      if (!isNotePath(path)) continue;
      const data = await this.adapter.readFile(path);
      if (data !== null) this.notes.set(path, decodeText(data));
    }
    await this.loadFoldersMeta();
    await this.loadHistoryMeta();
    this.rebuildIndexes();
    this.emit({ type: "loaded" });
  }

  private async loadFoldersMeta(): Promise<void> {
    try {
      const raw = await this.adapter.readMeta(FOLDERS_META_KEY);
      this.emptyFolders = new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      this.emptyFolders = new Set();
    }
  }

  private async saveFoldersMeta(): Promise<void> {
    await this.adapter.writeMeta(FOLDERS_META_KEY, JSON.stringify([...this.emptyFolders]));
  }

  private async loadHistoryMeta(): Promise<void> {
    this.history.clear();
    try {
      const raw = await this.adapter.readMeta(HISTORY_META_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as HistoryMap;
        for (const [path, list] of Object.entries(parsed)) {
          if (Array.isArray(list)) this.history.set(path, list);
        }
      }
    } catch {
      // Corrupt history is non-fatal; start fresh.
    }
  }

  private async saveHistoryMeta(): Promise<void> {
    const obj: HistoryMap = {};
    for (const [path, list] of this.history) obj[path] = list;
    await this.adapter.writeMeta(HISTORY_META_KEY, JSON.stringify(obj));
  }

  /** Rebuilds link + search indexes from scratch (used on load and rename). */
  private rebuildIndexes(): void {
    this.linkIndex = buildLinkIndex(this.notes);
    this.searchIndex.clear();
    for (const [path, content] of this.notes) this.searchIndex.add(path, content);
  }

  // ------------------------------------------------------------- read views

  notePaths(): string[] {
    return [...this.notes.keys()].sort();
  }

  filePaths(): string[] {
    return [...this.files].sort();
  }

  noteCount(): number {
    return this.notes.size;
  }

  readNote(path: string): string | null {
    return this.notes.get(path) ?? null;
  }

  hasNote(path: string): boolean {
    return this.notes.has(path);
  }

  /** Reads any file (note or attachment) as raw bytes. */
  async readFileBytes(path: string): Promise<Uint8Array | null> {
    return this.adapter.readFile(path);
  }

  fileExists(path: string): boolean {
    return this.files.has(path);
  }

  /**
   * Resolves a wikilink target against non-markdown files (attachments),
   * returning the file path or null. Markdown notes are excluded — those are
   * transcluded, not treated as assets.
   */
  resolveAsset(target: string): string | null {
    const normalized = target.trim();
    if (normalized.length === 0) return null;
    if (normalized.toLowerCase().endsWith(".md")) return null;
    if (this.files.has(normalized)) return normalized;
    const base = baseName(normalized).toLowerCase();
    for (const f of this.files) {
      if (!isNotePath(f) && baseName(f).toLowerCase() === base) return f;
    }
    return null;
  }

  /**
   * Saves an attachment under `folder` (default "attachments") with a
   * collision-safe name, returning the stored path.
   */
  async writeAttachment(
    fileName: string,
    data: Uint8Array,
    folder = "attachments",
  ): Promise<string> {
    const safe = fileName.replace(/[/\\:*?"<>|]/g, "_").trim() || "attachment";
    const existing = new Set([...this.files]);
    const desired = folder ? `${folder}/${safe}` : safe;
    const path = nextAvailablePath(existing, desired);
    await this.adapter.writeFile(path, data);
    this.files.add(path);
    this.emit({ type: "notes-changed" });
    return path;
  }

  getNoteEntry(path: string): NoteIndexEntry | undefined {
    return this.linkIndex.notes.get(path);
  }

  /**
   * Resolves a wikilink target (e.g. "Note", "folder/Note", "Note#Heading")
   * to an existing note path, or null. Used by the preview and quick switcher.
   */
  resolveTarget(target: string, fromPath?: string): string | null {
    const headingSplit = target.indexOf("#");
    const notePart = headingSplit === -1 ? target : target.slice(0, headingSplit);
    if (notePart.trim().length === 0) return null;
    const byPath = new Set(this.notes.keys());
    const byBase = this.basemap();
    return resolveLink(notePart.trim(), fromPath ?? "", byPath, byBase);
  }

  /**
   * Notes mentioned as plain text in `path` but not linked to it. Used by the
   * right-sidebar "Unlinked mentions" panel.
   */
  unlinkedMentions(path: string): UnlinkedMention[] {
    const content = this.notes.get(path);
    if (content === undefined) return [];
    const entry = this.linkIndex.notes.get(path);
    const linkedPaths = new Set(
      (entry?.outgoing ?? []).map((l) => l.resolved).filter((p): p is string => p !== null),
    );
    return findUnlinkedMentions(path, content, this.notes, linkedPaths);
  }

  /**
   * Builds knowledge-graph data (nodes = notes, edges = resolved wikilinks)
   * from the current link index. Used by the graph view.
   */
  getGraphData(): GraphData {
    const paths = this.notePaths();
    const edges: RawEdge[] = [];
    const tagsByPath = new Map<string, string[]>();
    for (const [path, entry] of this.linkIndex.notes) {
      tagsByPath.set(path, entry.tags);
      for (const link of entry.outgoing) {
        if (link.resolved !== null) edges.push({ from: path, to: link.resolved });
      }
    }
    return buildGraphData(paths, edges, tagsByPath);
  }

  get linkIndexData(): LinkIndex {
    return this.linkIndex;
  }

  get search(): SearchIndex {
    return this.searchIndex;
  }

  /** Folders known to the vault (implicit from files + stored empty ones). */
  folders(): string[] {
    const set = new Set<string>(this.emptyFolders);
    for (const path of this.files) {
      let parent = parentPath(path);
      while (parent !== "") {
        set.add(parent);
        parent = parentPath(parent);
      }
    }
    return [...set].sort();
  }

  fileTree(): FileNode {
    return buildTree([...this.files, ...this.emptyFolders], new Set(this.folders()));
  }

  // -------------------------------------------------------------- mutations

  /**
   * Creates a note. If `desired` collides with an existing path, a numbered
   * variant is used ("Note 1.md"). Returns the actual created path.
   */
  async createNote(desired: string): Promise<string> {
    const normalized = normalizeNotePath(desired);
    const validation = validatePath(normalized);
    if (!validation.ok) throw new VaultError(validation.error ?? "Invalid path");
    const existing = new Set([...this.notes.keys(), ...this.files]);
    const path = nextAvailablePath(existing, normalized);
    await this.adapter.writeFile(path, encodeText(""));
    this.files.add(path);
    this.notes.set(path, "");
    this.reindexNote(path);
    this.emit({ type: "notes-changed" });
    return path;
  }

  /** Writes note content (creates the note when missing). */
  async writeNote(path: string, content: string): Promise<void> {
    const normalized = normalizeNotePath(path);
    const validation = validatePath(normalized);
    if (!validation.ok) throw new VaultError(validation.error ?? "Invalid path");
    const existed = this.notes.has(normalized);
    const previous = existed ? (this.notes.get(normalized) ?? "") : null;
    await this.adapter.writeFile(normalized, encodeText(content));
    this.files.add(normalized);
    this.notes.set(normalized, content);
    this.reindexNote(normalized);
    // Snapshot the previous version for recovery (skip no-op writes).
    if (existed && previous !== null && previous !== content) {
      await this.pushHistory(normalized, previous);
    }
    if (!existed) this.emit({ type: "notes-changed" });
    this.emit({ type: "note-changed", path: normalized });
  }

  /** Records a previous version of `path`, capped at HISTORY_CAP snapshots. */
  private async pushHistory(path: string, content: string): Promise<void> {
    const list = this.history.get(path) ?? [];
    if (list.length > 0 && list[list.length - 1].content === content) return;
    list.push({ ts: Date.now(), content });
    const capped = list.length > HISTORY_CAP ? list.slice(list.length - HISTORY_CAP) : list;
    this.history.set(path, capped);
    await this.saveHistoryMeta();
  }

  /** Previous versions of a note (newest last); empty when none. */
  getHistory(path: string): VersionSnapshot[] {
    return this.history.get(path) ?? [];
  }

  /**
   * Restores a note to a previous snapshot. writeNote snapshots the current
   * content first, so a restore is itself undoable.
   */
  async restoreVersion(path: string, ts: number): Promise<void> {
    const list = this.history.get(path);
    if (!list) throw new VaultError(`No history for ${path}`);
    const snapshot = list.find((v) => v.ts === ts);
    if (!snapshot) throw new VaultError("Version not found");
    await this.writeNote(path, snapshot.content);
  }

  /** Deletes a note and fixes link bookkeeping across the vault. */
  async deleteNote(path: string): Promise<void> {
    if (!this.notes.has(path)) throw new VaultError(`Note not found: ${path}`);
    await this.adapter.deleteFile(path);
    this.files.delete(path);
    this.notes.delete(path);
    this.searchIndex.remove(path);
    this.linkIndex.notes.delete(path);
    this.dropReferences(path);
    if (this.history.delete(path)) await this.saveHistoryMeta();
    this.emit({ type: "notes-changed" });
  }

  /**
   * Renames (or moves) a note and propagates the change through wikilinks in
   * other notes (Obsidian-style rename propagation). Returns the final path.
   */
  async renameNote(from: string, to: string): Promise<string> {
    const content = this.notes.get(from);
    if (content === undefined) throw new VaultError(`Note not found: ${from}`);
    const validation = validatePath(to);
    if (!validation.ok) throw new VaultError(validation.error ?? "Invalid path");
    const normalized = normalizeNotePath(to);
    if (normalized === from) return from;
    if (this.notes.has(normalized) || this.files.has(normalized)) {
      throw new VaultError(`A file already exists at ${normalized}`);
    }
    if (isDescendant(normalized, from)) {
      throw new VaultError("Cannot move a note inside itself");
    }

    // 1. Propagate links first, while `from` still resolves in the index.
    //    Self-references inside `from` are updated too; the rewritten
    //    content travels with the file in step 2.
    const sameFolder = parentPath(from) === parentPath(normalized);
    const newTargetText = sameFolder
      ? baseName(stripMdExtension(normalized))
      : stripMdExtension(normalized);
    for (const otherPath of this.notePaths()) {
      const rewritten = this.rewriteLinksTo(otherPath, from, newTargetText);
      if (rewritten !== null) this.notes.set(otherPath, rewritten);
    }

    // 2. Move the file (content may include rewritten self-links).
    const finalContent = this.notes.get(from) ?? "";
    await this.adapter.writeFile(normalized, encodeText(finalContent));
    await this.adapter.deleteFile(from);
    this.files.delete(from);
    this.files.add(normalized);
    this.notes.delete(from);
    this.notes.set(normalized, finalContent);

    // 3. Carry version history over to the new path.
    const fromHistory = this.history.get(from);
    if (fromHistory) {
      this.history.delete(from);
      this.history.set(normalized, fromHistory);
      await this.saveHistoryMeta();
    }

    this.rebuildIndexes();
    this.emit({ type: "notes-changed" });
    this.emit({ type: "note-renamed", from, to: normalized });
    this.emit({ type: "note-changed", path: normalized });
    return normalized;
  }

  /**
   * Rewrites every wikilink in note `path` that resolves to `oldPath`,
   * replacing the target with `newTargetText`. Returns the new content, or
   * null when nothing changed.
   */
  private rewriteLinksTo(path: string, oldPath: string, newTargetText: string): string | null {
    const content = this.notes.get(path);
    if (content === undefined) return null;
    const normalized = content.replace(/\r\n/g, "\n");
    const { body, bodyOffset } = splitFrontmatterOffsets(normalized);
    const links = extractWikiLinks(body);
    if (links.length === 0) return null;

    const byPath = new Set(this.notes.keys());
    const byBase = this.basemap();
    let changed = false;
    // Apply edits back-to-front so earlier offsets stay valid. All link
    // offsets are body-relative; the frontmatter prefix is untouched.
    let out = body;
    const sorted = [...links].sort((a, b) => b.start - a.start);
    for (const link of sorted) {
      const resolved = resolveLink(link.target, path, byPath, byBase);
      if (resolved !== oldPath) continue;
      const inner = rebuildLinkInner(link, newTargetText);
      if (inner === null) continue;
      const open = link.embed ? link.start + 3 : link.start + 2;
      const close = link.end - 2;
      out = out.slice(0, open) + inner + out.slice(close);
      changed = true;
    }
    if (!changed) return null;
    return normalized.slice(0, bodyOffset) + out;
  }

  /** Creates an (possibly empty) folder. */
  async createFolder(path: string): Promise<void> {
    const validation = validatePath(path, true);
    if (!validation.ok) throw new VaultError(validation.error ?? "Invalid folder path");
    if (this.files.has(path)) throw new VaultError(`A file exists at ${path}`);
    if (!this.emptyFolders.has(path)) {
      this.emptyFolders.add(path);
      await this.saveFoldersMeta();
      this.emit({ type: "notes-changed" });
    }
  }

  /**
   * Renames a folder and moves everything inside it. All targets are
   * validated up front so a collision never leaves a partial move behind.
   */
  async renameFolder(from: string, to: string): Promise<void> {
    const fromValidation = validatePath(from, true);
    if (!fromValidation.ok) throw new VaultError(fromValidation.error ?? "Invalid folder path");
    const toValidation = validatePath(to, true);
    if (!toValidation.ok) throw new VaultError(toValidation.error ?? "Invalid folder path");
    if (from === to) return;
    if (!this.folders().includes(from)) throw new VaultError(`Folder not found: ${from}`);
    if (isDescendant(from, to)) throw new VaultError("Cannot move a folder inside itself");
    if (this.files.has(to)) throw new VaultError(`A file exists at ${to}`);

    const map = (path: string): string => (path === from ? to : `${to}${path.slice(from.length)}`);

    // Pre-check every target for collisions (files, notes, folders).
    const sourcePaths = [
      ...[...this.files].filter((p) => p === from || isDescendant(from, p)),
      ...[...this.emptyFolders].filter((f) => f === from || isDescendant(from, f)),
    ];
    const taken = new Set([...this.files, ...this.notes.keys(), ...this.emptyFolders]);
    for (const source of sourcePaths) {
      const target = map(source);
      if (taken.has(target)) {
        throw new VaultError(`Cannot rename: ${target} already exists`);
      }
      taken.add(target);
    }

    // Move empty-folder markers.
    const markers = [...this.emptyFolders].filter((f) => f === from || isDescendant(from, f));
    for (const marker of markers) {
      this.emptyFolders.delete(marker);
      this.emptyFolders.add(map(marker));
    }
    await this.saveFoldersMeta();

    // Move notes (renameNote handles link propagation); non-md files move raw.
    const notesToMove = [...this.notes.keys()]
      .filter((p) => p === from || isDescendant(from, p))
      .sort();
    for (const note of notesToMove) {
      await this.renameNote(note, map(note));
    }
    const otherFiles = [...this.files].filter(
      (p) => (p === from || isDescendant(from, p)) && !isNotePath(p),
    );
    for (const file of otherFiles) {
      const data = await this.adapter.readFile(file);
      if (data === null) continue;
      await this.adapter.writeFile(map(file), data);
      await this.adapter.deleteFile(file);
      this.files.delete(file);
      this.files.add(map(file));
    }

    this.emit({ type: "notes-changed" });
  }

  /** Deletes a folder and everything inside it, recursively. */
  async deleteFolder(path: string): Promise<void> {
    const victims = [...this.files].filter((p) => p === path || isDescendant(path, p));
    const deletedNotes = new Set<string>();
    for (const file of victims) {
      await this.adapter.deleteFile(file);
      this.files.delete(file);
      if (this.notes.has(file)) {
        this.notes.delete(file);
        this.searchIndex.remove(file);
        this.linkIndex.notes.delete(file);
        deletedNotes.add(file);
      }
    }
    for (const folder of [...this.emptyFolders]) {
      if (folder === path || isDescendant(path, folder)) this.emptyFolders.delete(folder);
    }
    await this.saveFoldersMeta();
    for (const note of deletedNotes) this.dropReferences(note);
    this.emit({ type: "notes-changed" });
  }

  /**
   * Removes every reference to a deleted note path from other entries:
   * incoming lists are filtered and outgoing links become broken.
   */
  private dropReferences(deletedPath: string): void {
    for (const entry of this.linkIndex.notes.values()) {
      entry.incoming = entry.incoming.filter((p) => p !== deletedPath);
      for (const link of entry.outgoing) {
        if (link.resolved === deletedPath) {
          link.resolved = null;
          entry.broken.push(link);
        }
      }
    }
  }

  // ------------------------------------------------------------- indexing

  /**
   * Re-indexes a single note: recomputes its outgoing links (resolved
   * against the vault), tags and search terms, then fixes the incoming
   * lists and tag map of old and new targets.
   */
  private reindexNote(path: string): void {
    const content = this.notes.get(path);
    if (content === undefined) return;
    const fresh = buildLinkIndex(new Map([[path, content]])).notes.get(path);
    if (!fresh) return;

    const byPath = new Set(this.notes.keys());
    const byBase = this.basemap();
    const resolved = fresh.outgoing.map((link) => {
      const target = resolveLink(link.target, path, byPath, byBase);
      let headingResolved = true;
      if (target !== null && link.heading !== undefined) {
        // Heading existence needs the target's body; cheap enough to recompute.
        const targetContent = this.notes.get(target);
        headingResolved =
          targetContent === undefined
            ? false
            : headingSetOf(targetContent).has(link.heading.toLowerCase());
      }
      return { ...link, resolved: target, headingResolved };
    });
    fresh.outgoing = resolved;
    fresh.broken = resolved.filter((l) => l.resolved === null);

    const old = this.linkIndex.notes.get(path);
    this.linkIndex.notes.set(path, fresh);
    this.searchIndex.add(path, content);

    if (old) {
      for (const link of old.outgoing) {
        if (link.resolved === path) {
          const target = this.linkIndex.notes.get(link.resolved);
          if (target) target.incoming = target.incoming.filter((p) => p !== path);
        }
      }
      for (const [tag, list] of [...this.linkIndex.tags]) {
        const filtered = list.filter((p) => p !== path);
        if (filtered.length === 0) this.linkIndex.tags.delete(tag);
        else this.linkIndex.tags.set(tag, filtered);
      }
    }

    for (const link of fresh.outgoing) {
      if (link.resolved !== null && link.resolved !== path) {
        const target = this.linkIndex.notes.get(link.resolved);
        if (target && !target.incoming.includes(path)) target.incoming.push(path);
      }
    }
    for (const tag of fresh.tags) {
      const key = tag.toLowerCase();
      const list = this.linkIndex.tags.get(key) ?? [];
      if (!list.includes(path)) list.push(path);
      this.linkIndex.tags.set(key, list);
    }
  }

  /** Basename -> paths lookup used for wikilink resolution. */
  private basemap(): Map<string, string[]> {
    const byBase = new Map<string, string[]>();
    for (const path of this.notes.keys()) {
      const key = baseName(stripMdExtension(path)).toLowerCase();
      const list = byBase.get(key) ?? [];
      list.push(path);
      byBase.set(key, list);
    }
    return byBase;
  }

  // ------------------------------------------------------------- events

  subscribe(listener: VaultListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: VaultEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

// ---------------------------------------------------------------- helpers

function isNotePath(path: string): boolean {
  return path.toLowerCase().endsWith(NOTE_EXTENSION);
}

function normalizeNotePath(path: string): string {
  const trimmed = path.trim().replace(/\\/g, "/");
  return trimmed.toLowerCase().endsWith(NOTE_EXTENSION) ? trimmed : `${trimmed}${NOTE_EXTENSION}`;
}

/** Splits content into frontmatter/body and reports the body's offset. */
function splitFrontmatterOffsets(content: string): { body: string; bodyOffset: number } {
  const { body } = stripFrontmatter(content);
  return { body, bodyOffset: content.length - body.length };
}

function headingSetOf(content: string): Set<string> {
  const { body } = stripFrontmatter(content);
  const set = new Set<string>();
  const re = /^#{1,6}\s+(.+?)\s*#*\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) set.add(m[1].toLowerCase());
  return set;
}

/**
 * Rebuilds the inner text of a wikilink with a new target, preserving
 * heading and alias parts. Returns null when the result would be invalid.
 */
function rebuildLinkInner(
  link: { target: string; heading?: string; alias?: string },
  newTarget: string,
): string | null {
  let inner = newTarget;
  if (link.heading) inner += `#${link.heading}`;
  if (link.alias) inner += `|${link.alias}`;
  return inner;
}
