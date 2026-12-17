/**
 * Provider-independent synchronization contracts.
 *
 * The sync engine never talks to a cloud API directly: it operates on a
 * {@link SyncProvider} (list/download/upload/remove) and a local
 * {@link VaultAdapter}. Google Drive is the first provider; any future
 * backend (WebDAV, S3, ...) only needs to implement this small interface.
 */

export interface RemoteFile {
  /** Vault-relative path ("folder/Note.md"). */
  path: string;
  /** SHA-256 hex digest of the file bytes (stored in provider metadata). */
  hash: string;
  /** Provider-specific identifier (Google Drive file id). */
  id: string;
  /** Optional remote modification timestamp (ISO string). */
  modifiedTime?: string | null;
}

export interface SyncProvider {
  readonly name: string;
  /** Lists every file stored for this vault in the remote backend. */
  list(): Promise<RemoteFile[]>;
  /** Downloads the bytes of a remote file. */
  download(remote: RemoteFile): Promise<Uint8Array>;
  /**
   * Creates or replaces a remote file. `existing` is the remote record from
   * the last sync (if any) so providers can update in place instead of
   * creating duplicates. Returns the new remote record.
   */
  upload(
    path: string,
    data: Uint8Array,
    hash: string,
    existing: RemoteFile | null,
  ): Promise<RemoteFile>;
  /** Deletes a remote file. Providers must treat "already absent" as success. */
  remove(remote: RemoteFile): Promise<void>;
}

/** Last-known synced state of one path (base for 3-way merge). */
export interface SyncBaseEntry {
  hash: string;
  remoteId: string;
}

export type JournalAction = "upload" | "download" | "delete-remote" | "delete-local" | "conflict";

export interface JournalEntry {
  ts: number;
  action: JournalAction;
  path: string;
  detail?: string;
}

export interface SyncState {
  lastSync: number | null;
  /** path -> last synced hash + remote id. */
  files: Record<string, SyncBaseEntry>;
  /** Most recent journal entries (newest last). */
  journal: JournalEntry[];
}

export const EMPTY_SYNC_STATE: SyncState = { lastSync: null, files: {}, journal: [] };
