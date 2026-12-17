/**
 * Google OAuth 2.0 helpers.
 *
 * Two flows, one scope (`drive.appdata`, the app's private Drive folder):
 *   - Web/PWA: Google Identity Services token client (implicit token flow).
 *   - Android (Capacitor): Authorization Code + PKCE through the system
 *     browser (Custom Tabs), returning via the project's hosted callback page
 *     and the `com.wzelek.secondbrain://` deep link. No client secret exists
 *     in the app.
 *
 * Tokens are kept in memory only (see GoogleTokenManager).
 */

import type { OAuthToken } from "./googleDrive.js";

export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
/** Hosted page (public/oauth-callback.html) that forwards to the app scheme. */
export const NATIVE_REDIRECT_URI = "https://wzelek.github.io/secondbrain/oauth-callback.html";
/** Deep link the Android app registers in its manifest. */
export const NATIVE_CALLBACK_URL = "com.wzelek.secondbrain://oauth2redirect";

const GIS_SCRIPT_URL = "https://accounts.google.com/gsi/client";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";

// ------------------------------------------------------------------- PKCE

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function randomUrlSafe(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/** RFC 7636 code verifier (43–128 unreserved characters). */
export function createCodeVerifier(): string {
  return randomUrlSafe(64); // 86 chars
}

/** S256 code challenge for a verifier. */
export async function createCodeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

// --------------------------------------------------------------- auth URL

export interface AuthUrlOptions {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scope?: string;
}

export function buildAuthUrl(options: AuthUrlOptions): string {
  const params = new URLSearchParams({
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    response_type: "code",
    scope: options.scope ?? GOOGLE_SCOPE,
    state: options.state,
    code_challenge: options.codeChallenge,
    code_challenge_method: "S256",
    prompt: "consent",
    include_granted_scopes: "true",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export interface CallbackParams {
  code: string | null;
  state: string | null;
  error: string | null;
}

export function parseCallbackUrl(url: string): CallbackParams {
  try {
    const parsed = new URL(url);
    return {
      code: parsed.searchParams.get("code"),
      state: parsed.searchParams.get("state"),
      error: parsed.searchParams.get("error"),
    };
  } catch {
    return { code: null, state: null, error: "invalid_callback_url" };
  }
}

// ---------------------------------------------------------- token exchange

export interface ExchangeOptions {
  clientId: string;
  code: string;
  verifier: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}

export async function exchangeCodeForToken(options: ExchangeOptions): Promise<OAuthToken> {
  const fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
  const body = new URLSearchParams({
    client_id: options.clientId,
    code: options.code,
    code_verifier: options.verifier,
    grant_type: "authorization_code",
    redirect_uri: options.redirectUri,
  });
  const res = await fetchImpl(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(
      `Google sign-in failed${json.error ? ` (${json.error})` : ""}` +
        `${json.error_description ? `: ${json.error_description}` : ""}`,
    );
  }
  return {
    accessToken: json.access_token,
    expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
  };
}

// ------------------------------------------------------------- GIS (web)

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken(overrideConfig?: { prompt?: string }): void;
}

interface GisOauth2 {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (response: TokenResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }): GisTokenClient;
  revoke(token: string, callback?: () => void): void;
}

interface GisGlobal {
  accounts?: { oauth2?: GisOauth2 };
}

let gisLoader: Promise<GisOauth2> | null = null;

function getGis(): GisOauth2 | null {
  if (typeof window === "undefined") return null;
  const google = (window as unknown as { google?: GisGlobal }).google;
  return google?.accounts?.oauth2 ?? null;
}

/** Loads Google Identity Services once; resolves with the oauth2 namespace. */
export function loadGis(): Promise<GisOauth2> {
  const existing = getGis();
  if (existing) return Promise.resolve(existing);
  if (gisLoader) return gisLoader;
  gisLoader = new Promise<GisOauth2>((resolve, reject) => {
    if (typeof document === "undefined") {
      reject(new Error("Google sign-in is only available in a browser."));
      return;
    }
    const script = document.createElement("script");
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.id = "sb-google-gis";
    script.onload = () => {
      const gis = getGis();
      if (gis) resolve(gis);
      else reject(new Error("Google sign-in script loaded but API is unavailable."));
    };
    script.onerror = () => reject(new Error("Could not load Google sign-in script (offline?)."));
    document.head.appendChild(script);
  }).catch((error) => {
    gisLoader = null;
    throw error;
  });
  return gisLoader;
}

export async function requestWebToken(
  clientId: string,
  prompt: "consent" | "select_account" | "" = "consent",
): Promise<OAuthToken> {
  const gis = await loadGis();
  return new Promise<OAuthToken>((resolve, reject) => {
    const client = gis.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          const detail = response.error_description ?? response.error ?? "unknown error";
          reject(new Error(`Google sign-in failed: ${detail}`));
          return;
        }
        resolve({
          accessToken: response.access_token,
          expiresAt: Date.now() + (Number(response.expires_in) || 3600) * 1000,
        });
      },
      error_callback: (error) => {
        reject(new Error(`Google sign-in failed: ${error.message ?? error.type ?? "error"}`));
      },
    });
    client.requestAccessToken({ prompt });
  });
}

