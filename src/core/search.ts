/**
 * Full-text search index for the vault.
 *
 * Web-compatible inverted index (the "equivalent indexing engine" called for
 * in the plan; a SQLite FTS5 adapter plugs in for the desktop build).
 * Supports: bare terms, "quoted phrases", tag: filters, file: filters.
 * All terms are AND-combined. Scoring favours title hits and term frequency.
 */

import { stripFrontmatter } from "./wikilinks.js";
import { baseName, stripMdExtension } from "./filetree.js";

export interface SearchMatch {
  start: number;
  end: number;
}

export interface SearchHit {
  path: string;
  title: string;
  score: number;
  /** Matches in the body snippet region, relative to the snippet text. */
  snippet: string;
  matches: SearchMatch[];
}

interface NoteRecord {
  path: string;
  title: string;
  body: string;
  /** term -> positions in the searchable text (title prefixed). */
  terms: Map<string, number[]>;
  /** Searchable text: "title\n\nbody". */
  text: string;
  tags: string[];
}

const WORD_RE = /[\p{L}\p{N}_]+/gu;

function tokenize(text: string): string[] {
  return text.match(WORD_RE) ?? [];
}

export class SearchIndex {
  private notes = new Map<string, NoteRecord>();

  get size(): number {
    return this.notes.size;
  }

  add(path: string, content: string): void {
    const { body } = stripFrontmatter(content);
    const title = baseName(stripMdExtension(path));
    const text = `${title}\n\n${body}`;
    const terms = new Map<string, number[]>();
    const words = tokenize(text);
    for (let i = 0; i < words.length; i++) {
      const term = words[i].toLowerCase();
      const list = terms.get(term);
      if (list) list.push(i);
      else terms.set(term, [i]);
    }
    const tags = (body.match(/(^|\s)#([\p{L}\p{N}_\-/]+)/gu) ?? []).map((t) =>
      t.replace(/(^|\s)#/u, "").toLowerCase(),
    );
    this.notes.set(path, { path, title, body, terms, text, tags: [...new Set(tags)] });
  }

  remove(path: string): void {
    this.notes.delete(path);
  }

  clear(): void {
    this.notes.clear();
  }

  paths(): string[] {
    return [...this.notes.keys()];
  }

  /**
   * Runs a query. Grammar (whitespace-separated, AND-combined):
   *   term            single word (prefix matching on the last token)
   *   "quoted phrase" exact phrase
   *   tag:foo         note must carry tag foo
   *   file:foo        path must contain foo
   */
  query(raw: string, limit = 50): SearchHit[] {
    const { terms, phrases, tagFilters, fileFilters } = parseQuery(raw);
    if (
      terms.length === 0 &&
      phrases.length === 0 &&
      tagFilters.length === 0 &&
      fileFilters.length === 0
    ) {
      return [];
    }
    const hits: SearchHit[] = [];
    for (const note of this.notes.values()) {
      if (!matchesFilters(note, tagFilters, fileFilters)) continue;
      let score = 0;
      let ok = true;
      for (const term of terms) {
        const count = note.terms.get(term)?.length ?? 0;
        if (count === 0) {
          // Allow prefix match on the final token (quick switcher behaviour).
          if (!hasPrefixMatch(note, term)) {
            ok = false;
            break;
          }
          score += 0.5;
          continue;
        }
        score += Math.min(count, 10);
        if (note.title.toLowerCase().includes(term)) score += 5;
      }
      if (!ok) continue;
      for (const phrase of phrases) {
        const idx = note.text.toLowerCase().indexOf(phrase.toLowerCase());
        if (idx === -1) {
          ok = false;
          break;
        }
        score += 8;
      }
      if (!ok) continue;
      hits.push({
        path: note.path,
        title: note.title,
        score,
        snippet: buildSnippet(note, terms, phrases),
        matches: [],
      });
    }
    hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return hits.slice(0, limit);
  }
}

function hasPrefixMatch(note: NoteRecord, term: string): boolean {
  if (term.length < 2) return false;
  for (const key of note.terms.keys()) {
    if (key.startsWith(term)) return true;
  }
  return false;
}

interface ParsedQuery {
  terms: string[];
  phrases: string[];
  tagFilters: string[];
  fileFilters: string[];
}

export function parseQuery(raw: string): ParsedQuery {
  const terms: string[] = [];
  const phrases: string[] = [];
  const tagFilters: string[] = [];
  const fileFilters: string[] = [];
  const re = /"([^"]*)"|(\S+)/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (m[1] !== undefined) {
      phrases.push(m[1]);
      continue;
    }
    const token = m[2];
    if (token.startsWith("tag:")) {
      tagFilters.push(token.slice(4).toLowerCase());
    } else if (token.startsWith("file:")) {
      fileFilters.push(token.slice(5).toLowerCase());
    } else {
      terms.push(token.toLowerCase());
    }
  }
  return { terms, phrases, tagFilters, fileFilters };
}

function matchesFilters(note: NoteRecord, tagFilters: string[], fileFilters: string[]): boolean {
  for (const tag of tagFilters) {
    if (!note.tags.some((t) => t === tag || t.startsWith(`${tag}/`))) return false;
  }
  for (const f of fileFilters) {
    if (!note.path.toLowerCase().includes(f)) return false;
  }
  return true;
}

const SNIPPET_RADIUS = 60;

function buildSnippet(note: NoteRecord, terms: string[], phrases: string[]): string {
  const lower = note.text.toLowerCase();
  let pos = -1;
  for (const phrase of phrases) {
    pos = lower.indexOf(phrase.toLowerCase());
    if (pos !== -1) break;
  }
  if (pos === -1) {
    for (const term of terms) {
      pos = lower.indexOf(term);
      if (pos !== -1) break;
    }
  }
  if (pos === -1) return note.text.slice(0, SNIPPET_RADIUS * 2);
  const start = Math.max(0, pos - SNIPPET_RADIUS);
  const end = Math.min(note.text.length, pos + SNIPPET_RADIUS * 2);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < note.text.length ? "…" : "";
  return `${prefix}${note.text.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
}
