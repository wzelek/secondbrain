/**
 * In-memory vault adapter. Used by unit tests and as a fallback when
 * persistence is unavailable. Implements the same contract as IndexedDbAdapter.
 */

import type { VaultAdapter } from "./adapter.js";

export class MemoryAdapter implements VaultAdapter {
  readonly id = "memory";
  readonly kind = "memory";
  private files = new Map<string, Uint8Array>();
  private meta = new Map<string, string>();

  async listFiles(): Promise<string[]> {
    return [...this.files.keys()].sort();
  }

  async readFile(path: string): Promise<Uint8Array | null> {
    const data = this.files.get(path);
    return data ? data.slice() : null;
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    this.files.set(path, data.slice());
  }

  async deleteFile(path: string): Promise<void> {
    this.files.delete(path);
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path);
  }

  async readMeta(key: string): Promise<string | null> {
    return this.meta.get(key) ?? null;
  }

  async writeMeta(key: string, value: string): Promise<void> {
    this.meta.set(key, value);
  }

  async clear(): Promise<void> {
    this.files.clear();
    this.meta.clear();
  }
}