// ------------------------------------------------------- native (Capacitor)

export function isNativePlatform(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
    }
  ).Capacitor;
  if (cap?.isNativePlatform) return cap.isNativePlatform();
  if (cap?.getPlatform) return cap.getPlatform() !== "web";
  return window.location.protocol === "capacitor:";
}

export interface NativeOAuthDependencies {
  /** Opens the system browser with the auth URL. */
  openBrowser: (url: string) => Promise<void>;
  closeBrowser: () => Promise<void>;
  /** Subscribes to app deep links; returns an unsubscribe function. */
  onAppUrl: (handler: (url: string) => void) => Promise<() => void>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Authorization Code + PKCE flow through the system browser. */
export async function requestNativeTokenWith(
  clientId: string,
  deps: NativeOAuthDependencies,
): Promise<OAuthToken> {
  const verifier = createCodeVerifier();
  const challenge = await createCodeChallenge(verifier);
  const state = randomUrlSafe(16);
  const url = buildAuthUrl({
    clientId,
    redirectUri: NATIVE_REDIRECT_URI,
    state,
    codeChallenge: challenge,
  });

  const control: { unsubscribe: (() => void) | null } = { unsubscribe: null };
  const callbackPromise = new Promise<string>((resolve, reject) => {
    const timeoutMs = deps.timeoutMs ?? 5 * 60 * 1000;
    const timer = setTimeout(() => {
      reject(new Error("Google sign-in timed out — try again."));
    }, timeoutMs);
    void deps
      .onAppUrl((incoming) => {
        if (!incoming.startsWith(NATIVE_CALLBACK_URL)) return;
        clearTimeout(timer);
        resolve(incoming);
      })
      .then((off) => {
        control.unsubscribe = off;
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
  });

  try {
    await deps.openBrowser(url);
    const callbackUrl = await callbackPromise;
    const parsed = parseCallbackUrl(callbackUrl);
    if (parsed.error) throw new Error(`Google sign-in was cancelled or denied (${parsed.error}).`);
    if (!parsed.code) throw new Error("Google sign-in returned no authorization code.");
    if (parsed.state !== state) throw new Error("Google sign-in state mismatch — try again.");
    return await exchangeCodeForToken({
      clientId,
      code: parsed.code,
      verifier,
      redirectUri: NATIVE_REDIRECT_URI,
      fetchImpl: deps.fetchImpl,
    });
  } finally {
    control.unsubscribe?.();
    await deps.closeBrowser().catch(() => undefined);
  }
}

/** Native token request using Capacitor Browser + App plugins (dynamic imports). */
export async function requestNativeToken(clientId: string): Promise<OAuthToken> {
  const [{ Browser }, { App }] = await Promise.all([
    import("@capacitor/browser"),
    import("@capacitor/app"),
  ]);
  return requestNativeTokenWith(clientId, {
    openBrowser: async (url) => {
      await Browser.open({ url, presentationStyle: "popover" });
    },
    closeBrowser: async () => {
      await Browser.close();
    },
    onAppUrl: async (handler) => {
      const handle = await App.addListener("appUrlOpen", (event) => handler(event.url));
      return () => {
        void handle.remove();
      };
    },
  });
}

// -------------------------------------------------------------- dispatch

export async function requestGoogleToken(clientId: string): Promise<OAuthToken> {
  const trimmed = clientId.trim();
  if (!trimmed) throw new Error("Enter a Google OAuth client ID first.");
  if (isNativePlatform()) return requestNativeToken(trimmed);
  return requestWebToken(trimmed, "consent");
}

/** Refresh an existing grant without a consent screen where possible. */
export async function refreshGoogleToken(clientId: string): Promise<OAuthToken> {
  const trimmed = clientId.trim();
  if (isNativePlatform()) return requestNativeToken(trimmed);
  return requestWebToken(trimmed, "");
}

/** Best-effort token revocation on disconnect. */
export async function revokeGoogleToken(accessToken: string): Promise<void> {
  const gis = getGis();
  if (gis) {
    try {
      gis.revoke(accessToken);
    } catch {
      // Fall through to the HTTP endpoint.
    }
  }
  try {
    await fetch(REVOKE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: accessToken }).toString(),
    });
  } catch {
    // Offline disconnect is still local; token expires on its own.
  }
}
