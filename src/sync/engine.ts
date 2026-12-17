/**
 * Pure bidirectional sync engine.
 *
 * Compares the local vault (via VaultAdapter), the remote provider snapshot
 * and the last-synced base state, then performs a 3-way merge:
 *
 *   - only local changed / exists        -> upload
 *   - only remote changed / exists       -> download
 *   - local deleted, remote unchanged    -> delete remote
 *   - remote deleted, local unchanged    -> delete local
 *   - deleted on one side, edited other  -> resurrect (never lose edits)
 *   - edited on both sides               -> conflict: keep local as the main
 *                                           file, store the remote version as
 *                                           "Note (conflict <date>).md" locally
 *                                           and remotely
 *
 * Nothing is overwritten silently. The base state and journal are persisted in
 * adapter metadata (`sync-state`), never as vault files.
 */

import type { VaultAdapter } from "../storage/adapter.js";
import {
  EMPTY_SYNC_STATE,
  type JournalEntry,
  type RemoteFile,
  type SyncProvider,
  type SyncState,
} from "./types.js";

export const SYNC_STATE_KEY = "sync-state";
const JOURNAL_CAP = 100;

export interface SyncResult {
  uploaded: string[];
  downloaded: string[];
  deletedLocal: string[];
  deletedRemote: string[];
  /** Paths of conflict copies created locally + remotely. */
  conflicts: string[];
  unchanged: number;
}

export interface SyncEngineOptions {
  /** Clock injection for deterministic tests. Defaults to Date.now. */
  now?: () => number;
  /** Adapter metadata key holding the sync base state. */
  stateKey?: string;
}

/** SHA-256 hex digest of bytes (Web Crypto, available in browsers and Node). */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data as unknown as BufferSource);
  const bytes = new Uint8Array(digest);
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/** UTF-8 bytes equality-aware hash of text. */
export async function hashText(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text));
}

export function emptyResult(): SyncResult {
  return {
    uploaded: [],
    downloaded: [],
    deletedLocal: [],
    deletedRemote: [],
    conflicts: [],
    unchanged: 0,
  };
}

export function hasLocalChanges(result: SyncResult): boolean {
  return (
    result.downloaded.length > 0 || result.deletedLocal.length > 0 || result.conflicts.length > 0
  );
}

/** Reads the persisted sync base state (returns an empty state on error). */
export async function readSyncState(
  adapter: VaultAdapter,
  stateKey: string = SYNC_STATE_KEY,
): Promise<SyncState> {
  try {
    const raw = await adapter.readMeta(stateKey);
    if (!raw) return { ...EMPTY_SYNC_STATE, files: {}, journal: [] };
    const parsed = JSON.parse(raw) as Partial<SyncState>;
    return {
      lastSync: typeof parsed.lastSync === "number" ? parsed.lastSync : null,
      files: parsed.files && typeof parsed.files === "object" ? parsed.files : {},
      journal: Array.isArray(parsed.journal) ? parsed.journal : [],
    };
  } catch {
    return { ...EMPTY_SYNC_STATE, files: {}, journal: [] };
  }
}

interface LocalFile {
  hash: string;
  data: Uint8Array;
  dirty: boolean;
}

export class SyncEngine {
  private adapter: VaultAdapter;
  private provider: SyncProvider;
  private now: () => number;
  private stateKey: string;

  constructor(adapter: VaultAdapter, provider: SyncProvider, options: SyncEngineOptions = {}) {
    this.adapter = adapter;
    this.provider = provider;
    this.now = options.now ?? (() => Date.now());
    this.stateKey = options.stateKey ?? SYNC_STATE_KEY;
  }

  async loadState(): Promise<SyncState> {
    return readSyncState(this.adapter, this.stateKey);
  }

  async saveState(state: SyncState): Promise<void> {
    await this.adapter.writeMeta(this.stateKey, JSON.stringify(state));
  }

