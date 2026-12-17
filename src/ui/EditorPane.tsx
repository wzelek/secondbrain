/**
 * Markdown editor pane built on CodeMirror 6.
 *
 * - Autosave (debounced) with explicit flush on Ctrl+S / tab switch / unmount
 * - Live status (word/char counts, cursor position) pushed to the store
 * - Wikilink autocompletion on "[["
 * - External vault changes sync in when the editor is not dirty
 */

import { useEffect, useRef, useState } from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import {
  autocompletion,
  completionKeymap,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { useAppStore } from "../state/store.js";
import type { VaultService } from "../core/vault.js";
import { computeStats } from "../core/stats.js";
import { baseName, stripMdExtension } from "../core/filetree.js";
import {
  boldTransform,
  codeTransform,
  commandFrom,
  cycleHeading,
  italicTransform,
  strikethroughTransform,
  toggleChecklist,
  wikilinkTransform,
  type Transform,
} from "./editorTransforms.js";
import { livePreviewExtension } from "./livePreview.js";
import {
  ContextMenu,
  contextMenuStateFromEvent,
  type ContextMenuItem,
  type ContextMenuState,
} from "./ContextMenu.js";

const AUTOSAVE_DELAY_MS = 600;
const STATS_DELAY_MS = 300;

/** Registry so other panels (outline) can scroll the active editor. */
const editorRegistry = new Map<string, EditorView>();
/** Per-path save flushers, used by the global Ctrl+S handler. */
const flushRegistry = new Map<string, () => void>();

export function getEditorView(path: string): EditorView | undefined {
  return editorRegistry.get(path);
}

export function flushEditor(path: string): void {
  flushRegistry.get(path)?.();
}

const sbTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "transparent",
      color: "var(--sb-text)",
      fontSize: "14px",
      height: "100%",
    },
    "&.cm-focused": { outline: "none" },
    ".cm-content": {
      caretColor: "var(--sb-accent)",
      padding: "12px 16px",
      fontFamily:
        'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
    },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--sb-accent)" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
      { backgroundColor: "var(--sb-accent-soft)" },
    ".cm-activeLine": { backgroundColor: "transparent" },
  },
  { dark: false },
);

const sbHighlight = HighlightStyle.define([
  {
    tag: [tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6],
    fontWeight: "bold",
    color: "var(--sb-accent)",
  },
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.link, color: "var(--sb-accent)", textDecoration: "underline" },
  { tag: tags.monospace, color: "var(--sb-warning)" },
  { tag: tags.quote, color: "var(--sb-text-muted)", fontStyle: "italic" },
  { tag: tags.meta, color: "var(--sb-text-muted)" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.inserted, color: "var(--sb-success)" },
]);

