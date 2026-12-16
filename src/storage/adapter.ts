/**
 * Storage abstraction for vaults.
 *
 * The core application only talks to this interface, so the same code runs
 * in the browser (IndexedDB adapter), in a Tauri desktop shell (filesystem
 * adapter, future phase) or in tests (memory adapter).
 *
 * All paths are vault-relative, "/"-separated (see core/filetree.ts).
 */

export interface VaultAdapter {
  /** Unique identifier of the underlying store (for diagnostics/UI). */
  readonly id: string;
  /** Human-readable store type ("indexeddb" | "memory" | "fs" | ...). */
  readonly kind: string;
  /** Lists every file path in the vault (attachments included). */
  listFiles(): Promise<string[]>;
  /** Reads a file; returns null when it does not exist. */
  readFile(path: string): Promise<Uint8Array | null>;
  /** Writes a file atomically (replaces existing content). */
  writeFile(path: string, data: Uint8Array): Promise<void>;
  /** Deletes a file; no-op when missing. */
  deleteFile(path: string): Promise<void>;
  /** Whether a file exists. */
  exists(path: string): Promise<boolean>;
  /** Reads an application metadata record (null when absent). */
  readMeta(key: string): Promise<string | null>;
  /** Writes an application metadata record. */
  writeMeta(key: string, value: string): Promise<void>;
  /** Removes everything (used by "delete vault" flows). */
  clear(): Promise<void>;
}

/** UTF-8 helpers shared by adapters. */
export function encodeText(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function decodeText(data: Uint8Array): string {
  return new TextDecoder().decode(data);
}
