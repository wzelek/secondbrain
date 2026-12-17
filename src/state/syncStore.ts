/**
 * Google Drive sync state + orchestration.
 *
 * Wraps the pure SyncEngine with OAuth token handling, auto-sync scheduling
 * (debounced after local edits, on reconnect, and periodically while open)
 * and vault reloads after remote changes are applied.
 *
 * Config (client ID, auto-sync) persists in localStorage; the access token is
 * kept in memory and mirrored to sessionStorage for reload continuity only.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { VaultAdapter } from "../storage/adapter.js";
import type { VaultService } from "../core/vault.js";
import { SyncEngine, hasLocalChanges, readSyncState } from "../sync/engine.js";
import { GoogleDriveProvider, GoogleTokenManager, type OAuthToken } from "../sync/googleDrive.js";
import { refreshGoogleToken, requestGoogleToken, revokeGoogleToken } from "../sync/oauth.js";
import type { JournalEntry } from "../sync/types.js";

export type SyncStatus = "disconnected" | "connecting" | "syncing" | "idle" | "error";

export interface SyncSummary {
  uploaded: number;
  downloaded: number;
  deletedLocal: number;
  deletedRemote: number;
  conflicts: number;
}

interface PersistedSyncSlice {
  clientId: string;
  autoSync: boolean;
}

interface SyncStoreState extends PersistedSyncSlice {
  status: SyncStatus;
  connected: boolean;
  online: boolean;
  lastSync: number | null;
  lastError: string | null;
  lastSummary: SyncSummary | null;
  journal: JournalEntry[];

  setClientId(clientId: string): void;
  setAutoSync(autoSync: boolean): void;
  initialize(vault: VaultService, adapter: VaultAdapter): Promise<void>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  syncNow(): Promise<void>;
}

const TOKEN_SESSION_KEY = "sb-google-token";
const PERIODIC_SYNC_MS = 120_000;
const EDIT_DEBOUNCE_MS = 2_500;

let vaultRef: VaultService | null = null;
let adapterRef: VaultAdapter | null = null;
let tokenManager: GoogleTokenManager | null = null;
let engine: SyncEngine | null = null;
let activeToken: OAuthToken | null = null;
let syncInFlight: Promise<void> | null = null;
let pendingAutoSync = false;
let suppressEvents = false;
let editTimer: ReturnType<typeof setTimeout> | null = null;
let periodicTimer: ReturnType<typeof setTimeout> | null = null;
let listenersBound = false;

function saveSessionToken(token: OAuthToken, clientId: string): void {
  try {
    sessionStorage.setItem(TOKEN_SESSION_KEY, JSON.stringify({ ...token, clientId }));
  } catch {
    // Session storage unavailable — token stays in memory.
  }
}

function loadSessionToken(clientId: string): OAuthToken | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OAuthToken & { clientId?: string };
    if (
      parsed.clientId === clientId &&
      typeof parsed.accessToken === "string" &&
      typeof parsed.expiresAt === "number" &&
      parsed.expiresAt > Date.now() + 30_000
    ) {
      return { accessToken: parsed.accessToken, expiresAt: parsed.expiresAt };
    }
  } catch {
    // Ignore corrupt session data.
  }
  return null;
}

function clearSessionToken(): void {
  try {
    sessionStorage.removeItem(TOKEN_SESSION_KEY);
  } catch {
    // Ignore.
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function armPeriodicSync(): void {
  if (periodicTimer) clearTimeout(periodicTimer);
  periodicTimer = setTimeout(() => {
    periodicTimer = null;
    const state = useSyncStore.getState();
    if (
      state.autoSync &&
      state.connected &&
      state.online &&
      typeof document !== "undefined" &&
      document.visibilityState === "visible"
    ) {
      void useSyncStore.getState().syncNow();
    }
    armPeriodicSync();
  }, PERIODIC_SYNC_MS);
}

function scheduleAutoSync(delay = EDIT_DEBOUNCE_MS): void {
  const state = useSyncStore.getState();
  if (!state.autoSync || !state.connected) return;
  if (syncInFlight) {
    pendingAutoSync = true;
    return;
  }
  if (editTimer) clearTimeout(editTimer);
  editTimer = setTimeout(() => {
    editTimer = null;
    if (useSyncStore.getState().online) void useSyncStore.getState().syncNow();
  }, delay);
}

function setupEngine(token: OAuthToken, clientId: string): void {
  if (!adapterRef) throw new Error("Sync is not initialized.");
  activeToken = token;
  saveSessionToken(token, clientId);
  tokenManager = new GoogleTokenManager(async (force) => {
    const next = force ? await refreshGoogleToken(clientId) : await requestGoogleToken(clientId);
    activeToken = next;
    saveSessionToken(next, clientId);
    return next;
  });
  tokenManager.setToken(token);
  const provider = new GoogleDriveProvider({ tokens: tokenManager });
  engine = new SyncEngine(adapterRef, provider);
}

export const useSyncStore = create<SyncStoreState>()(
  persist(
    (set, get) => ({
      clientId: "",
      autoSync: true,

      status: "disconnected",
      connected: false,
      online: true,
      lastSync: null,
      lastError: null,
      lastSummary: null,
      journal: [],

      setClientId: (clientId) => set({ clientId }),

      setAutoSync: (autoSync) => {
        set({ autoSync });
        if (autoSync && get().connected) scheduleAutoSync(400);
      },

      initialize: async (vault, adapter) => {
        vaultRef = vault;
        adapterRef = adapter;

        const state = await readSyncState(adapter);
        set({
          lastSync: state.lastSync,
          journal: state.journal,
          online: typeof navigator === "undefined" ? true : navigator.onLine !== false,
        });

        if (!listenersBound) {
          listenersBound = true;
          vault.subscribe((event) => {
            if (suppressEvents) return;
            if (
              event.type === "note-changed" ||
              event.type === "notes-changed" ||
              event.type === "note-renamed"
            ) {
              scheduleAutoSync();
            }
          });
          if (typeof window !== "undefined") {
            window.addEventListener("online", () => {
              useSyncStore.setState({ online: true });
              if (useSyncStore.getState().connected) scheduleAutoSync(400);
            });
            window.addEventListener("offline", () => {
              useSyncStore.setState({ online: false });
            });
            document.addEventListener("visibilitychange", () => {
              const s = useSyncStore.getState();
              if (
                document.visibilityState === "visible" &&
                s.autoSync &&
                s.connected &&
                s.online &&
                s.status !== "syncing" &&
                (s.lastSync === null || Date.now() - s.lastSync > 30_000)
              ) {
                void useSyncStore.getState().syncNow();
              }
            });
          }
        }

        // Restore the short-lived session token after a reload.
        const { clientId, autoSync } = get();
        if (clientId.trim()) {
          const restored = loadSessionToken(clientId.trim());
          if (restored) {
            try {
              setupEngine(restored, clientId.trim());
              set({ connected: true, status: "idle", lastError: null });
              if (autoSync) scheduleAutoSync(800);
            } catch {
              clearSessionToken();
            }
          }
        }
        armPeriodicSync();
      },

      connect: async () => {
        const clientId = get().clientId.trim();
        if (!clientId) {
          set({ status: "error", lastError: "Enter a Google OAuth client ID first." });
          return;
        }
        if (get().status === "connecting" || get().status === "syncing") return;
        set({ status: "connecting", lastError: null });
        try {
          const token = await requestGoogleToken(clientId);
          if (!adapterRef) throw new Error("Sync is not initialized.");
          setupEngine(token, clientId);
          set({ connected: true, status: "idle", lastError: null });
          await get().syncNow();
        } catch (error) {
          activeToken = null;
          tokenManager = null;
          engine = null;
          set({
            connected: false,
            status: "error",
            lastError: errorMessage(error),
          });
        }
      },

      disconnect: async () => {
        const token = activeToken?.accessToken;
        if (editTimer) clearTimeout(editTimer);
        editTimer = null;
        activeToken = null;
        tokenManager?.clear();
        tokenManager = null;
        engine = null;
        clearSessionToken();
        set({ connected: false, status: "disconnected", lastError: null });
        if (token) void revokeGoogleToken(token);
      },

      syncNow: async () => {
        if (syncInFlight) {
          pendingAutoSync = true;
          return syncInFlight;
        }
        const state = get();
        if (!engine || !state.connected) {
          if (state.status !== "disconnected" || !state.clientId.trim()) {
            set({ status: "error", lastError: "Connect your Google account to sync." });
          }
          return;
        }
        const run = (async () => {
          if (typeof navigator !== "undefined" && navigator.onLine === false) {
            set({
              status: "error",
              lastError: "Offline — changes will sync when the connection returns.",
            });
            return;
          }
          set({ status: "syncing", lastError: null });
          try {
            const result = await engine!.sync();
            if (vaultRef && hasLocalChanges(result)) {
              suppressEvents = true;
              try {
                await vaultRef.load();
              } finally {
                suppressEvents = false;
              }
            }
            const saved = await engine!.loadState();
            set({
              status: "idle",
              connected: true,
              lastSync: saved.lastSync,
              journal: saved.journal,
              lastSummary: {
                uploaded: result.uploaded.length,
                downloaded: result.downloaded.length,
                deletedLocal: result.deletedLocal.length,
                deletedRemote: result.deletedRemote.length,
                conflicts: result.conflicts.length,
              },
            });
          } catch (error) {
            const message = errorMessage(error);
            const authProblem =
              error instanceof Error &&
              (error.name === "GoogleAuthError" || /401|session expired/i.test(message));
            if (authProblem) {
              tokenManager?.clear();
              activeToken = null;
              clearSessionToken();
            }
            set({
              status: "error",
              lastError: message,
              ...(authProblem ? { connected: false } : {}),
            });
          }
        })();
        syncInFlight = run.finally(() => {
          syncInFlight = null;
          if (pendingAutoSync) {
            pendingAutoSync = false;
            scheduleAutoSync(600);
          }
        });
        return syncInFlight;
      },
    }),
    {
      name: "secondbrain-sync",
      partialize: (state) => ({
        clientId: state.clientId,
        autoSync: state.autoSync,
      }),
    },
  ),
);