  async sync(): Promise<SyncResult> {
    const state = await this.loadState();
    const result = emptyResult();
    const journal: JournalEntry[] = [];
    const stamp = this.now();

    // Local snapshot: read + hash every file. Files are cached in memory so
    // uploads never re-read from the adapter.
    const filePaths = await this.adapter.listFiles();
    const local = new Map<string, LocalFile>();
    for (const path of filePaths) {
      const data = await this.adapter.readFile(path);
      if (data === null) continue;
      local.set(path, { hash: await sha256Hex(data), data, dirty: false });
    }

    // Remote snapshot. If the backend lists duplicate paths (e.g. a previous
    // crashed upload), keep the newest by modifiedTime.
    const remoteList = await this.provider.list();
    const remote = new Map<string, RemoteFile>();
    for (const file of remoteList) {
      const existing = remote.get(file.path);
      if (!existing) {
        remote.set(file.path, file);
      } else {
        const keepNew =
          (file.modifiedTime ?? "") >= (existing.modifiedTime ?? "") ? file : existing;
        const drop = keepNew === file ? existing : file;
        remote.set(file.path, keepNew);
        await this.provider.remove(drop).catch(() => undefined);
      }
    }

    const paths = new Set<string>([...local.keys(), ...remote.keys(), ...Object.keys(state.files)]);

    const upload = async (
      path: string,
      data: Uint8Array,
      hash: string,
      existing: RemoteFile | null,
      action: JournalEntry["action"] = "upload",
    ): Promise<RemoteFile> => {
      const created = await this.provider.upload(path, data, hash, existing);
      state.files[path] = { hash, remoteId: created.id };
      remote.set(path, created);
      if (action === "upload") result.uploaded.push(path);
      journal.push({ ts: stamp, action, path });
      return created;
    };

    const download = async (remoteFile: RemoteFile): Promise<Uint8Array> => {
      const data = await this.provider.download(remoteFile);
      const actualHash = await sha256Hex(data);
      await this.adapter.writeFile(remoteFile.path, data);
      local.set(remoteFile.path, { hash: actualHash, data, dirty: true });
      state.files[remoteFile.path] = { hash: actualHash, remoteId: remoteFile.id };
      result.downloaded.push(remoteFile.path);
      journal.push({ ts: stamp, action: "download", path: remoteFile.path });
      return data;
    };

    const deleteRemote = async (remoteFile: RemoteFile): Promise<void> => {
      await this.provider.remove(remoteFile);
      remote.delete(remoteFile.path);
      delete state.files[remoteFile.path];
      result.deletedRemote.push(remoteFile.path);
      journal.push({ ts: stamp, action: "delete-remote", path: remoteFile.path });
    };

    const deleteLocal = async (path: string): Promise<void> => {
      await this.adapter.deleteFile(path);
      local.delete(path);
      delete state.files[path];
      result.deletedLocal.push(path);
      journal.push({ ts: stamp, action: "delete-local", path });
    };

    const resolveConflict = async (
      path: string,
      localFile: LocalFile,
      remoteFile: RemoteFile,
    ): Promise<void> => {
      const remoteData = await this.provider.download(remoteFile);
      const remoteHash = await sha256Hex(remoteData);
      const conflictPath = await this.uniqueConflictPath(path, stamp, new Set([...local.keys()]));
      // Remote version becomes the conflict copy (locally and remotely).
      await this.adapter.writeFile(conflictPath, remoteData);
      local.set(conflictPath, { hash: remoteHash, data: remoteData, dirty: true });
      await upload(conflictPath, remoteData, remoteHash, null);
      // Local version stays the main file and is pushed to remote.
      await upload(path, localFile.data, localFile.hash, remoteFile);
      // Conflict copies are reported through `conflicts`, not `uploaded`.
      result.uploaded = result.uploaded.filter((p) => p !== conflictPath && p !== path);
      result.conflicts.push(conflictPath);
      journal.push({
        ts: stamp,
        action: "conflict",
        path,
        detail: conflictPath,
      });
    };

    for (const path of [...paths].sort()) {
      const localFile = local.get(path) ?? null;
      const remoteFile = remote.get(path) ?? null;
      const base = state.files[path];

      if (localFile && remoteFile) {
        if (localFile.hash === remoteFile.hash) {
          // Already identical; normalize base state.
          state.files[path] = { hash: localFile.hash, remoteId: remoteFile.id };
          result.unchanged++;
          continue;
        }
        if (!base) {
          // Both sides independently created the same path with different data.
          await resolveConflict(path, localFile, remoteFile);
          continue;
        }
        const localChanged = localFile.hash !== base.hash;
        const remoteChanged = remoteFile.hash !== base.hash;
        if (localChanged && remoteChanged) {
          await resolveConflict(path, localFile, remoteFile);
        } else if (localChanged) {
          await upload(path, localFile.data, localFile.hash, remoteFile);
        } else if (remoteChanged) {
          await download(remoteFile);
        } else {
          // Neither side hash matches base (e.g. criss-cross); prefer remote
          // metadata consistency by uploading the local copy? Treat as no-op
          // only when base equals neither — this should not happen because
          // base always comes from a synced hash. Resolve conservatively:
          await resolveConflict(path, localFile, remoteFile);
        }
        continue;
      }

      if (localFile && !remoteFile) {
        if (!base) {
          // New local file.
          await upload(path, localFile.data, localFile.hash, null);
        } else if (localFile.hash === base.hash) {
          // Deleted remotely, unchanged locally -> propagate deletion.
          await deleteLocal(path);
        } else {
          // Edited locally while deleted remotely -> resurrect remote copy.
          await upload(path, localFile.data, localFile.hash, null);
        }
        continue;
      }

      if (!localFile && remoteFile) {
        if (!base) {
          // New remote file.
          await download(remoteFile);
        } else if (remoteFile.hash === base.hash) {
          // Deleted locally, unchanged remotely -> propagate deletion.
          await deleteRemote(remoteFile);
        } else {
          // Edited remotely while deleted locally -> resurrect local copy.
          await download(remoteFile);
        }
        continue;
      }

      // Neither side has the file anymore; drop stale base entry.
      delete state.files[path];
    }

    state.lastSync = this.now();
    state.journal = [...state.journal, ...journal].slice(-JOURNAL_CAP);
    await this.saveState(state);
    return result;
  }

  private async uniqueConflictPath(path: string, ts: number, taken: Set<string>): Promise<string> {
    const stamp = formatConflictStamp(ts);
    const slash = path.lastIndexOf("/");
    const dir = slash === -1 ? "" : path.slice(0, slash + 1);
    const name = slash === -1 ? path : path.slice(slash + 1);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    let candidate = `${dir}${stem} (conflict ${stamp})${ext}`;
    let counter = 2;
    while (taken.has(candidate) || (await this.adapter.exists(candidate))) {
      candidate = `${dir}${stem} (conflict ${stamp} ${counter})${ext}`;
      counter++;
    }
    return candidate;
  }
}

/** Formats a timestamp as "YYYY-MM-DD HHMMSS" (UTC, filesystem-safe). */
export function formatConflictStamp(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
  );
}
