/**
 * Link index: resolves wikilinks between notes and computes backlinks,
 * broken links and tag maps. Pure functions over note content — testable
 * without storage or UI.
 */

import {
  extractHeadings,
  extractTags,
  extractWikiLinks,
  stripFrontmatter,
  type WikiLink,
} from "./wikilinks.js";
import { baseName, stripMdExtension } from "./filetree.js";

export interface NoteIndexEntry {
  path: string;
  /** Outgoing links (embeds included), resolved where possible. */
  outgoing: ResolvedWikiLink[];
  /** Paths of notes that link to this note. */
  incoming: string[];
  /** Outgoing links whose target note does not exist. */
  broken: ResolvedWikiLink[];
  /** Inline #tags found in the body. */
  tags: string[];
  /** Title used for display: file base name without extension. */
  title: string;
}

export interface ResolvedWikiLink extends WikiLink {
  /** Resolved note path, or null when unresolved. */
  resolved: string | null;
  /** Whether the target heading exists in the resolved note. */
  headingResolved: boolean;
}

export interface LinkIndex {
  /** Keyed by note path. */
  notes: Map<string, NoteIndexEntry>;
  /** tag (lowercased) -> note paths using it. */
  tags: Map<string, string[]>;
}

interface NoteData {
  path: string;
  body: string;
  headings: Set<string>;
}

/**
 * Builds the full link index for a set of notes.
 * @param notes map of vault path -> full markdown content (markdown notes only).
 */
export function buildLinkIndex(notes: Map<string, string>): LinkIndex {
  const data = new Map<string, NoteData>();
  // Basename lookup table for resolution (keyed by lowercased basename, no extension).
  const byPath = new Set<string>();
  const byBase = new Map<string, string[]>();

  for (const [path, content] of notes) {
    const { body } = stripFrontmatter(content);
    const headings = new Set(extractHeadings(body).map((h) => h.text.toLowerCase()));
    data.set(path, { path, body, headings });
    byPath.add(path);
    pushUnique(byBase, baseName(stripMdExtension(path)).toLowerCase(), path);
  }

  // Resolve links per note.
  const index: LinkIndex = { notes: new Map(), tags: new Map() };

  for (const [path, note] of data) {
    const links = extractWikiLinks(note.body);
    const resolvedLinks: ResolvedWikiLink[] = [];
    for (const link of links) {
      const resolved = resolveLink(link.target, path, byPath, byBase);
      let headingResolved = true;
      if (resolved !== null && link.heading !== undefined) {
        headingResolved = data.get(resolved)?.headings.has(link.heading.toLowerCase()) ?? false;
      }
      resolvedLinks.push({ ...link, resolved, headingResolved });
    }
    index.notes.set(path, {
      path,
      outgoing: resolvedLinks,
      incoming: [],
      broken: resolvedLinks.filter((l) => l.resolved === null),
      tags: extractTags(note.body),
      title: baseName(stripMdExtension(path)),
    });
  }

  // Backlinks + tag map.
  for (const [path, entry] of index.notes) {
    for (const link of entry.outgoing) {
      if (link.resolved !== null && link.resolved !== path) {
        const target = index.notes.get(link.resolved);
        if (target && !target.incoming.includes(path)) target.incoming.push(path);
      }
    }
    for (const tag of entry.tags) {
      const key = tag.toLowerCase();
      const list = index.tags.get(key) ?? [];
      if (!list.includes(path)) list.push(path);
      index.tags.set(key, list);
    }
  }

  return index;
}

function pushUnique(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key) ?? [];
  if (!list.includes(value)) list.push(value);
  map.set(key, list);
}

/**
 * Obsidian-style resolution:
 *  1. exact path match (with or without .md)
 *  2. path relative to the linking note's folder
 *  3. basename match (case-insensitive)
 *  4. shortest path among multiple basename matches
 * Returns null when unresolvable.
 */
export function resolveLink(
  target: string,
  fromPath: string,
  byPath: ReadonlySet<string>,
  byBase: ReadonlyMap<string, string[]>,
): string | null {
  const normalized = stripMdExtension(target);

  // 1. Exact path (try with and without .md).
  if (byPath.has(normalized)) return normalized;
  if (byPath.has(`${normalized}.md`)) return `${normalized}.md`;

  // 2. Relative to the linking note's folder.
  const fromFolder = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
  if (fromFolder) {
    const rel = `${fromFolder}/${normalized}`;
    if (byPath.has(rel)) return rel;
    if (byPath.has(`${rel}.md`)) return `${rel}.md`;
  }

  // 3. Basename match.
  const candidates = byBase.get(baseName(normalized).toLowerCase());
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  // 4. Shortest path wins (Obsidian "shortest path when possible").
  return [...candidates].sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
}

/** All notes that contain a broken link, for the broken-links view. */
export function allBrokenLinks(index: LinkIndex): { from: string; link: ResolvedWikiLink }[] {
  const out: { from: string; link: ResolvedWikiLink }[] = [];
  for (const entry of index.notes.values()) {
    for (const link of entry.broken) out.push({ from: entry.path, link });
  }
  return out;
}
