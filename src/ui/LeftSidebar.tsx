/**
 * Left sidebar: vault header, full-text search, new-note/folder actions and
 * the file explorer tree. Resizable via the drag handle rendered by App.
 */

import { useMemo, useRef, useState } from "react";
import { useAppStore } from "../state/store.js";
import type { SearchHit } from "../core/search.js";
import { FileExplorer } from "./FileExplorer.js";
import { PromptDialog } from "./Dialogs.js";
import { PlusIcon, SearchIcon, XIcon } from "./icons.js";

export function LeftSidebar() {
  const vault = useAppStore((s) => s.vault);
  const vaultVersion = useAppStore((s) => s.vaultVersion);
  const openNote = useAppStore((s) => s.openNote);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [newNoteOpen, setNewNoteOpen] = useState(false);
  const [newNoteError, setNewNoteError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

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
      </div>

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
