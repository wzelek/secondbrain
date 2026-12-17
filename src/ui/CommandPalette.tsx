/**
 * Command palette / quick switcher (Ctrl+K or Ctrl+P).
 *
 * Fuzzy-searches notes and exposes commands. Actions that need input
 * (new note, rename) or confirmation (delete) render their dialog from here.
 */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useAppStore } from "../state/store.js";
import { baseName, stripMdExtension } from "../core/filetree.js";
import { ConfirmDialog, PromptDialog, HistoryDialog } from "./Dialogs.js";
import { exportNote } from "./download.js";
import { SearchIcon } from "./icons.js";

interface PaletteItem {
  id: string;
  label: string;
  hint?: string;
  group: "Commands" | "Notes";
  run: () => void;
}

type PendingAction =
  | { type: "prompt-new" }
  | { type: "prompt-rename"; path: string }
  | { type: "confirm-delete"; path: string }
  | { type: "history"; path: string }
  | null;

interface CommandPaletteProps {
  /** Whether the search overlay is shown. Dialogs render independently. */
  open: boolean;
  onClose: () => void;
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const vault = useAppStore((s) => s.vault);
  const activeTab = useAppStore((s) => s.activeTab);
  const openNote = useAppStore((s) => s.openNote);
  const closeTab = useAppStore((s) => s.closeTab);

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [pending, setPending] = useState<PendingAction>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Reset + focus the search each time the palette is opened.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelected(0);
    setError(null);
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    if (!vault) return [];
    const q = query.trim().toLowerCase();
    const commands: PaletteItem[] = [];
    const push = (id: string, label: string, run: () => void, hint?: string) =>
      commands.push({
        id,
        label,
        hint,
        group: "Commands",
        run: () => {
          onClose();
          run();
        },
      });

    push("cmd:new-note", "New note", () => setPending({ type: "prompt-new" }));
    push("cmd:toggle-theme", "Toggle theme (dark/light)", () =>
      useAppStore.getState().toggleTheme(),
    );
    push("cmd:toggle-left", "Toggle left sidebar", () =>
      useAppStore.getState().toggleLeftSidebar(),
    );
    push("cmd:toggle-right", "Toggle right sidebar", () =>
      useAppStore.getState().toggleRightSidebar(),
    );
    push("cmd:view-edit", "View mode: editor", () => useAppStore.getState().setViewMode("edit"));
    push("cmd:view-preview", "View mode: preview", () =>
      useAppStore.getState().setViewMode("preview"),
    );
    push("cmd:view-split", "View mode: split", () => useAppStore.getState().setViewMode("split"));
    push("cmd:graph", "Open knowledge graph", () => useAppStore.getState().openGraph());
    push("cmd:settings", "Settings and Google Drive sync…", () =>
      useAppStore.getState().openSettings(),
    );
    if (activeTab) {
      push("cmd:close-tab", "Close active note", () => closeTab(activeTab));
      push("cmd:rename", "Rename active note…", () =>
        setPending({ type: "prompt-rename", path: activeTab }),
      );
      push("cmd:delete", "Delete active note…", () =>
        setPending({ type: "confirm-delete", path: activeTab }),
      );
      push("cmd:export", "Export note as Markdown", () => {
        const content = vault.readNote(activeTab);
        if (content !== null) exportNote(activeTab, content);
      });
      push("cmd:history", "Version history…", () =>
        setPending({ type: "history", path: activeTab }),
      );
    }
    push("cmd:import", "Import Markdown files…", () => {
      document.querySelector<HTMLInputElement>('[data-action="import-files"]')?.click();
    });
    push("cmd:attach", "Attach file to note…", () => {
      document.querySelector<HTMLInputElement>('[data-action="attach-file"]')?.click();
    });

    const filteredCommands =
      q.length === 0 ? commands : commands.filter((c) => c.label.toLowerCase().includes(q));

    // Note matching.
    const noteItems: PaletteItem[] = [];
    const paths = vault.notePaths();
    if (q.length === 0) {
      for (const path of paths.slice(0, 10)) {
        noteItems.push({
          id: `note:${path}`,
          label: baseName(stripMdExtension(path)),
          hint: path,
          group: "Notes",
          run: () => openNote(path),
        });
      }
    } else {
      const scored: { path: string; score: number }[] = [];
      for (const path of paths) {
        const title = baseName(stripMdExtension(path)).toLowerCase();
        const score = fuzzyScore(q, title) ?? fuzzyScore(q, path.toLowerCase());
        if (score !== null) scored.push({ path, score });
      }
      scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
      for (const { path } of scored.slice(0, 15)) {
        noteItems.push({
          id: `note:${path}`,
          label: baseName(stripMdExtension(path)),
          hint: path,
          group: "Notes",
          run: () => openNote(path),
        });
      }
    }

