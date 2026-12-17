/** Bottom status bar: vault info, cursor position, counts, save state, sync. */

import { useAppStore } from "../state/store.js";
import { useSyncStore } from "../state/syncStore.js";
import { baseName, stripMdExtension } from "../core/filetree.js";
import { CloudIcon } from "./icons.js";

function formatSyncTime(ts: number | null): string {
  if (!ts) return "never";
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return new Date(ts).toISOString().slice(11, 16);
  }
}

export function StatusBar() {
  const activeTab = useAppStore((s) => s.activeTab);
  const vault = useAppStore((s) => s.vault);
  const status = useAppStore((s) => s.editorStatus);
  const openSettings = useAppStore((s) => s.openSettings);

  const syncStatus = useSyncStore((s) => s.status);
  const connected = useSyncStore((s) => s.connected);
  const online = useSyncStore((s) => s.online);
  const lastSync = useSyncStore((s) => s.lastSync);
  const lastError = useSyncStore((s) => s.lastError);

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

  let syncLabel: string;
  let syncDot: string;
  let syncTitle: string;
  if (syncStatus === "connecting") {
    syncLabel = "Connecting…";
    syncDot = "bg-sb-accent animate-pulse";
    syncTitle = "Connecting to Google Drive…";
  } else if (syncStatus === "syncing") {
    syncLabel = "Syncing…";
    syncDot = "bg-sb-accent animate-pulse";
    syncTitle = "Syncing with Google Drive…";
  } else if (syncStatus === "error") {
    syncLabel = lastError ? "Sync error" : "Google Drive";
    syncDot = "bg-sb-danger";
    syncTitle = lastError ?? "Sync error — open settings";
  } else if (connected) {
    syncLabel = online ? `Synced ${formatSyncTime(lastSync)}` : "Offline";
    syncDot = "bg-sb-success";
    syncTitle = `Google Drive${lastSync ? ` · last sync ${new Date(lastSync).toLocaleString()}` : ""}`;
  } else {
    syncLabel = "Google sync";
    syncDot = "bg-sb-muted";
    syncTitle = "Set up Google Drive sync";
  }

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
        <button
          type="button"
          onClick={openSettings}
          data-sync-indicator
          title={syncTitle}
          aria-label={`Google Drive sync: ${syncLabel}`}
          className="flex shrink-0 items-center gap-1 rounded px-1 py-0.5 hover:bg-sb-hover hover:text-sb-text"
        >
          <span className={`inline-block h-1.5 w-1.5 rounded-full ${syncDot}`} aria-hidden="true" />
          <CloudIcon size={12} className="hidden sm:block" />
          <span className="inline">{syncLabel}</span>
        </button>
        <span className={saveColor}>{saveLabel}</span>
      </span>
    </footer>
  );
}
