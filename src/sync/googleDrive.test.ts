import { describe, expect, it } from "vitest";
import {
  GoogleApiError,
  GoogleAuthError,
  GoogleDriveProvider,
  GoogleTokenManager,
  type OAuthToken,
  type TokenSource,
} from "./googleDrive.js";
import type { RemoteFile } from "./types.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

class Recorder {
  calls: { url: string; init: RequestInit }[] = [];
  responses: (() => Response | Promise<Response>)[] = [];
  fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    this.calls.push({ url, init: init ?? {} });
    const next = this.responses.shift();
    if (!next) throw new Error(`unexpected fetch: ${url}`);
    return next();
  };
}

const tokens: TokenSource = {
  getToken: async () => "token-123",
};

describe("GoogleTokenManager", () => {
  it("caches a valid token and refreshes when expired or forced", async () => {
    let calls = 0;
    const manager = new GoogleTokenManager(async () => {
      calls++;
      return {
        accessToken: `tok-${calls}`,
        expiresAt: Date.now() + 3600_000,
      };
    });
    expect(await manager.getToken()).toBe("tok-1");
    expect(await manager.getToken()).toBe("tok-1");
    expect(calls).toBe(1);
    expect(await manager.getToken(true)).toBe("tok-2");
    expect(calls).toBe(2);
    expect(manager.currentToken).toBe("tok-2");
  });

  it("refreshes expired tokens and coalesces concurrent refreshes", async () => {
    let calls = 0;
    let release: ((t: OAuthToken) => void) | null = null;
    const manager = new GoogleTokenManager((force) => {
      calls++;
      if (force) return Promise.resolve({ accessToken: "forced", expiresAt: Date.now() + 1000 });
      return new Promise<OAuthToken>((resolve) => {
        release = resolve;
      });
    });
    const a = manager.getToken();
    const b = manager.getToken();
    expect(calls).toBe(1);
    release!({ accessToken: "shared", expiresAt: Date.now() - 10 });
    expect(await a).toBe("shared");
    expect(await b).toBe("shared");
    // Expired now -> next call refreshes with force=false.
    const c = manager.getToken();
    expect(calls).toBe(2);
    release!({ accessToken: "fresh", expiresAt: Date.now() + 60_000 });
    expect(await c).toBe("fresh");
    manager.clear();
    expect(manager.currentToken).toBeNull();
  });
});

describe("GoogleDriveProvider.list", () => {
  it("lists appDataFolder files across pages and filters foreign files", async () => {
    const rec = new Recorder();
    rec.responses.push(
      () =>
        jsonResponse({
          files: [
            {
              id: "f1",
              name: "A.md",
              appProperties: { sbPath: "A.md", sha256: "hash-a" },
              modifiedTime: "2026-01-01T00:00:00Z",
            },
            { id: "foreign", name: "other", appProperties: { something: "else" } },
          ],
          nextPageToken: "page-2",
        }),
      () =>
        jsonResponse({
          files: [
            {
              id: "f2",
              name: "folder∕B.md",
              appProperties: { sbPath: "folder/B.md", sha256: "hash-b" },
            },
          ],
        }),
    );
    const provider = new GoogleDriveProvider({ tokens, fetchImpl: rec.fetchImpl });
    const files = await provider.list();
    expect(files).toEqual([
      { path: "A.md", hash: "hash-a", id: "f1", modifiedTime: "2026-01-01T00:00:00Z" },
      { path: "folder/B.md", hash: "hash-b", id: "f2", modifiedTime: null },
    ]);
    expect(rec.calls).toHaveLength(2);
    const first = new URL(rec.calls[0].url);
    expect(first.origin + first.pathname).toBe("https://www.googleapis.com/drive/v3/files");
    expect(first.searchParams.get("spaces")).toBe("appDataFolder");
    expect(first.searchParams.get("q")).toBe("trashed = false");
    expect(first.searchParams.get("pageSize")).toBe("1000");
    expect(first.searchParams.get("fields")).toContain("nextPageToken");
    expect(first.searchParams.get("pageToken")).toBeNull();
    expect(new URL(rec.calls[1].url).searchParams.get("pageToken")).toBe("page-2");
    const headers = new Headers(rec.calls[0].init.headers);
    expect(headers.get("Authorization")).toBe("Bearer token-123");
  });
});

