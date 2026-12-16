/**
 * Wikilink parsing for Obsidian-compatible syntax.
 *
 * Supported forms:
 *   [[Note]]                 [[Note|Alias]]
 *   [[Note#Heading]]         [[Note#Heading|Alias]]
 *   ![[Note]]                ![[image.png]]
 *   ![[Note#Heading]]
 *
 * Code fences, inline code spans and escaped brackets are ignored.
 * Pure module: no DOM, no storage — fully unit-testable.
 */

export interface WikiLink {
  /** Full raw text between the brackets, e.g. "Note#Heading|Alias". */
  raw: string;
  /** Note target without heading or extension normalization, e.g. "Note". */
  target: string;
  /** Heading part without the leading "#", if present. */
  heading?: string;
  /** Display alias after "|", if present. */
  alias?: string;
  /** True when the link is an embed ("![[...]]"). */
  embed: boolean;
  /** Offset of the opening "[[" in the source text. */
  start: number;
  /** Offset just past the closing "]]". */
  end: number;
  /** Text shown to the reader (alias if given, else target). */
  display: string;
}

const TAG_CHAR = /[A-Za-z0-9_\-/]/;

/**
 * Splits content into frontmatter and body. Frontmatter must start at
 * offset 0 with a "---" line. Returns the body with frontmatter removed
 * (offsets in the body are relative to the returned string).
 */
export function stripFrontmatter(content: string): { frontmatter: string | null; body: string } {
  const normalized = content.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n") && normalized !== "---") {
    return { frontmatter: null, body: normalized };
  }
  const lines = normalized.split("\n");
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line === "---" || line === "...\n" || line === "...") {
      return {
        frontmatter: lines.slice(1, i).join("\n"),
        body: lines.slice(i + 1).join("\n"),
      };
    }
  }
  // Unterminated frontmatter: treat whole file as body.
  return { frontmatter: null, body: normalized };
}

/**
 * Scans a markdown document for wikilinks and embeds.
 * Skips fenced code blocks, inline code spans, and backslash-escaped brackets.
 */
export function extractWikiLinks(content: string): WikiLink[] {
  const text = content.replace(/\r\n/g, "\n");
  const links: WikiLink[] = [];
  let i = 0;
  let inFence = false;
  let fenceMarker = "";
  const n = text.length;

  while (i < n) {
    const ch = text[i];

    // Line-start tracking for fences.
    const atLineStart = i === 0 || text[i - 1] === "\n";

    if (atLineStart && (ch === "`" || ch === "~")) {
      let len = 1;
      while (i + len < n && text[i + len] === ch) len++;
      const marker = text.slice(i, i + len);
      if (len >= 3) {
        if (!inFence) {
          inFence = true;
          fenceMarker = marker[0];
          // Skip to end of the fence line.
          while (i < n && text[i] !== "\n") i++;
          continue;
        } else if (marker[0] === fenceMarker) {
          inFence = false;
          fenceMarker = "";
          while (i < n && text[i] !== "\n") i++;
          continue;
        }
      }
    }

    if (inFence) {
      // Still inside a fenced block: skip whole lines quickly.
      if (text[i] === "\n") i++;
      else while (i < n && text[i] !== "\n") i++;
      continue;
    }

    // Inline code span: skip until closing backtick run.
    if (ch === "`") {
      let len = 1;
      while (i + len < n && text[i + len] === "`") len++;
      const close = text.indexOf("`".repeat(len), i + len);
      if (close !== -1) {
        i = close + len;
        continue;
      }
      i += len;
      continue;
    }

    // Escaped character.
    if (ch === "\\" && i + 1 < n) {
      i += 2;
      continue;
    }

    // Embed or link.
    const isEmbed = ch === "!" && text[i + 1] === "[" && text[i + 2] === "[";
    const isLink = !isEmbed && ch === "[" && text[i + 1] === "[";
    if (isEmbed || isLink) {
      // Content starts after "![[": i+3 for embeds, i+2 for plain links.
      const contentStart = isEmbed ? i + 3 : i + 2;
      const close = findClosing(text, contentStart);
      if (close !== -1) {
        const raw = text.slice(contentStart, close);
        const parsed = parseLinkTarget(raw);
        if (parsed !== null) {
          links.push({
            ...parsed,
            embed: isEmbed,
            start: i,
            end: close + 2,
            display: parsed.alias ?? parsed.target,
          });
          i = close + 2;
          continue;
        }
      }
    }

    i++;
  }

  return links;
}

