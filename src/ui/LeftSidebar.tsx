/**
 * Left sidebar: vault header, full-text search, new-note/folder actions and
 * the file explorer tree. Resizable via the drag handle rendered by App.
 */

import { useMemo, useRef, useState } from "react";
import { useAppStore } from "../state/store.js";
import type { SearchHit } from "../core/search.js";
import { FileExplorer } from "./FileExplorer.js";
import { getEditorView } from "./EditorPane.js";
import { PromptDialog } from "./Dialogs.js";
import {
  PlusIcon,
  SearchIcon,
  UploadIcon,
  FolderInputIcon,
  PaperclipIcon,
  GraphIcon,
  XIcon,
} from "./icons.js";

export function LeftSidebar() {
  const vault = useAppStore((s) => s.vault);
  const vaultVersion = useAppStore((s) => s.vaultVersion);
  const openNote = useAppStore((s) => s.openNote);
  const openGraph = useAppStore((s) => s.openGraph);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [newNoteOpen, setNewNoteOpen] = useState(false);
  const [newNoteError, setNewNoteError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);

  /** Imports markdown files, preserving sub-path structure for folder imports. */
  const importFiles = async (fileList: FileList | null, fromFolder: boolean) => {
    if (!fileList || !vault) return;
    setImportError(null);
    let imported = 0;
    try {
      for (const file of Array.from(fileList)) {
        if (!/\.(md|markdown)$/i.test(file.name)) continue;
        const relative =
          fromFolder && file.webkitRelativePath ? file.webkitRelativePath : file.name;
        const parts = relative.split("/").filter((p) => p.length > 0);
        // For folder imports, drop the selected top-level folder so its
        // contents land at the vault root (Obsidian behaviour).
        const pathParts = fromFolder && parts.length > 1 ? parts.slice(1) : parts;
        if (pathParts.length === 0) continue;
        const target = pathParts.join("/").replace(/\.markdown$/i, ".md");
        const content = await file.text();
        const actual = await vault.createNote(target);
        await vault.writeNote(actual, content);
        imported++;
      }
      if (imported > 0) {
        useAppStore.getState().setLoadError(null);
      }
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e));
    }
  };

  /**
   * Saves an attachment file into the vault and inserts an embed for it at
   * the active editor's cursor (when a note is open).
   */
  const attachFiles = async (fileList: FileList | null) => {
    if (!fileList || !vault) return;
    setImportError(null);
    try {
      const activeTab = useAppStore.getState().activeTab;
      const view = activeTab ? getEditorView(activeTab) : null;
      for (const file of Array.from(fileList)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const path = await vault.writeAttachment(file.name, bytes);
        if (view) {
          const embed = `![[${path}]]`;
          const pos = view.state.selection.main.from;
          view.dispatch({
            changes: { from: pos, to: pos, insert: embed },
            selection: { anchor: pos + embed.length },
          });
          view.focus();
        }
      }
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e));
    }
  };

  const results = useMemo<SearchHit[]>(() => {
    // vaultVersion is the mutation signal for the in-place vault object.
    void vaultVersion;
    if (!vault || query.trim().length === 0) return [];
    return vault.search.query(query.trim(), 30);
  }, [vault, query, vaultVersion]);

  if (!vault) return null;

  const createRootNote = async (name: string) => {
    setNewNoteError(null);
    try {
      const path = await vault.createNote(name);
      openNote(path);
    } catch (e) {
      setNewNoteError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <aside className="flex h-full w-full flex-col border-r border-sb-border bg-sb-panel">
      <div className="flex items-center gap-2 px-3 pb-1 pt-3">
        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-sb-accent text-[13px] font-bold text-white">
          S
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold leading-tight">SecondBrain</div>
          <div className="truncate text-[11px] text-sb-muted">
            vault: default · {vault.noteCount()} notes · {vault.adapterKind}
          </div>
        </div>
        <button
          type="button"
          onClick={openGraph}
          title="Open knowledge graph"
          aria-label="Open knowledge graph"
          className="ml-auto rounded-md border border-sb-border p-1.5 text-sb-muted hover:bg-sb-hover hover:text-sb-text"
        >
          <GraphIcon size={15} />
        </button>
      </div>

      <div className="flex items-center gap-1 px-2 py-1.5">
        <button
          type="button"
          className="flex flex-1 items-center gap-1.5 rounded-md border border-sb-border px-2 py-1 text-xs text-sb-muted hover:bg-sb-hover hover:text-sb-text"
          onClick={() => setNewNoteOpen(true)}
          title="Create a new note (Ctrl+K → New note)"
        >
          <PlusIcon size={13} /> New note
        </button>
        <button
          type="button"
          className={`rounded-md border border-sb-border p-1.5 hover:bg-sb-hover ${
            searchOpen ? "text-sb-accent" : "text-sb-muted"
          }`}
          onClick={() => {
            setSearchOpen((v) => !v);
            setTimeout(() => searchInputRef.current?.focus(), 0);
          }}
          title="Search vault (Ctrl+F)"
          aria-label="Search vault"
        >
          <SearchIcon size={14} />
        </button>
        <button
          type="button"
          className="rounded-md border border-sb-border p-1.5 text-sb-muted hover:bg-sb-hover hover:text-sb-text"
          onClick={() => fileInputRef.current?.click()}
          title="Import Markdown files"
          aria-label="Import Markdown files"
        >
          <UploadIcon size={14} />
        </button>
        <button
          type="button"
          className="rounded-md border border-sb-border p-1.5 text-sb-muted hover:bg-sb-hover hover:text-sb-text"
          onClick={() => folderInputRef.current?.click()}
          title="Import a folder of Markdown files"
          aria-label="Import folder"
        >
          <FolderInputIcon size={14} />
        </button>
        <button
          type="button"
          className="rounded-md border border-sb-border p-1.5 text-sb-muted hover:bg-sb-hover hover:text-sb-text"
          onClick={() => attachInputRef.current?.click()}
          title="Attach a file (inserts an embed at the cursor)"
          aria-label="Attach file"
        >
          <PaperclipIcon size={14} />
        </button>
      </div>

      {/* Hidden inputs backing the import buttons (also triggered from the palette). */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".md,.markdown,text/markdown"
        multiple
        data-action="import-files"
        className="hidden"
        onChange={(e) => {
          void importFiles(e.target.files, false);
          e.target.value = "";
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          void importFiles(e.target.files, true);
          e.target.value = "";
        }}
      />
      <input
        ref={attachInputRef}
        type="file"
        multiple
        data-action="attach-file"
        className="hidden"
        onChange={(e) => {
          void attachFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {searchOpen && (
        <div className="border-b border-sb-border px-2 pb-2">
          <div className="flex items-center gap-1 rounded-md border border-sb-border bg-sb-bg px-2">
            <SearchIcon size={13} className="shrink-0 text-sb-muted" />
            <input
              ref={searchInputRef}
              data-vault-search
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQuery("");
                  setSearchOpen(false);
                }
                if (e.key === "Enter" && results.length > 0) {
                  openNote(results[0].path);
                }
              }}
              placeholder='Search… try "phrase", tag:dev'
              className="w-full bg-transparent py-1.5 text-xs outline-none placeholder:text-sb-muted"
              aria-label="Search notes"
            />
            {query && (
              <button
                type="button"
                className="text-sb-muted hover:text-sb-text"
                onClick={() => setQuery("")}
                aria-label="Clear search"
              >
                <XIcon size={12} />
              </button>
            )}
          </div>
          {query.trim().length > 0 && (
            <div className="mt-1 max-h-56 overflow-y-auto">
              {results.length === 0 && (
                <div className="px-2 py-2 text-xs text-sb-muted">No results.</div>
              )}
              {results.map((hit) => (
                <button
                  type="button"
                  key={hit.path}
                  className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-sb-hover"
                  onClick={() => openNote(hit.path)}
                >
                  <div className="truncate text-xs font-medium">{hit.title}</div>
                  <div className="truncate text-[11px] text-sb-muted">{hit.snippet}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <FileExplorer />

      {newNoteError && (
        <div className="border-t border-sb-border px-3 py-2 text-xs text-sb-danger" role="alert">
          {newNoteError}
        </div>
      )}

      {importError && (
        <div className="border-t border-sb-border px-3 py-2 text-xs text-sb-danger" role="alert">
          {importError}
          <button type="button" className="ml-2 underline" onClick={() => setImportError(null)}>
            dismiss
          </button>
        </div>
      )}

      {newNoteOpen && (
        <PromptDialog
          title="New note"
          label="Note name:"
          initialValue="Untitled note"
          submitLabel="Create"
          onSubmit={(value) => {
            void createRootNote(value);
            setNewNoteOpen(false);
          }}
          onCancel={() => setNewNoteOpen(false)}
        />
      )}
    </aside>
  );
}