function wikilinkCompletions(vault: VaultService) {
  return (context: CompletionContext): CompletionResult | null => {
    const before = context.matchBefore(/\[\[([^[\]]*)/);
    if (!before) return null;
    const prefix = before.text.slice(2).toLowerCase();
    const options = vault
      .notePaths()
      .map((p) => baseName(stripMdExtension(p)))
      .filter((label) => prefix.length === 0 || label.toLowerCase().includes(prefix))
      .slice(0, 50)
      .map((label) => ({ label, type: "text" as const, apply: label }));
    return { from: before.from + 2, options, validFor: /^[^[\]]*$/ };
  };
}

interface EditorPaneProps {
  path: string;
}

export function EditorPane({ path }: EditorPaneProps) {
  const vault = useAppStore((s) => s.vault);
  const setEditorStatus = useAppStore((s) => s.setEditorStatus);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathRef = useRef(path);
  pathRef.current = path;
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const service = vault;
    if (!container || !service) return;

    // Capture the path this effect instance owns; refs may move on re-run.
    const mountedPath = path;
    const currentPath = path;
    const content = service.readNote(currentPath) ?? "";

    const flushSave = () => {
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const view = viewRef.current;
      if (!view || !dirtyRef.current) return;
      dirtyRef.current = false;
      const doc = view.state.doc.toString();
      const target = pathRef.current;
      setEditorStatus({ saveState: "saving" });
      void service
        .writeNote(target, doc)
        .then(() => setEditorStatus({ saveState: "saved" }))
        .catch(() => setEditorStatus({ saveState: "dirty" }));
    };

    const extensions: Extension[] = [
      history(),
      markdown(),
      keymap.of([
        // Formatting shortcuts (first-match wins; non-matching transforms
        // return false and fall through to the default bindings).
        // NOTE: Enter / list continuation is handled by @codemirror/lang-markdown's
        // own high-priority keymap (insertNewlineContinueMarkup), which also
        // preserves checklist markers — so we do not bind Enter here.
        { key: "Mod-Enter", run: commandFrom(toggleChecklist) },
        { key: "Mod-b", run: commandFrom(boldTransform) },
        { key: "Mod-i", run: commandFrom(italicTransform) },
        { key: "Mod-Shift-h", run: commandFrom(cycleHeading) },
        ...defaultKeymap,
        ...historyKeymap,
        ...completionKeymap,
        {
          key: "Mod-s",
          preventDefault: true,
          run: () => {
            flushSave();
            return true;
          },
        },
      ]),
      autocompletion({ override: [wikilinkCompletions(service)] }),
      livePreviewExtension((target) => service.resolveTarget(target) !== null),
      sbTheme,
      syntaxHighlighting(sbHighlight),
      EditorView.lineWrapping,
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          dirtyRef.current = true;
          setEditorStatus({ saveState: "dirty" });
          if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
          saveTimerRef.current = setTimeout(flushSave, AUTOSAVE_DELAY_MS);
          if (statsTimerRef.current !== null) clearTimeout(statsTimerRef.current);
          statsTimerRef.current = setTimeout(() => {
            const view = viewRef.current;
            if (!view) return;
            const stats = computeStats(view.state.doc.toString());
            setEditorStatus({ words: stats.words, characters: stats.characters });
          }, STATS_DELAY_MS);
        }
        if (update.selectionSet || update.docChanged) {
          const head = update.state.selection.main.head;
          const line = update.state.doc.lineAt(head);
          setEditorStatus({
            cursor: {
              line: line.number,
              col: head - line.from + 1,
              selections: update.state.selection.ranges.length,
            },
          });
        }
      }),
    ];

    const view = new EditorView({
      state: EditorState.create({ doc: content, extensions }),
      parent: container,
    });
    viewRef.current = view;
    editorRegistry.set(currentPath, view);
    flushRegistry.set(currentPath, flushSave);

    // Right-click context menu with markdown formatting actions.
    const applyTransform = (transform: Transform) => {
      const result = transform(view.state);
      if (result) {
        view.dispatch(result.transaction);
        view.focus();
      }
    };
    const onContextMenu = (event: MouseEvent) => {
      const items: ContextMenuItem[] = [
        { id: "bold", label: "Bold", onClick: () => applyTransform(boldTransform) },
        { id: "italic", label: "Italic", onClick: () => applyTransform(italicTransform) },
        {
          id: "strikethrough",
          label: "Strikethrough",
          onClick: () => applyTransform(strikethroughTransform),
        },
        { id: "code", label: "Inline code", onClick: () => applyTransform(codeTransform) },
        { id: "sep-format", label: "", separator: true },
        { id: "heading", label: "Cycle heading", onClick: () => applyTransform(cycleHeading) },
        {
          id: "checklist",
          label: "Toggle checklist",
          onClick: () => applyTransform(toggleChecklist),
        },
        { id: "sep-insert", label: "", separator: true },
        {
          id: "wikilink",
          label: "Wrap selection as wikilink",
          onClick: () => applyTransform(wikilinkTransform),
        },
      ];
      setMenu(contextMenuStateFromEvent(event, items));
    };
    view.dom.addEventListener("contextmenu", onContextMenu);

    // Initial stats.
    const stats = computeStats(content);
    setEditorStatus({ words: stats.words, characters: stats.characters, saveState: "saved" });
    dirtyRef.current = false;

    // Sync external vault changes while the editor is clean.
    const unsubscribe = service.subscribe((event) => {
      if (event.type !== "note-changed" || event.path !== pathRef.current) return;
      if (dirtyRef.current) return; // conflicts with local edits are a later phase
      const next = service.readNote(event.path);
      if (next === null) return;
      const viewNow = viewRef.current;
      if (viewNow === null) return;
      if (viewNow.state.doc.toString() === next) return;
      viewNow.dispatch({
        changes: { from: 0, to: viewNow.state.doc.length, insert: next },
      });
    });

    return () => {
      unsubscribe();
      if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
      if (statsTimerRef.current !== null) clearTimeout(statsTimerRef.current);
      // Flush pending edits for THIS path before tearing down.
      if (dirtyRef.current && viewRef.current !== null) {
        dirtyRef.current = false;
        const doc = viewRef.current.state.doc.toString();
        void service.writeNote(mountedPath, doc).catch(() => undefined);
      }
      editorRegistry.delete(mountedPath);
      flushRegistry.delete(mountedPath);
      view.dom.removeEventListener("contextmenu", onContextMenu);
      view.destroy();
      viewRef.current = null;
    };
  }, [path, vault, setEditorStatus]);

  return (
    <>
      <div ref={containerRef} className="h-full overflow-hidden" data-editor-path={path} />
      <ContextMenu state={menu} onClose={() => setMenu(null)} />
    </>
  );
}