/** Finds the index of the "]]" that closes a wikilink body starting at `from`. */
function findClosing(text: string, from: number): number {
  let i = from;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < n) {
      i += 2;
      continue;
    }
    if (ch === "]" && text[i + 1] === "]") {
      return i;
    }
    // A nested "[[" usually means malformed nesting; stop at it to avoid runaway scans.
    if (ch === "[" && text[i + 1] === "[") {
      return -1;
    }
    i++;
  }
  return -1;
}

/** Parses "target#heading|alias" into structured parts. Returns null when empty. */
export function parseLinkTarget(
  raw: string,
): Omit<WikiLink, "embed" | "start" | "end" | "display"> | null {
  let rest = raw.trim();
  if (rest.length === 0) return null;

  let alias: string | undefined;
  const pipe = rest.indexOf("|");
  if (pipe !== -1) {
    alias = rest.slice(pipe + 1).trim();
    rest = rest.slice(0, pipe).trim();
    if (rest.length === 0) return null;
  }

  let heading: string | undefined;
  const hash = rest.indexOf("#");
  if (hash !== -1) {
    heading = rest.slice(hash + 1).trim();
    rest = rest.slice(0, hash).trim();
    if (heading.length === 0) heading = undefined;
  }

  if (rest.length === 0) return null;
  return { raw, target: rest, heading, alias };
}

/**
 * Extracts inline #tags from markdown body text.
 * Rules (Obsidian-compatible subset):
 *  - "#" must be preceded by start-of-line or whitespace.
 *  - Tag chars: letters, digits, "_", "-", "/".
 *  - ATX headings ("# Title") are not tags.
 *  - Code spans and fenced code blocks are skipped.
 */
export function extractTags(body: string): string[] {
  const text = body.replace(/\r\n/g, "\n");
  const tags: string[] = [];
  let i = 0;
  let inFence = false;
  let fenceChar = "";
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    const atLineStart = i === 0 || text[i - 1] === "\n";

    if (atLineStart && (ch === "`" || ch === "~")) {
      let len = 1;
      while (i + len < n && text[i + len] === ch) len++;
      if (len >= 3) {
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
        } else if (ch === fenceChar) {
          inFence = false;
        }
        while (i < n && text[i] !== "\n") i++;
        continue;
      }
    }

    if (inFence) {
      if (text[i] === "\n") i++;
      else while (i < n && text[i] !== "\n") i++;
      continue;
    }

    if (ch === "`") {
      let len = 1;
      while (i + len < n && text[i + len] === "`") len++;
      const close = text.indexOf("`".repeat(len), i + len);
      i = close !== -1 ? close + len : i + len;
      continue;
    }

    if (ch === "#" && (i === 0 || /[\s]/.test(text[i - 1]))) {
      // Skip ATX headings: "# " with space after.
      if (text[i + 1] === " " || text[i + 1] === "\t" || i + 1 >= n) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < n && TAG_CHAR.test(text[j])) j++;
      if (j > i + 1) {
        tags.push(text.slice(i + 1, j));
        i = j;
        continue;
      }
    }

    i++;
  }

  return tags;
}

/** Extracts ATX headings (and setext H1/H2 bodies) outside code fences. */
export function extractHeadings(body: string): { level: number; text: string; line: number }[] {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const headings: { level: number; text: string; line: number }[] = [];
  let inFence = false;
  let fenceChar = "";

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const trimmed = line.trimStart();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      const ch = trimmed[0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;

    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      headings.push({ level: m[1].length, text: m[2], line: idx });
      continue;
    }
    // Setext headings.
    if (/^(===+)\s*$/.test(line) && idx > 0 && lines[idx - 1].trim().length > 0) {
      headings.push({ level: 1, text: lines[idx - 1].trim(), line: idx - 1 });
      continue;
    }
    if (/^(---+)\s*$/.test(line) && idx > 0 && lines[idx - 1].trim().length > 0) {
      headings.push({ level: 2, text: lines[idx - 1].trim(), line: idx - 1 });
    }
  }
  return headings;
}
