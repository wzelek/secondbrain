/** Bottom status bar: vault info, cursor position, counts, save state. */

import { useAppStore } from "../state/store.js";
import { baseName, stripMdExtension } from "../core/filetree.js";

export function StatusBar() {
  const activeTab = useAppStore((s) => s.activeTab);
  const vault = useAppStore((s) => s.vault);
  const status = useAppStore((s) => s.editorStatus);

  const saveLabel =
    status.saveState === "saved"
      ? "Saved"
      : status.saveState === "saving"
        ? "Saving…"
        : "Unsaved changes";
  const saveColor =
    status.saveState === "saved"
      ? "text-sb-success"
      : status.saveState === "saving"
        ? "text-sb-muted"
        : "text-sb-warning";

  return (
    <footer className="sb-safe-bottom flex min-h-7 shrink-0 items-center gap-4 border-t border-sb-border bg-sb-panel px-3 text-[11px] text-sb-muted">
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-sb-success" aria-hidden="true" />
        <span className="hidden sm:inline">Local vault · </span>
        {vault?.noteCount() ?? 0} notes
      </span>
      {activeTab && (
        <span className="hidden truncate md:inline" title={activeTab}>
          {baseName(stripMdExtension(activeTab))}
        </span>
      )}
      <span className="ml-auto flex items-center gap-4">
        <span className="hidden md:inline">
          {status.words} words · {status.characters} chars
        </span>
        <span className="hidden md:inline">
          Ln {status.cursor.line}, Col {status.cursor.col}
        </span>
        <span className={saveColor}>{saveLabel}</span>
      </span>
    </footer>
  );
}
