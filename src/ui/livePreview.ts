/**
 * Live-preview styling inside the CodeMirror editor.
 *
 * The pure part (`computeLivePreview`) turns document text into decoration
 * descriptors — fully unit-testable. The ViewPlugin part turns descriptors
 * into CodeMirror decorations. Styling enhances the source in place (Obsidian
 * keeps markers visible in live preview); full WYSIWYG hiding is out of scope.
 */

import { RangeSetBuilder, type Extension, type RangeSet } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { extractHeadings, extractWikiLinks, parseLinkTarget } from "../core/wikilinks.js";

export interface LivePreviewDescriptor {
  /** [from, to, className] inline marks (absolute document offsets). */
  marks: [number, number, string][];
  /** [lineNumber (0-based), className] line decorations. */
  lines: [number, string][];
}

const TASK_LINE_RE = /^\s*([-*+]|\d+[.)])\s+\[[ xX]\]/;

/**
 * Computes live-preview decorations for `docText`.
 * @param resolve optional wikilink resolver; when provided, unresolved links
 *   get the `sb-live-wikilink-broken` class.
 */
export function computeLivePreview(
  docText: string,
  resolve?: (target: string) => boolean,
): LivePreviewDescriptor {
  const marks: [number, number, string][] = [];
  const lines: [number, string][] = [];

  // Frontmatter occupies the first lines; decorations must skip it.
  const normalized = docText.replace(/\r\n/g, "\n");
  let lineOffset = 0;
  let charOffset = 0;
  let body = normalized;
  if (normalized.startsWith("---\n")) {
    const openingEnd = normalized.indexOf("\n") + 1;
    const closeIdx = findFrontmatterEnd(normalized.slice(openingEnd));
    if (closeIdx !== -1) {
      const lines = normalized.slice(openingEnd).split("\n");
      body = lines.slice(closeIdx + 1).join("\n");
      charOffset = normalized.length - body.length;
      lineOffset = normalized.slice(0, charOffset).split("\n").length - 1;
    }
  }

  // Wikilinks & embeds.
  for (const link of extractWikiLinks(body)) {
    const from = charOffset + link.start;
    const to = charOffset + link.end;
    let cls = link.embed ? "sb-live-embed" : "sb-live-wikilink";
    if (!link.embed && resolve) {
      const parsed = parseLinkTarget(link.raw);
      const ok = parsed !== null && resolve(parsed.target);
      if (!ok) cls += " sb-live-wikilink-broken";
    }
    marks.push([from, to, cls]);
  }

  // Headings (line-level styling per level).
  for (const heading of extractHeadings(body)) {
    lines.push([lineOffset + heading.line, `sb-live-h${Math.min(heading.level, 6)}`]);
  }

  // Task list lines.
  const bodyLines = body.split("\n");
  for (let i = 0; i < bodyLines.length; i++) {
    if (TASK_LINE_RE.test(bodyLines[i])) {
      lines.push([lineOffset + i, "sb-live-task"]);
    }
  }

  return { marks, lines };
}

function findFrontmatterEnd(bodyAfterOpening: string): number {
  const lines = bodyAfterOpening.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === "---" || lines[i] === "...") return i;
  }
  return -1;
}

/** Builds CodeMirror decorations from a descriptor. */
export function buildDecorations(
  view: EditorView,
  descriptor: LivePreviewDescriptor,
): RangeSet<Decoration> {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;

  // RangeSetBuilder requires additions in ascending position order, so marks
  // and line decorations are merged into one sorted list first.
  type Entry = { from: number; to: number; deco: Decoration };
  const entries: Entry[] = [];

  for (const [from, to, cls] of descriptor.marks) {
    if (from < 0 || to > doc.length || from >= to) continue;
    entries.push({ from, to, deco: Decoration.mark({ class: cls }) });
  }

  const byLine = new Map<number, string[]>();
  for (const [line, cls] of descriptor.lines) {
    const list = byLine.get(line) ?? [];
    list.push(cls);
    byLine.set(line, list);
  }
  for (const [line, classes] of byLine) {
    if (line < 0 || line >= doc.lines) continue;
    const pos = doc.line(line + 1).from;
    entries.push({ from: pos, to: pos, deco: Decoration.line({ class: classes.join(" ") }) });
  }

  entries.sort((a, b) => a.from - b.from || a.to - b.to);
  for (const entry of entries) {
    builder.add(entry.from, entry.to, entry.deco);
  }

  return builder.finish();
}

/**
 * The editor extension. `resolve` enables broken-link styling.
 */
export function livePreviewExtension(resolve?: (target: string) => boolean): Extension {
  return ViewPlugin.fromClass(
    class LivePreview {
      decorations: RangeSet<Decoration>;
      private view: EditorView;

      constructor(view: EditorView) {
        this.view = view;
        this.decorations = buildDecorations(
          view,
          computeLivePreview(view.state.doc.toString(), resolve),
        );
      }

      update(update: ViewUpdate): void {
        if (update.docChanged) {
          this.decorations = buildDecorations(
            this.view,
            computeLivePreview(this.view.state.doc.toString(), resolve),
          );
        }
      }
    },
    { decorations: (value) => value.decorations },
  );
}
