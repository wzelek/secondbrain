/**
 * Markdown formatting transforms for the editor.
 *
 * Pure functions over CodeMirror's EditorState — no DOM required, so every
 * transform is unit-testable in a node environment. Each returns a
 * TransactionSpec; `commandFrom` adapts one into a CodeMirror keymap command.
 */

import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export interface TransformResult {
  transaction: TransactionSpec;
}

export type Transform = (state: EditorState) => TransformResult | null;

/**
 * Wraps the selection (or inserts an empty pair at the cursor) with the given
 * markers. Toggles off when the selection is already wrapped, or when a
 * collapsed cursor sits directly inside an existing pair.
 */
export function wrapSelection(
  state: EditorState,
  before: string,
  after = before,
): TransformResult | null {
  const range = state.selection.main;
  const doc = state.doc;
  const text = doc.sliceString(range.from, range.to);

  // Already-wrapped selection → unwrap.
  if (
    text.length >= before.length + after.length &&
    text.startsWith(before) &&
    text.endsWith(after)
  ) {
    const inner = text.slice(before.length, text.length - after.length);
    return {
      transaction: {
        changes: { from: range.from, to: range.to, insert: inner },
        selection: { anchor: range.from, head: range.from + inner.length },
        scrollIntoView: true,
      },
    };
  }

  // Collapsed cursor inside a wrapped region → unwrap that region.
  if (range.empty) {
    const line = doc.lineAt(range.from);
    const lineText = doc.sliceString(line.from, line.to);
    const col = range.from - line.from;
    const beforeText = lineText.slice(0, col);
    const afterText = lineText.slice(col);
    // Nearest opening marker fully left of the cursor…
    const li = beforeText.lastIndexOf(before);
    // …and nearest closing marker at/after the cursor.
    const ri = afterText.indexOf(after);
    if (li !== -1 && li + before.length <= col && ri !== -1) {
      const innerStart = li + before.length; // line-relative
      const innerEnd = col + ri; // line-relative
      const inner = lineText.slice(innerStart, innerEnd);
      const from = line.from + li;
      const to = line.from + innerEnd + after.length;
      return {
        transaction: {
          changes: { from, to, insert: inner },
          selection: { anchor: from, head: from + inner.length },
          scrollIntoView: true,
        },
      };
    }
  }

  // Wrap.
  const insert = `${before}${text}${after}`;
  const anchor = range.from + before.length;
  const head = range.empty ? anchor : range.from + insert.length - after.length;
  return {
    transaction: {
      changes: { from: range.from, to: range.to, insert },
      selection: { anchor, head },
      scrollIntoView: true,
    },
  };
}

const CHECKBOX_RE = /^(\s*[-*+]\s+)\[([ xX])\]\s?/;
const LIST_RE = /^(\s*)([-*+]|(\d+)([.)]))\s+/;

/** Toggles a task checkbox on the current line, or converts the line to one. */
export function toggleChecklist(state: EditorState): TransformResult | null {
  const range = state.selection.main;
  const doc = state.doc;
  const line = doc.lineAt(range.from);
  const lineText = doc.sliceString(line.from, line.to);
  const m = CHECKBOX_RE.exec(lineText);

  if (m) {
    const marker = m[1];
    const checked = m[2].toLowerCase() === "x";
    const next = checked ? "[ ]" : "[x]";
    const rest = lineText.slice(m[0].length);
    return {
      transaction: {
        changes: { from: line.from, to: line.to, insert: `${marker}${next} ${rest}` },
        selection: { anchor: Math.min(line.from + marker.length + next.length + 1, line.to) },
        scrollIntoView: true,
      },
    };
  }

  // Not a checklist: convert list item (or plain line) into a checklist item,
  // preserving the original bullet marker when there is one.
  const listMatch = LIST_RE.exec(lineText);
  const indent = listMatch ? listMatch[1] : "";
  const marker = listMatch ? listMatch[2] : "-";
  const rest = listMatch ? lineText.slice(listMatch[0].length) : lineText.replace(/^\s+/, "");
  const insert = `${indent}${marker} [ ] ${rest}`;
  return {
    transaction: {
      changes: { from: line.from, to: line.to, insert },
      selection: { anchor: line.from + insert.length },
      scrollIntoView: true,
    },
  };
}

