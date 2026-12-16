/**
 * IndexedDB-backed vault adapter for the web build.
 *
 * One object store holds all files keyed by vault-relative path.
 * Writes are single-record put operations (atomic per file at the IDB level);
 * the vault service adds journaling for multi-file operations.
 */

import type { VaultAdapter } from "./adapter.js";

const DB_PREFIX = "secondbrain";
const DB_VERSION = 1;
const STORE = "files";
const META = "meta";

function openDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
      if (!db.objectStoreNames.contains(META)) {
        db.createObjectStore(META);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export class IndexedDbAdapter implements VaultAdapter {
  readonly id: string;
  readonly kind = "indexeddb";
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(vaultName = "default") {
    this.id = `${DB_PREFIX}-${vaultName}`;
  }

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) this.dbPromise = openDb(this.id);
    return this.dbPromise;
  }

  async listFiles(): Promise<string[]> {
    const db = await this.db();
    const tx = db.transaction(STORE, "readonly");
    const store = tx.objectStore(STORE);
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const req = store.getAllKeys();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("listFiles failed"));
    });
    await txDone(tx);
    return keys.map(String).sort();
  }

  async readFile(path: string): Promise<Uint8Array | null> {
    const db = await this.db();
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(path);
    const value = await new Promise<Uint8Array | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as Uint8Array | undefined);
      req.onerror = () => reject(req.error ?? new Error("readFile failed"));
    });
    await txDone(tx);
    return value ? new Uint8Array(value) : null;
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(data.slice(), path);
    await txDone(tx);
  }

  async deleteFile(path: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(path);
    await txDone(tx);
  }

  async exists(path: string): Promise<boolean> {
    const db = await this.db();
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getKey(path);
    const key = await new Promise<IDBValidKey | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("exists failed"));
    });
    await txDone(tx);
    return key !== undefined;
  }

  async readMeta(key: string): Promise<string | null> {
    const db = await this.db();
    const tx = db.transaction(META, "readonly");
    const req = tx.objectStore(META).get(key);
    const value = await new Promise<string | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as string | undefined);
      req.onerror = () => reject(req.error ?? new Error("readMeta failed"));
    });
    await txDone(tx);
    return value ?? null;
  }

  async writeMeta(key: string, value: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(META, "readwrite");
    tx.objectStore(META).put(value, key);
    await txDone(tx);
  }

  async clear(): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([STORE, META], "readwrite");
    tx.objectStore(STORE).clear();
    tx.objectStore(META).clear();
    await txDone(tx);
  }
}
