/**
 * Google Drive sync provider.
 *
 * Notes and attachments are stored as regular binary files inside the app's
 * private Drive folder (`appDataFolder`, scope `drive.appdata`). Each file
 * carries its vault-relative path and SHA-256 digest in Drive `appProperties`
 * so sync does not depend on Drive file names or modification timestamps.
 *
 * The provider is pure REST (fetch) with an injected token source, so it is
 * fully unit-testable without Google credentials or network access.
 */

import type { RemoteFile, SyncProvider } from "./types.js";

export class GoogleApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "GoogleApiError";
    this.status = status;
  }
}

export class GoogleAuthError extends Error {
  constructor(message = "Google session expired — reconnect your Google account.") {
    super(message);
    this.name = "GoogleAuthError";
  }
}

export interface OAuthToken {
  accessToken: string;
  /** Epoch milliseconds when the token expires. */
  expiresAt: number;
}

export interface TokenSource {
  /** Returns a valid access token; refreshes when `forceRefresh` is set. */
  getToken(forceRefresh?: boolean): Promise<string>;
}

/**
 * Stores a short-lived access token in memory and refreshes it on demand.
 * Tokens are never persisted to localStorage, so a lost device/profile cannot
 * leak a Google session.
 */
export class GoogleTokenManager implements TokenSource {
  private token: OAuthToken | null = null;
  private refresh: (force: boolean) => Promise<OAuthToken>;
  private pending: Promise<string> | null = null;

  constructor(refresh: (force: boolean) => Promise<OAuthToken>) {
    this.refresh = refresh;
  }

  setToken(token: OAuthToken): void {
    this.token = token;
  }

  clear(): void {
    this.token = null;
  }

  get currentToken(): string | null {
    if (!this.token) return null;
    return this.token.expiresAt > Date.now() ? this.token.accessToken : null;
  }

  async getToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.currentToken) return this.currentToken;
    if (!this.pending) {
      this.pending = this.refresh(forceRefresh)
        .then((token) => {
          this.token = token;
          return token.accessToken;
        })
        .finally(() => {
          this.pending = null;
        });
    }
    return this.pending;
  }
}

interface DriveFile {
  id: string;
  name?: string;
  appProperties?: Record<string, string> | null;
  modifiedTime?: string;
}

export interface GoogleDriveProviderOptions {
  tokens: TokenSource;
  /** Injectable fetch for tests. */
  fetchImpl?: typeof fetch;
  /** Base URL override (tests). */
  apiBase?: string;
  uploadBase?: string;
}

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FIELDS = "id,name,appProperties,modifiedTime";

/** Drive restricts some characters in names; a slash is replaced for readability. */
function displayName(path: string): string {
  return path.split("/").join("∕");
}

function encodeBoundaryBody(metadata: unknown, data: Uint8Array, boundary: string): Uint8Array {
  const encoder = new TextEncoder();
  const head = encoder.encode(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`,
  );
  const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
  const out = new Uint8Array(head.length + data.length + tail.length);
  out.set(head, 0);
  out.set(data, head.length);
  out.set(tail, head.length + data.length);
  return out;
}

function randomBoundary(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return `secondbrain-${hex}`;
}

function toRemoteFile(file: DriveFile): RemoteFile | null {
  const path = file.appProperties?.sbPath;
  const hash = file.appProperties?.sha256;
  if (!path || !hash || typeof path !== "string" || typeof hash !== "string") return null;
  return { path, hash, id: file.id, modifiedTime: file.modifiedTime ?? null };
}

export class GoogleDriveProvider implements SyncProvider {
  readonly name = "google-drive";
  private tokens: TokenSource;
  private fetchImpl: typeof fetch;
  private apiBase: string;
  private uploadBase: string;

  constructor(options: GoogleDriveProviderOptions) {
    this.tokens = options.tokens;
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.apiBase = options.apiBase ?? DRIVE_API;
    this.uploadBase = options.uploadBase ?? DRIVE_UPLOAD;
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.tokens.getToken(attempt > 0);
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${token}`);
      const res = await this.fetchImpl(url, { ...init, headers });
      if (res.status === 401) {
        lastError = new GoogleAuthError();
        if (attempt === 0) continue;
        throw lastError;
      }
      if (!res.ok) {
        let detail = "";
        try {
          const text = await res.text();
          const parsed = JSON.parse(text) as { error?: { message?: string } };
          detail = parsed.error?.message ?? text;
        } catch {
          // Body already consumed or non-JSON.
        }
        throw new GoogleApiError(
          `Google Drive request failed (${res.status})${detail ? `: ${detail}` : ""}`,
          res.status,
        );
      }
      return res;
    }
    throw lastError instanceof Error ? lastError : new GoogleAuthError();
  }

  async list(): Promise<RemoteFile[]> {
    const result: RemoteFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        spaces: "appDataFolder",
        pageSize: "1000",
        q: "trashed = false",
        fields: `nextPageToken,files(${FIELDS})`,
      });
      if (pageToken) params.set("pageToken", pageToken);
      const res = await this.request(`${this.apiBase}/files?${params.toString()}`);
      const json = (await res.json()) as {
        files?: DriveFile[];
        nextPageToken?: string;
      };
      for (const file of json.files ?? []) {
        const mapped = toRemoteFile(file);
        if (mapped) result.push(mapped);
      }
      pageToken = json.nextPageToken;
    } while (pageToken);
    // Deterministic order (stable for tests and merges).
    result.sort((a, b) => a.path.localeCompare(b.path));
    return result;
  }

  async download(remote: RemoteFile): Promise<Uint8Array> {
    const res = await this.request(
      `${this.apiBase}/files/${encodeURIComponent(remote.id)}?alt=media`,
    );
    return new Uint8Array(await res.arrayBuffer());
  }

  async upload(
    path: string,
    data: Uint8Array,
    hash: string,
    existing: RemoteFile | null,
  ): Promise<RemoteFile> {
    const metadata: Record<string, unknown> = {
      name: displayName(path),
      appProperties: { sbPath: path, sha256: hash },
    };
    if (!existing) metadata.parents = ["appDataFolder"];
    const boundary = randomBoundary();
    const body = encodeBoundaryBody(metadata, data, boundary);
    const base = existing
      ? `${this.uploadBase}/files/${encodeURIComponent(existing.id)}`
      : `${this.uploadBase}/files`;
    const res = await this.request(
      `${base}?uploadType=multipart&fields=${encodeURIComponent(FIELDS)}`,
      {
        method: existing ? "PATCH" : "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body: body as unknown as BodyInit,
      },
    );
    const json = (await res.json()) as DriveFile;
    return {
      path,
      hash: json.appProperties?.sha256 ?? hash,
      id: json.id,
      modifiedTime: json.modifiedTime ?? null,
    };
  }

  async remove(remote: RemoteFile): Promise<void> {
    try {
      await this.request(`${this.apiBase}/files/${encodeURIComponent(remote.id)}`, {
        method: "DELETE",
      });
    } catch (error) {
      if (error instanceof GoogleApiError && error.status === 404) return;
      throw error;
    }
  }
}