    return [...filteredCommands, ...noteItems];
  }, [vault, query, activeTab, openNote, closeTab, onClose]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector('[data-selected="true"]');
    el?.scrollIntoView({ block: "nearest" });
  }, [selected, items]);

  const runItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    item.run();
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((s) => Math.min(s + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((s) => Math.max(s - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runItem(items[selected]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  if (!vault) return null;

  let lastGroup = "";
  const showPalette = open && pending === null;

  return (
    <>
      {showPalette && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/40"
            onMouseDown={onClose}
            aria-hidden="true"
          />
          <div
            className="fixed inset-x-4 top-[12vh] z-50 mx-auto max-w-xl rounded-lg border border-sb-border bg-sb-panel shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
          >
            <div className="flex items-center gap-2 border-b border-sb-border px-3">
              <SearchIcon size={15} className="shrink-0 text-sb-muted" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Search notes or run a command…"
                className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-sb-muted"
                aria-label="Command palette input"
              />
            </div>
            <div ref={listRef} className="max-h-80 overflow-y-auto py-1">
              {items.length === 0 && (
                <div className="px-4 py-3 text-sm text-sb-muted">No matches.</div>
              )}
              {items.map((item, index) => {
                const showGroup = item.group !== lastGroup;
                lastGroup = item.group;
                const isSelected = index === selected;
                return (
                  <div key={item.id}>
                    {showGroup && (
                      <div className="px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-sb-muted">
                        {item.group}
                      </div>
                    )}
                    <button
                      type="button"
                      data-selected={isSelected}
                      className={`flex w-full items-center gap-2 px-4 py-1.5 text-left text-sm ${
                        isSelected ? "bg-sb-active" : "hover:bg-sb-hover"
                      }`}
                      onMouseEnter={() => setSelected(index)}
                      onClick={() => runItem(item)}
                    >
                      <span className="truncate">{item.label}</span>
                      {item.hint && (
                        <span className="ml-auto truncate text-[11px] text-sb-muted">
                          {item.hint}
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {pending?.type === "prompt-new" && (
        <PromptDialog
          title="New note"
          label="Note name:"
          initialValue="Untitled note"
          submitLabel="Create"
          onSubmit={(value) => {
            void (async () => {
              try {
                const path = await vault.createNote(value);
                openNote(path);
                setError(null);
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setPending(null);
              }
            })();
          }}
          onCancel={() => setPending(null)}
        />
      )}

      {pending?.type === "prompt-rename" && (
        <PromptDialog
          title="Rename note"
          label="New name (with or without .md):"
          initialValue={baseName(pending.path)}
          submitLabel="Rename"
          onSubmit={(value) => {
            void (async () => {
              try {
                const final = await vault.renameNote(pending.path, value);
                const tabs = useAppStore.getState().openTabs;
                if (tabs.includes(pending.path)) {
                  closeTab(pending.path);
                  openNote(final);
                }
                setError(null);
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setPending(null);
              }
            })();
          }}
          onCancel={() => setPending(null)}
        />
      )}

      {pending?.type === "confirm-delete" && (
        <ConfirmDialog
          title="Delete note"
          message={
            <>
              Delete <strong>{pending.path}</strong>? Links to this note will be marked as broken.
              This cannot be undone.
            </>
          }
          onConfirm={() => {
            void (async () => {
              try {
                closeTab(pending.path);
                await vault.deleteNote(pending.path);
                setError(null);
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setPending(null);
              }
            })();
          }}
          onCancel={() => setPending(null)}
        />
      )}

      {pending?.type === "history" && (
        <HistoryDialog
          path={pending.path}
          versions={vault.getHistory(pending.path)}
          onRestore={(ts) => {
            void (async () => {
              try {
                await vault.restoreVersion(pending.path, ts);
                setError(null);
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setPending(null);
              }
            })();
          }}
          onClose={() => setPending(null)}
        />
      )}

      {error && (
        <div
          className="fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-md border border-sb-border bg-sb-panel px-4 py-2 text-xs text-sb-danger shadow-lg"
          role="alert"
        >
          <span>{error}</span>
          <button type="button" className="underline" onClick={() => setError(null)}>
            dismiss
          </button>
        </div>
      )}
    </>
  );
}

/** Subsequence fuzzy match; returns null when no match, else a 0..100 score. */
export function fuzzyScore(query: string, text: string): number | null {
  if (text.includes(query)) {
    const idx = text.indexOf(query);
    return 100 - Math.min(idx, 50);
  }
  if (query.length < 2) return null;
  let ti = 0;
  let gaps = 0;
  let firstMatch = -1;
  for (let qi = 0; qi < query.length; qi++) {
    const found = text.indexOf(query[qi], ti);
    if (found === -1) return null;
    if (firstMatch === -1) firstMatch = found;
    gaps += found - ti;
    ti = found + 1;
  }
  void firstMatch;
  return 50 - Math.min(gaps, 40);
}
