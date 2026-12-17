import { describe, expect, it } from "vitest";
import { MemoryAdapter } from "../storage/memory.js";
import { decodeText, encodeText } from "../storage/adapter.js";
import { SyncEngine, formatConflictStamp, hasLocalChanges, hashText, sha256Hex } from "./engine.js";
import type { RemoteFile, SyncProvider } from "./types.js";

class FakeProvider implements SyncProvider {
  readonly name = "fake";
  files = new Map<string, { id: string; data: Uint8Array; hash: string; modifiedTime: string }>();
  private seq = 0;
  uploads: { path: string; id: string; updated: boolean }[] = [];
  deletes: string[] = [];
  downloads: string[] = [];

  private byId(id: string) {
    for (const [path, entry] of this.files) if (entry.id === id) return { path, entry };
    return null;
  }

  async list(): Promise<RemoteFile[]> {
    return [...this.files.entries()].map(([path, entry]) => ({
      path,
      hash: entry.hash,
      id: entry.id,
      modifiedTime: entry.modifiedTime,
    }));
  }

  async download(remote: RemoteFile): Promise<Uint8Array> {
    this.downloads.push(remote.path);
    const found = this.byId(remote.id);
    if (!found) throw new Error(`missing remote ${remote.path}`);
    return found.entry.data.slice();
  }

  async upload(
    path: string,
    data: Uint8Array,
    hash: string,
    existing: RemoteFile | null,
  ): Promise<RemoteFile> {
    const id = existing?.id ?? `r${++this.seq}`;
    const modifiedTime = new Date(1_700_000_000_000 + this.seq * 1000).toISOString();
    this.files.set(path, { id, data: data.slice(), hash, modifiedTime });
    this.uploads.push({ path, id, updated: existing !== null });
    return { path, hash, id, modifiedTime };
  }

  async remove(remote: RemoteFile): Promise<void> {
    this.deletes.push(remote.path);
    this.files.delete(remote.path);
  }

  async seedFile(path: string, content: Uint8Array): Promise<RemoteFile> {
    const hash = await sha256Hex(content);
    const id = `seed-${++this.seq}`;
    const modifiedTime = "2026-01-01T00:00:00.000Z";
    this.files.set(path, { id, data: content.slice(), hash, modifiedTime });
    return { path, hash, id, modifiedTime };
  }
}

async function seedRemote(provider: FakeProvider, path: string, content: Uint8Array) {
  return provider.seedFile(path, content);
}

function setup() {
  const adapter = new MemoryAdapter();
  const provider = new FakeProvider();
  let clock = 1_760_000_000_000;
  const engine = new SyncEngine(adapter, provider, {
    now: () => clock,
    stateKey: "sync-state-test",
  });
  return {
    adapter,
    provider,
    engine,
    advance: (ms: number) => {
      clock += ms;
    },
    setClock: (ts: number) => {
      clock = ts;
    },
  };
}