describe("GoogleDriveProvider CRUD", () => {
  it("downloads binary media with alt=media", async () => {
    const rec = new Recorder();
    rec.responses.push(() => new Response(new Uint8Array([1, 2, 3, 255]), { status: 200 }));
    const provider = new GoogleDriveProvider({ tokens, fetchImpl: rec.fetchImpl });
    const remote: RemoteFile = { path: "a.bin", hash: "h", id: "id/with slash" };
    const data = await provider.download(remote);
    expect([...data]).toEqual([1, 2, 3, 255]);
    expect(rec.calls[0].url).toBe(
      "https://www.googleapis.com/drive/v3/files/id%2Fwith%20slash?alt=media",
    );
  });

  it("uploads a new file as multipart with appDataFolder parent and metadata", async () => {
    const rec = new Recorder();
    rec.responses.push(() =>
      jsonResponse({
        id: "new-id",
        name: "folder∕Note.md",
        appProperties: { sbPath: "folder/Note.md", sha256: "hash-1" },
        modifiedTime: "2026-03-01T00:00:00Z",
      }),
    );
    const provider = new GoogleDriveProvider({ tokens, fetchImpl: rec.fetchImpl });
    const data = new TextEncoder().encode("hello drive");
    const result = await provider.upload("folder/Note.md", data, "hash-1", null);

    expect(result).toEqual({
      path: "folder/Note.md",
      hash: "hash-1",
      id: "new-id",
      modifiedTime: "2026-03-01T00:00:00Z",
    });
    const call = rec.calls[0];
    expect(call.init.method).toBe("POST");
    expect(call.url).toContain("https://www.googleapis.com/upload/drive/v3/files?");
    expect(call.url).toContain("uploadType=multipart");
    expect(call.url).toContain("fields=");
    const headers = new Headers(call.init.headers);
    const contentType = headers.get("Content-Type")!;
    expect(contentType).toMatch(/^multipart\/related; boundary=secondbrain-/);
    const boundary = contentType.split("boundary=")[1];
    const body = call.init.body as Uint8Array;
    const text = new TextDecoder().decode(body);
    expect(text).toContain(`--${boundary}\r\n`);
    expect(text).toContain("Content-Type: application/json; charset=UTF-8");
    expect(text).toContain("hello drive");
    const metadataJson = text.slice(
      text.indexOf("\r\n\r\n") + 4,
      text.indexOf(`\r\n--${boundary}`),
    );
    const metadata = JSON.parse(metadataJson) as {
      name: string;
      parents: string[];
      appProperties: Record<string, string>;
    };
    expect(metadata.name).toBe("folder∕Note.md");
    expect(metadata.parents).toEqual(["appDataFolder"]);
    expect(metadata.appProperties).toEqual({
      sbPath: "folder/Note.md",
      sha256: "hash-1",
    });
    expect(text.endsWith(`\r\n--${boundary}--\r\n`)).toBe(true);
  });

  it("updates an existing file with PATCH and keeps its id", async () => {
    const rec = new Recorder();
    rec.responses.push(() =>
      jsonResponse({
        id: "existing-id",
        name: "A.md",
        appProperties: { sbPath: "A.md", sha256: "hash-2" },
      }),
    );
    const provider = new GoogleDriveProvider({ tokens, fetchImpl: rec.fetchImpl });
    const existing: RemoteFile = { path: "A.md", hash: "hash-1", id: "existing-id" };
    const result = await provider.upload(
      "A.md",
      new TextEncoder().encode("v2"),
      "hash-2",
      existing,
    );
    expect(result.id).toBe("existing-id");
    expect(result.hash).toBe("hash-2");
    const call = rec.calls[0];
    expect(call.init.method).toBe("PATCH");
    expect(call.url).toContain("/upload/drive/v3/files/existing-id?");
    const text = new TextDecoder().decode(call.init.body as Uint8Array);
    const metadataJson = text.slice(
      text.indexOf("\r\n\r\n") + 4,
      text.indexOf("\r\n--", text.indexOf("\r\n\r\n")),
    );
    const metadata = JSON.parse(metadataJson) as Record<string, unknown>;
    expect(metadata.parents).toBeUndefined();
    expect(metadata.appProperties).toEqual({ sbPath: "A.md", sha256: "hash-2" });
  });

  it("deletes files and ignores 404", async () => {
    const rec = new Recorder();
    rec.responses.push(() => new Response(null, { status: 204 }));
    rec.responses.push(() => jsonResponse({ error: { message: "File not found" } }, 404));
    const provider = new GoogleDriveProvider({ tokens, fetchImpl: rec.fetchImpl });
    const remote: RemoteFile = { path: "A.md", hash: "h", id: "f1" };
    await provider.remove(remote);
    await provider.remove(remote); // 404 is treated as already absent
    expect(rec.calls[0].init.method).toBe("DELETE");
    expect(rec.calls[0].url).toBe("https://www.googleapis.com/drive/v3/files/f1");
  });

  it("throws GoogleApiError with the API message on failures", async () => {
    const rec = new Recorder();
    rec.responses.push(() => jsonResponse({ error: { message: "Rate limit exceeded" } }, 403));
    const provider = new GoogleDriveProvider({ tokens, fetchImpl: rec.fetchImpl });
    await expect(provider.list()).rejects.toMatchObject({
      name: "GoogleApiError",
      status: 403,
      message: "Google Drive request failed (403): Rate limit exceeded",
    });
    await expect(provider.list()).rejects.toBeInstanceOf(Error);
  });

  it("refreshes the token once on 401 and retries the request", async () => {
    let tokensIssued = 0;
    const tokenSource: TokenSource = {
      getToken: async (force) => {
        if (force) return "fresh-token";
        tokensIssued++;
        return "stale-token";
      },
    };
    const rec = new Recorder();
    rec.responses.push(() => jsonResponse({ error: { message: "Invalid Credentials" } }, 401));
    rec.responses.push(() => jsonResponse({ files: [] }));
    const provider = new GoogleDriveProvider({ tokens: tokenSource, fetchImpl: rec.fetchImpl });
    expect(await provider.list()).toEqual([]);
    expect(tokensIssued).toBe(1);
    expect(new Headers(rec.calls[1].init.headers).get("Authorization")).toBe("Bearer fresh-token");
  });

  it("throws GoogleAuthError when the retry is also unauthorized", async () => {
    const rec = new Recorder();
    rec.responses.push(() => jsonResponse({ error: { message: "Invalid Credentials" } }, 401));
    rec.responses.push(() => jsonResponse({ error: { message: "Invalid Credentials" } }, 401));
    const provider = new GoogleDriveProvider({ tokens, fetchImpl: rec.fetchImpl });
    await expect(provider.list()).rejects.toBeInstanceOf(GoogleAuthError);
  });

  it("maps 404 API errors to GoogleApiError with status", async () => {
    const error = new GoogleApiError("boom", 404);
    expect(error.name).toBe("GoogleApiError");
    expect(error.status).toBe(404);
  });
});
