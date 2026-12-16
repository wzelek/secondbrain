/**
 * Note statistics: word/character counts and outline extraction.
 * Counts approximate the rendered text (frontmatter, code fences and
 * markdown punctuation are excluded). CJK characters count as words.
 */

import { extractHeadings, stripFrontmatter } from "./wikilinks.js";

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** Strips frontmatter, code fences and common markdown syntax. */
export function visibleText(content: string): string {
  const { body } = stripFrontmatter(content);
  const lines = body.split("\n");
  const out: string[] = [];
  let inFence = false;
  for (const line of lines) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    out.push(line);
  }
  let text = out.join("\n");
  text = text
    .replace(/!\[\[[^\]]*\]\]/g, " ") // embeds
    .replace(/\[\[([^\]|]*\|)?([^\]|]*)\]\]/g, "$2") // wikilinks -> display text
    .replace(/! \[\[([^\]]*)\]\]/g, " ")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/`{1,3}([^`]*)`{1,3}/g, "$1") // inline/fenced code content
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1") // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links
    .replace(/^#{1,6}\s+/gm, "") // heading markers
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, "") // task markers
    .replace(/^\s*[-*+]\s+/gm, "") // list markers
    .replace(/^\s*\d+[.)]\s+/gm, "") // ordered list markers
    .replace(/^\s*>\s?/gm, "") // blockquote markers
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, "$1") // emphasis
    .replace(/---+|\*\*\*+|___+/g, " "); // horizontal rules
  return text;
}

export interface NoteStats {
  words: number;
  characters: number;
  charactersNoSpaces: number;
  lines: number;
  readingMinutes: number;
}

export function computeStats(content: string): NoteStats {
  const text = visibleText(content);
  const words = countWords(text);
  const characters = text.length;
  const charactersNoSpaces = text.replace(/\s+/gu, "").length;
  const lines = content.replace(/\r\n/g, "\n").split("\n").length;
  return {
    words,
    characters,
    charactersNoSpaces,
    lines,
    readingMinutes: Math.max(1, Math.round(words / 200)),
  };
}

export function countWords(text: string): number {
  let count = 0;
  let inWord = false;
  for (const ch of text) {
    if (CJK.test(ch)) {
      if (inWord) count++;
      inWord = false;
      count++;
      continue;
    }
    if (/[\p{L}\p{N}'’-]/u.test(ch)) {
      inWord = true;
    } else if (inWord) {
      count++;
      inWord = false;
    }
  }
  if (inWord) count++;
  return count;
}

export interface OutlineItem {
  level: number;
  text: string;
  line: number;
}

export function extractOutline(content: string): OutlineItem[] {
  const { body } = stripFrontmatter(content);
  return extractHeadings(body);
}
