/**
 * Settings modal. Currently hosts Google Drive sync configuration and
 * activity: OAuth client ID, connect/disconnect, manual sync, auto-sync and
 * the sync journal.
 */

import { useEffect } from "react";
import { useAppStore } from "../state/store.js";
import { useSyncStore } from "../state/syncStore.js";
import { NATIVE_REDIRECT_URI, isNativePlatform } from "../sync/oauth.js";
import type { JournalAction } from "../sync/types.js";

function formatTime(ts: number | null): string {
  if (!ts) return "never";
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return new Date(ts).toISOString();
  }
}

function actionLabel(action: JournalAction): string {
  switch (action) {
    case "upload":
      return "Uploaded";
    case "download":
      return "Downloaded";
    case "delete-remote":
      return "Deleted remotely";
    case "delete-local":
      return "Deleted locally";
    case "conflict":
      return "Conflict copy";
  }
}

export function SettingsModal() {
  const open = useAppStore((s) => s.settingsOpen);
  const onClose = useAppStore((s) => s.closeSettings);

  const clientId = useSyncStore((s) => s.clientId);
  const autoSync = useSyncStore((s) => s.autoSync);
  const status = useSyncStore((s) => s.status);
  const connected = useSyncStore((s) => s.connected);
  const online = useSyncStore((s) => s.online);
  const lastSync = useSyncStore((s) => s.lastSync);
  const lastError = useSyncStore((s) => s.lastError);
  const lastSummary = useSyncStore((s) => s.lastSummary);
  const journal = useSyncStore((s) => s.journal);
  const setClientId = useSyncStore((s) => s.setClientId);
  const setAutoSync = useSyncStore((s) => s.setAutoSync);
  const connect = useSyncStore((s) => s.connect);
  const disconnect = useSyncStore((s) => s.disconnect);
  const syncNow = useSyncStore((s) => s.syncNow);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const busy = status === "connecting" || status === "syncing";
  const native = isNativePlatform();
  const recentJournal = [...journal].reverse().slice(0, 12);

  const statusLabel =
    status === "connecting"
      ? "Connecting…"
      : status === "syncing"
        ? "Syncing…"
        : connected
          ? online
            ? "Connected"
            : "Connected · offline"
          : status === "error"
            ? "Not connected"
            : "Local only";

  const statusColor =
    status === "error" ? "text-sb-danger" : connected ? "text-sb-success" : "text-sb-muted";

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 py-[8vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      data-settings-modal
    >
      <div className="flex max-h-[84vh] w-full max-w-lg flex-col rounded-lg border border-sb-border bg-sb-panel shadow-2xl">
        <div className="flex items-center justify-between border-b border-sb-border px-4 py-3">
          <h2 className="text-sm font-semibold">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-sb-border px-2 py-1 text-xs text-sb-muted hover:bg-sb-hover hover:text-sb-text"
          >
            Close
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 text-sm">
          <section className="space-y-3" aria-label="Google Drive sync">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">Google Drive sync</h3>
              <span className={`text-xs font-medium ${statusColor}`} data-sync-status>
                {statusLabel}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-sb-muted">
              Your notes and attachments stay plain markdown and are synced to the private app
              folder (<code>appDataFolder</code>) of your Google Drive. Local-first: the browser
              vault remains the working copy, changes are merged both ways and conflicting edits are
              kept as separate “conflict” copies — nothing is overwritten silently.
            </p>

            <div>
              <label htmlFor="sb-google-client-id" className="block text-xs font-medium">
                Google OAuth client ID
              </label>
              <input
                id="sb-google-client-id"
                data-sync-client-id
                type="text"
                spellCheck={false}
                autoComplete="off"
                value={clientId}
                disabled={busy}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="1234567890-abc.apps.googleusercontent.com"
                className="mt-1 w-full rounded-md border border-sb-border bg-sb-bg px-3 py-2 font-mono text-xs outline-none focus:border-sb-accent disabled:opacity-60"
              />
              <details className="mt-2 text-xs text-sb-muted" data-sync-help>
                <summary className="cursor-pointer select-none hover:text-sb-text">
                  How to configure Google sign-in
                </summary>
                <ol className="mt-2 list-decimal space-y-1 pl-4 leading-relaxed">
                  <li>
                    In Google Cloud Console enable the <strong>Google Drive API</strong> and
                    configure the OAuth consent screen (scope <code>drive.appdata</code>).
                  </li>
                  <li>
                    Create an OAuth 2.0 <strong>Web application</strong> client and add your site
                    origin to Authorized JavaScript origins.
                  </li>
                  <li>
                    For the Android app add <code className="break-all">{NATIVE_REDIRECT_URI}</code>{" "}
                    to Authorized redirect URIs (the APK uses Authorization Code + PKCE via the
                    system browser).
                  </li>
                  <li>Paste the client ID above. No client secret is stored in the app.</li>
                </ol>
                {native && (
                  <p className="mt-2">
                    Android build detected: sign-in opens your system browser and returns to the app
                    automatically.
                  </p>
                )}
              </details>
            </div>

            <label className="flex items-center gap-2 text-xs text-sb-muted">
              <input
                type="checkbox"
                checked={autoSync}
                onChange={(e) => setAutoSync(e.target.checked)}
                className="accent-sb-accent"
                data-sync-auto
              />
              Sync automatically after changes, on reconnect and periodically
            </label>

            <div className="flex flex-wrap items-center gap-2">
              {connected ? (
                <>
                  <button
                    type="button"
                    data-sync-now
                    disabled={busy || !online}
                    onClick={() => void syncNow()}
                    className="rounded-md bg-sb-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
                  >
                    {status === "syncing" ? "Syncing…" : "Sync now"}
                  </button>
                  <button
                    type="button"
                    data-sync-disconnect
                    disabled={busy}
                    onClick={() => void disconnect()}
                    className="rounded-md border border-sb-border px-3 py-1.5 text-xs hover:bg-sb-hover disabled:opacity-40"
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  data-sync-connect
                  disabled={busy || clientId.trim().length === 0}
                  onClick={() => void connect()}
                  className="rounded-md bg-sb-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
                >
                  {status === "connecting" ? "Connecting…" : "Connect with Google"}
                </button>
              )}
              <span className="text-xs text-sb-muted" data-sync-last>
                Last sync: {formatTime(lastSync)}
              </span>
            </div>

            {lastError && (
              <div
                role="alert"
                data-sync-error
                className="rounded-md border border-sb-danger/50 bg-sb-danger/10 px-3 py-2 text-xs text-sb-danger"
              >
                {lastError}
              </div>
            )}

            {lastSummary && (
              <div className="text-xs text-sb-muted" data-sync-summary>
                Last run: ↑ {lastSummary.uploaded} · ↓ {lastSummary.downloaded}
                {lastSummary.deletedRemote > 0
                  ? ` · deleted remote ${lastSummary.deletedRemote}`
                  : ""}
                {lastSummary.deletedLocal > 0 ? ` · deleted local ${lastSummary.deletedLocal}` : ""}
                {lastSummary.conflicts > 0 ? ` · ${lastSummary.conflicts} conflict(s)` : ""}
              </div>
            )}

            {recentJournal.length > 0 && (
              <div>
                <h4 className="mb-1 text-xs font-semibold text-sb-muted">Recent sync activity</h4>
                <ul
                  className="max-h-36 space-y-1 overflow-y-auto rounded-md border border-sb-border bg-sb-bg px-2 py-1.5 font-mono text-[11px] text-sb-muted"
                  data-sync-journal
                >
                  {recentJournal.map((entry, index) => (
                    <li key={`${entry.ts}-${entry.path}-${index}`} className="truncate">
                      <span className={entry.action === "conflict" ? "text-sb-warning" : ""}>
                        {actionLabel(entry.action)}
                      </span>{" "}
                      {entry.path}
                      {entry.detail ? ` → ${entry.detail}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