/** Cycles the heading level of the current line: none → h1 → … → h6 → none. */
export function cycleHeading(state: EditorState): TransformResult | null {
  const range = state.selection.main;
  const doc = state.doc;
  const line = doc.lineAt(range.from);
  const lineText = doc.sliceString(line.from, line.to);
  const m = /^(#{1,6})\s+(.*)$/.exec(lineText);

  if (m) {
    const level = m[1].length;
    const content = m[2];
    if (level >= 6) {
      return {
        transaction: {
          changes: { from: line.from, to: line.to, insert: content },
          selection: { anchor: line.from + content.length },
          scrollIntoView: true,
        },
      };
    }
    const insert = `${"#".repeat(level + 1)} ${content}`;
    return {
      transaction: {
        changes: { from: line.from, to: line.to, insert },
        selection: { anchor: line.from + insert.length },
        scrollIntoView: true,
      },
    };
  }

  // Plain line → h1 (Obsidian's toggle-heading behaviour).
  const insert = `# ${lineText.replace(/^\s+/, "")}`;
  return {
    transaction: {
      changes: { from: line.from, to: line.to, insert },
      selection: { anchor: line.from + insert.length },
      scrollIntoView: true,
    },
  };
}

/**
 * Enter-key list continuation: continues "- ", "* ", "+ " or "1. " markers on
 * the next line; an empty list item ends the list instead. Returns null when
 * the cursor is elsewhere so the default Enter handling applies.
 *
 * Note: the editor delegates Enter/list continuation to @codemirror/lang-markdown's
 * built-in `insertNewlineContinueMarkup` (which also preserves checklist markers).
 * This function remains as a standalone, tested utility.
 */
export function continueList(state: EditorState): TransformResult | null {
  const range = state.selection.main;
  if (!range.empty) return null;
  const doc = state.doc;
  const line = doc.lineAt(range.from);
  if (range.from !== line.to) return null; // cursor not at line end
  const lineText = doc.sliceString(line.from, line.to);
  const m = LIST_RE.exec(lineText);
  if (!m) return null;

  const content = lineText.slice(m[0].length);
  // Empty list item → remove the marker (exit the list).
  if (content.trim().length === 0) {
    return {
      transaction: {
        changes: { from: line.from, to: line.to, insert: "" },
        selection: { anchor: line.from },
        scrollIntoView: true,
      },
    };
  }

  const indent = m[1];
  const marker = m[3] ? `${Number(m[3]) + 1}${m[4]}` : m[2];
  const insert = `\n${indent}${marker} `;
  return {
    transaction: {
      changes: { from: range.from, to: range.to, insert },
      selection: { anchor: range.from + insert.length },
      scrollIntoView: true,
    },
  };
}

/** Convenience transforms. */
export const boldTransform: Transform = (s) => wrapSelection(s, "**");
export const italicTransform: Transform = (s) => wrapSelection(s, "*");
export const codeTransform: Transform = (s) => wrapSelection(s, "`");
export const strikethroughTransform: Transform = (s) => wrapSelection(s, "~~");

/** Wraps a non-empty selection as a wikilink: [[selection]]. */
export function wikilinkTransform(state: EditorState): TransformResult | null {
  const range = state.selection.main;
  const text = state.doc.sliceString(range.from, range.to).trim();
  if (text.length === 0) return null;
  const insert = `[[${text}]]`;
  return {
    transaction: {
      changes: { from: range.from, to: range.to, insert },
      selection: { anchor: range.from, head: range.from + insert.length },
      scrollIntoView: true,
    },
  };
}

/** Adapts a transform into a CodeMirror keymap command (`run` returns handled?). */
export function commandFrom(transform: Transform) {
  return (view: EditorView): boolean => {
    const result = transform(view.state);
    if (result === null) return false;
    view.dispatch(result.transaction);
    return true;
  };
}
