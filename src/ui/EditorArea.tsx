/**
 * Main workspace area: routes the active tab to the editor/preview/split
 * views, or shows the empty state when no note is open.
 */

import { useAppStore } from "../state/store.js";
import type { VaultService } from "../core/vault.js";
import { EditorPane } from "./EditorPane.js";
import { PreviewPane } from "./PreviewPane.js";
import { baseName, stripMdExtension } from "../core/filetree.js";
import { useMediaQuery } from "./useMediaQuery.js";

export function EditorArea() {
  const activeTab = useAppStore((s) => s.activeTab);
  const viewMode = useAppStore((s) => s.viewMode);
  const vault = useAppStore((s) => s.vault);
  const vaultVersion = useAppStore((s) => s.vaultVersion);
  const openNote = useAppStore((s) => s.openNote);

  if (activeTab === null) {
    return <EmptyState vault={vault} vaultVersion={vaultVersion} openNote={openNote} />;
  }

  const showEditor = viewMode !== "preview";
  const showPreview = viewMode !== "edit";

  return (
    <div className="flex min-h-0 flex-1">
      {showEditor && (
        <div className={`min-w-0 flex-1 ${showPreview ? "border-r border-sb-border" : ""}`}>
          <EditorPane key={activeTab} path={activeTab} />
        </div>
      )}
      {showPreview && (
        <div className="min-w-0 flex-1">
          <PreviewPane key={activeTab} path={activeTab} />
        </div>
      )}
    </div>
  );
}

function EmptyState({
  vault,
  vaultVersion,
  openNote,
}: {
  vault: VaultService | null;
  vaultVersion: number;
  openNote: (path: string) => void;
}) {
  void vaultVersion;
  const isMobile = useMediaQuery("(max-width: 1023px)");
  const noteCount = vault?.noteCount() ?? 0;
  const firstNote = vault?.notePaths()[0] ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center sm:p-8">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sb-accent text-2xl font-bold text-white">
        S
      </div>
      <div>
        <h1 className="text-lg font-semibold">SecondBrain</h1>
        <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-sb-muted">
          A local-first, markdown-native knowledge base. Your notes are plain{" "}
          <code className="rounded bg-sb-hover px-1 py-0.5 font-mono text-[0.85em]">.md</code> files
          kept in this browser — they work offline and can sync to your own Google Drive.
        </p>
      </div>
      {isMobile ? (
        <p className="mt-2 max-w-xs text-xs leading-relaxed text-sb-muted">
          Tap <span className="font-medium text-sb-text">+</span> above to create a note, or open
          the sidebar to browse your vault.
        </p>
      ) : (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-xs text-sb-muted">
          <span className="rounded-md border border-sb-border px-2 py-1">
            <kbd className="font-mono">Ctrl+K</kbd> command palette
          </span>
          <span className="rounded-md border border-sb-border px-2 py-1">
            <kbd className="font-mono">[[</kbd> wikilink with autocomplete
          </span>
          <span className="rounded-md border border-sb-border px-2 py-1">
            <kbd className="font-mono">Ctrl+E</kbd> edit / preview / split
          </span>
        </div>
      )}
      {noteCount > 0 && firstNote && (
        <button
          type="button"
          className="mt-2 rounded-md bg-sb-accent px-4 py-2 text-sm text-white hover:opacity-90"
          onClick={() => openNote(firstNote)}
        >
          Open “{baseName(stripMdExtension(firstNote))}”
        </button>
      )}
      {noteCount === 0 && (
        <p className="max-w-xs text-xs leading-relaxed text-sb-muted">
          Your vault is empty — create your first note with{" "}
          <span className="font-medium text-sb-text">+</span> or the command palette.
        </p>
      )}
      <p className="mt-4 text-[11px] text-sb-muted">
        View mode: <ViewModeSwitcher />
      </p>
    </div>
  );
}

function ViewModeSwitcher() {
  const viewMode = useAppStore((s) => s.viewMode);
  const setViewMode = useAppStore((s) => s.setViewMode);
  return (
    <span className="inline-flex items-center gap-1">
      {(["edit", "preview", "split"] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          onClick={() => setViewMode(mode)}
          className={`rounded px-1.5 py-0.5 ${
            viewMode === mode ? "bg-sb-active text-sb-text" : "hover:bg-sb-hover"
          }`}
        >
          {mode}
        </button>
      ))}
    </span>
  );
}