describe("hash helpers", () => {
  it("computes SHA-256 hex of bytes and text", async () => {
    const data = encodeText("hello");
    const digest = await sha256Hex(data);
    expect(digest).toHaveLength(64);
    expect(digest).toBe("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
    expect(await hashText("hello")).toBe(digest);
  });

  it("formats conflict stamps in UTC", () => {
    expect(formatConflictStamp(Date.UTC(2026, 11, 17, 9, 5, 3))).toBe("2026-12-17 090503");
  });
});

describe("SyncEngine bidirectional sync", () => {
  it("uploads new local notes and attachments on first sync", async () => {
    const { adapter, provider, engine } = setup();
    await adapter.writeFile("notes/A.md", encodeText("# A"));
    await adapter.writeFile("attachments/pic.bin", new Uint8Array([1, 2, 3, 255]));

    const result = await engine.sync();
    expect(result.uploaded.sort()).toEqual(["attachments/pic.bin", "notes/A.md"]);
    expect(result.conflicts).toEqual([]);
    expect(provider.files.size).toBe(2);
    expect(provider.uploads.every((u) => !u.updated)).toBe(true);
    expect(decodeText(provider.files.get("notes/A.md")!.data)).toBe("# A");
    expect([...provider.files.get("attachments/pic.bin")!.data]).toEqual([1, 2, 3, 255]);

    const state = await engine.loadState();
    expect(state.lastSync).toBe(1_760_000_000_000);
    expect(Object.keys(state.files).sort()).toEqual(["attachments/pic.bin", "notes/A.md"]);
    expect(state.journal.map((j) => j.action)).toEqual(["upload", "upload"]);
  });

  it("is a no-op when nothing changed", async () => {
    const { adapter, provider, engine } = setup();
    await adapter.writeFile("A.md", encodeText("A"));
    await engine.sync();
    const uploadsBefore = provider.uploads.length;

    const result = await engine.sync();
    expect(result).toEqual({
      uploaded: [],
      downloaded: [],
      deletedLocal: [],
      deletedRemote: [],
      conflicts: [],
      unchanged: 1,
    });
    expect(hasLocalChanges(result)).toBe(false);
    expect(provider.uploads.length).toBe(uploadsBefore);
  });

  it("downloads remote-only notes and binary attachments", async () => {
    const { adapter, provider, engine } = setup();
    await seedRemote(provider, "Inbox/Remote.md", encodeText("remote body"));
    const binary = new Uint8Array([0, 255, 13, 10, 42]);
    await seedRemote(provider, "attachments/doc.pdf", binary);

    const result = await engine.sync();
    expect(result.downloaded.sort()).toEqual(["Inbox/Remote.md", "attachments/doc.pdf"]);
    expect(hasLocalChanges(result)).toBe(true);
    expect(decodeText((await adapter.readFile("Inbox/Remote.md"))!)).toBe("remote body");
    expect([...(await adapter.readFile("attachments/doc.pdf"))!]).toEqual([0, 255, 13, 10, 42]);
  });

  it("uploads a local edit in place (same remote id)", async () => {
    const { adapter, provider, engine } = setup();
    await adapter.writeFile("A.md", encodeText("v1"));
    await engine.sync();
    const remoteId = (await engine.loadState()).files["A.md"].remoteId;

    await adapter.writeFile("A.md", encodeText("v2"));
    const result = await engine.sync();
    expect(result.uploaded).toEqual(["A.md"]);
    expect(provider.files.get("A.md")!.id).toBe(remoteId);
    expect(provider.uploads.at(-1)).toMatchObject({ path: "A.md", updated: true });
    expect(decodeText(provider.files.get("A.md")!.data)).toBe("v2");
  });

  it("downloads a remote edit", async () => {
    const { adapter, provider, engine } = setup();
    const seeded = await seedRemote(provider, "A.md", encodeText("v1"));
    await engine.sync();
    expect(decodeText((await adapter.readFile("A.md"))!)).toBe("v1");

    // Simulate another device uploading v2 with a new hash.
    const data = encodeText("v2");
    const hash = await sha256Hex(data);
    provider.files.set("A.md", {
      id: seeded.id,
      data,
      hash,
      modifiedTime: "2026-06-01T00:00:00.000Z",
    });

    const result = await engine.sync();
    expect(result.downloaded).toEqual(["A.md"]);
    expect(decodeText((await adapter.readFile("A.md"))!)).toBe("v2");
  });

  it("propagates local deletion to remote", async () => {
    const { adapter, provider, engine } = setup();
    await adapter.writeFile("A.md", encodeText("A"));
    await engine.sync();
    await adapter.deleteFile("A.md");

    const result = await engine.sync();
    expect(result.deletedRemote).toEqual(["A.md"]);
    expect(provider.files.has("A.md")).toBe(false);
    expect((await engine.loadState()).files["A.md"]).toBeUndefined();
  });

  it("propagates remote deletion to local", async () => {
    const { adapter, provider, engine } = setup();
    await adapter.writeFile("A.md", encodeText("A"));
    await engine.sync();
    provider.files.delete("A.md");

    const result = await engine.sync();
    expect(result.deletedLocal).toEqual(["A.md"]);
    expect(await adapter.exists("A.md")).toBe(false);
  });

  it("resurrects a local edit when remote copy was deleted", async () => {
    const { adapter, provider, engine } = setup();
    await adapter.writeFile("A.md", encodeText("v1"));
    await engine.sync();
    provider.files.delete("A.md");
    await adapter.writeFile("A.md", encodeText("edited locally"));

    const result = await engine.sync();
    expect(result.uploaded).toEqual(["A.md"]);
    expect(result.deletedLocal).toEqual([]);
    expect(decodeText(provider.files.get("A.md")!.data)).toBe("edited locally");
  });

  it("resurrects a remote edit when local copy was deleted", async () => {
    const { adapter, provider, engine } = setup();
    const seeded = await seedRemote(provider, "A.md", encodeText("v1"));
    await engine.sync();
    await adapter.deleteFile("A.md");
    const data = encodeText("edited remotely");
    provider.files.set("A.md", {
      id: seeded.id,
      data,
      hash: await sha256Hex(data),
      modifiedTime: "2026-07-01T00:00:00.000Z",
    });

    const result = await engine.sync();
    expect(result.downloaded).toEqual(["A.md"]);
    expect(result.deletedRemote).toEqual([]);
    expect(decodeText((await adapter.readFile("A.md"))!)).toBe("edited remotely");
  });

  it("keeps both versions on conflicting edits (conflict copy) without silent loss", async () => {
    const { adapter, provider, engine, setClock } = setup();
    const seeded = await seedRemote(provider, "folder/Note.md", encodeText("base"));
    await engine.sync();

    // Remote edits to "remote version"; local edits to "local version".
    const remoteData = encodeText("remote version");
    provider.files.set("folder/Note.md", {
      id: seeded.id,
      data: remoteData,
      hash: await sha256Hex(remoteData),
      modifiedTime: "2026-08-01T00:00:00.000Z",
    });
    await adapter.writeFile("folder/Note.md", encodeText("local version"));
    setClock(Date.UTC(2026, 11, 17, 9, 5, 3));

    const result = await engine.sync();
    const conflictPath = "folder/Note (conflict 2026-12-17 090503).md";
    expect(result.conflicts).toEqual([conflictPath]);
    expect(result.uploaded).toEqual([]);

    // Local main keeps the local version; conflict copy keeps remote version.
    expect(decodeText((await adapter.readFile("folder/Note.md"))!)).toBe("local version");
    expect(decodeText((await adapter.readFile(conflictPath))!)).toBe("remote version");

    // Both exist remotely as well.
    expect(decodeText(provider.files.get("folder/Note.md")!.data)).toBe("local version");
    expect(decodeText(provider.files.get(conflictPath)!.data)).toBe("remote version");

    const state = await engine.loadState();
    expect(state.files["folder/Note.md"].hash).toBe(await hashText("local version"));
    expect(state.files[conflictPath].hash).toBe(await hashText("remote version"));
    expect(state.journal.at(-1)).toMatchObject({
      action: "conflict",
      path: "folder/Note.md",
      detail: conflictPath,
    });

    // A follow-up sync is stable (no repeated conflict copies).
    const next = await engine.sync();
    expect(next.conflicts).toEqual([]);
    expect(next.unchanged).toBe(2);
  });

  it("treats independently created same-path files as a conflict", async () => {
    const { adapter, provider, engine, setClock } = setup();
    await seedRemote(provider, "Same.md", encodeText("remote"));
    await adapter.writeFile("Same.md", encodeText("local"));
    setClock(Date.UTC(2026, 0, 2, 3, 4, 5));

    const result = await engine.sync();
    expect(result.conflicts).toEqual(["Same (conflict 2026-01-02 030405).md"]);
    expect(decodeText((await adapter.readFile("Same.md"))!)).toBe("local");
    expect(decodeText((await adapter.readFile(result.conflicts[0]))!)).toBe("remote");
  });

  it("disambiguates repeated conflict copies at the same timestamp", async () => {
    const { adapter, provider, engine, setClock } = setup();
    const seeded = await seedRemote(provider, "Note.md", encodeText("base"));
    await engine.sync();
    setClock(Date.UTC(2026, 4, 5, 6, 7, 8));
    await adapter.writeFile("Note (conflict 2026-05-05 060708).md", encodeText("existing copy"));

    const remoteData = encodeText("remote");
    provider.files.set("Note.md", {
      id: seeded.id,
      data: remoteData,
      hash: await sha256Hex(remoteData),
      modifiedTime: "2026-09-01T00:00:00.000Z",
    });
    await adapter.writeFile("Note.md", encodeText("local"));

    const result = await engine.sync();
    expect(result.conflicts).toEqual(["Note (conflict 2026-05-05 060708 2).md"]);
  });

  it("cleans stale base entries when both sides deleted the file", async () => {
    const { adapter, provider, engine } = setup();
    await adapter.writeFile("A.md", encodeText("A"));
    await engine.sync();
    await adapter.deleteFile("A.md");
    provider.files.delete("A.md");

    await engine.sync();
    expect((await engine.loadState()).files["A.md"]).toBeUndefined();
  });

  it("deduplicates remote paths keeping the newest modifiedTime", async () => {
    const { adapter, engine, provider } = setup();
    const oldData = encodeText("old");
    const newData = encodeText("new");
    provider.files.set("A.md", {
      id: "old-id",
      data: oldData,
      hash: await sha256Hex(oldData),
      modifiedTime: "2026-01-01T00:00:00.000Z",
    });
    provider.files.set("A.md", {
      id: "new-id",
      data: newData,
      hash: await sha256Hex(newData),
      modifiedTime: "2026-02-01T00:00:00.000Z",
    });
    provider.list = async () => [
      {
        path: "A.md",
        hash: await sha256Hex(oldData),
        id: "old-id",
        modifiedTime: "2026-01-01T00:00:00.000Z",
      },
      {
        path: "A.md",
        hash: await sha256Hex(newData),
        id: "new-id",
        modifiedTime: "2026-02-01T00:00:00.000Z",
      },
    ];
    // Make the provider's download/remove work with duplicates.
    const originalDownload = provider.download.bind(provider);
    provider.download = async (remote) => {
      if (remote.id === "old-id") return oldData.slice();
      if (remote.id === "new-id") return newData.slice();
      return originalDownload(remote);
    };
    provider.remove = async (remote) => {
      provider.deletes.push(remote.id);
    };

    await engine.sync();
    expect(decodeText((await adapter.readFile("A.md"))!)).toBe("new");
    expect(provider.deletes).toEqual(["old-id"]);
  });

  it("serializes and restores state through metadata (not files)", async () => {
    const { adapter, engine } = setup();
    await adapter.writeFile("A.md", encodeText("A"));
    await engine.sync();
    const raw = await adapter.readMeta("sync-state-test");
    expect(raw).toContain("A.md");
    expect(await adapter.listFiles()).toEqual(["A.md"]);
    expect((await engine.loadState()).files["A.md"].hash).toBe(await hashText("A"));
  });

  it("tolerates corrupt persisted state", async () => {
    const { adapter, engine } = setup();
    await adapter.writeMeta("sync-state-test", "{not json");
    const state = await engine.loadState();
    expect(state).toEqual({ lastSync: null, files: {}, journal: [] });
  });
});
