/**
 * Unlinked mentions: notes whose title appears as plain text in a note but is
 * not connected to it with a wikilink. Obsidian surfaces these so you can
 * turn a casual mention into a real link.
 *
 * Matching is case-insensitive with word-boundary checks (so "Note" matches
 * "Note" but not "Notebook"). A note already linked from the source note is
 * excluded entirely (v1 semantics: per-note, not per-occurrence).
 */

import { stripFrontmatter } from "./wikilinks.js";
import { baseName, stripMdExtension } from "./filetree.js";

export interface UnlinkedMention {
  /** Path of the mentioned note. */
  path: string;
  /** Display title (basename without extension). */
  title: string;
  /** Context snippet around the first mention. */
  snippet: string;
}

const SNIPPET_RADIUS = 40;

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

/** Case-insensitive occurrences of `needle` in `haystack` at word boundaries. */
export function findMentionPositions(haystack: string, needle: string): number[] {
  const positions: number[] = [];
  if (needle.length === 0) return positions;
  const lowerHay = haystack.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  let idx = lowerHay.indexOf(lowerNeedle);
  while (idx !== -1) {
    const before = idx > 0 ? haystack[idx - 1] : "";
    const afterIdx = idx + needle.length;
    const after = afterIdx < haystack.length ? haystack[afterIdx] : "";
    if ((!before || !isWordChar(before)) && (!after || !isWordChar(after))) {
      positions.push(idx);
    }
    idx = lowerHay.indexOf(lowerNeedle, idx + 1);
  }
  return positions;
}

function snippetAround(text: string, pos: number): string {
  const start = Math.max(0, pos - SNIPPET_RADIUS);
  const end = Math.min(text.length, pos + SNIPPET_RADIUS * 2);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${text.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
}

/**
 * Finds unlinked mentions of other notes within `content`.
 * @param notePath path of the note being read (excluded from results).
 * @param content full markdown content of that note.
 * @param allNotes map of every note path -> content.
 * @param linkedPaths paths already linked (resolved) from notePath.
 */
export function findUnlinkedMentions(
  notePath: string,
  content: string,
  allNotes: ReadonlyMap<string, string>,
  linkedPaths: ReadonlySet<string>,
): UnlinkedMention[] {
  const { body } = stripFrontmatter(content);
  const mentions: UnlinkedMention[] = [];

  for (const [path] of allNotes) {
    if (path === notePath) continue;
    if (linkedPaths.has(path)) continue;
    const title = baseName(stripMdExtension(path));
    if (title.length === 0) continue;
    const positions = findMentionPositions(body, title);
    if (positions.length === 0) continue;
    mentions.push({
      path,
      title,
      snippet: snippetAround(body, positions[0]),
    });
  }

  // Most-mentioned first, then alphabetical.
  mentions.sort((a, b) => {
    const ac = findMentionPositions(body, a.title).length;
    const bc = findMentionPositions(body, b.title).length;
    return bc - ac || a.title.localeCompare(b.title);
  });
  return mentions;
}
