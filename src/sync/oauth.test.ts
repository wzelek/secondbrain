import { describe, expect, it } from "vitest";
import {
  GOOGLE_SCOPE,
  NATIVE_CALLBACK_URL,
  NATIVE_REDIRECT_URI,
  base64UrlEncode,
  buildAuthUrl,
  createCodeChallenge,
  createCodeVerifier,
  exchangeCodeForToken,
  loadGis,
  parseCallbackUrl,
  requestNativeTokenWith,
  type NativeOAuthDependencies,
} from "./oauth.js";

describe("PKCE helpers", () => {
  it("matches the RFC 7636 S256 test vector", async () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(await createCodeChallenge(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("creates url-safe verifiers with sufficient entropy", () => {
    const a = createCodeVerifier();
    const b = createCodeVerifier();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(a.length).toBe(86);
    expect(a).not.toBe(b);
  });

  it("base64url encodes without padding or unsafe characters", () => {
    expect(base64UrlEncode(new Uint8Array([251, 255, 254]))).toBe("-__-");
    expect(base64UrlEncode(new Uint8Array([0, 0]))).toBe("AAA");
  });
});

describe("authorization URL and callback parsing", () => {
  it("builds a code+PKCE authorization URL", () => {
    const url = new URL(
      buildAuthUrl({
        clientId: "client-1",
        redirectUri: NATIVE_REDIRECT_URI,
        state: "state-1",
        codeChallenge: "challenge-1",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(url.searchParams.get("redirect_uri")).toBe(NATIVE_REDIRECT_URI);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe(GOOGLE_SCOPE);
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.searchParams.get("code_challenge")).toBe("challenge-1");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("parses success and error callbacks (custom scheme and https)", () => {
    expect(parseCallbackUrl(`${NATIVE_CALLBACK_URL}?code=abc&state=xyz`)).toEqual({
      code: "abc",
      state: "xyz",
      error: null,
    });
    expect(
      parseCallbackUrl(
        "https://wzelek.github.io/secondbrain/oauth-callback.html?error=access_denied",
      ),
    ).toEqual({ code: null, state: null, error: "access_denied" });
    expect(parseCallbackUrl("::::not a url")).toEqual({
      code: null,
      state: null,
      error: "invalid_callback_url",
    });
  });
});

describe("exchangeCodeForToken", () => {
  it("posts the code + verifier and returns an access token with expiry", async () => {
    let captured: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      captured = { url: String(input), init: init ?? {} };
      return new Response(
        JSON.stringify({ access_token: "at-1", expires_in: 3600, token_type: "Bearer" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;
    const before = Date.now();
    const token = await exchangeCodeForToken({
      clientId: "cid",
      code: "code-1",
      verifier: "verifier-1",
      redirectUri: NATIVE_REDIRECT_URI,
      fetchImpl,
    });
    expect(token.accessToken).toBe("at-1");
    expect(token.expiresAt).toBeGreaterThanOrEqual(before + 3600_000 - 5);
    expect(captured!.url).toBe("https://oauth2.googleapis.com/token");
    expect(captured!.init.method).toBe("POST");
    const body = new URLSearchParams(captured!.init.body as string);
    expect(body.get("client_id")).toBe("cid");
    expect(body.get("code")).toBe("code-1");
    expect(body.get("code_verifier")).toBe("verifier-1");
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("redirect_uri")).toBe(NATIVE_REDIRECT_URI);
  });

  it("throws a descriptive error when Google rejects the exchange", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: "invalid_grant", error_description: "Bad code" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    await expect(
      exchangeCodeForToken({
        clientId: "cid",
        code: "bad",
        verifier: "v",
        redirectUri: "r",
        fetchImpl,
      }),
    ).rejects.toThrow("Google sign-in failed (invalid_grant): Bad code");
  });

  it("handles non-JSON error responses", async () => {
    const fetchImpl = (async () => new Response("oops", { status: 500 })) as typeof fetch;
    await expect(
      exchangeCodeForToken({
        clientId: "cid",
        code: "c",
        verifier: "v",
        redirectUri: "r",
        fetchImpl,
      }),
    ).rejects.toThrow("Google sign-in failed");
  });
});

function nativeDeps(overrides: Partial<NativeOAuthDependencies> = {}) {
  let openedUrl = "";
  let closed = false;
  let unsubscribed = false;
  let urlHandler: ((url: string) => void) | null = null;
  const deps: NativeOAuthDependencies = {
    openBrowser: async (url) => {
      openedUrl = url;
    },
    closeBrowser: async () => {
      closed = true;
    },
    onAppUrl: async (handler) => {
      urlHandler = handler;
      return () => {
        unsubscribed = true;
      };
    },
    fetchImpl: (async () =>
      new Response(JSON.stringify({ access_token: "native-token", expires_in: 1800 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch,
    timeoutMs: 2000,
    ...overrides,
  };
  return {
    deps,
    getOpenedUrl: () => openedUrl,
    isClosed: () => closed,
    isUnsubscribed: () => unsubscribed,
    fireUrl: (url: string) => urlHandler?.(url),
    hasHandler: () => urlHandler !== null,
  };
}

async function waitFor(condition: () => boolean, timeoutMs = 1000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

describe("requestNativeTokenWith (Android PKCE flow)", () => {
  it("opens the auth URL, validates state and exchanges the callback code", async () => {
    const h = nativeDeps();
    const promise = requestNativeTokenWith("client-1", h.deps);
    await waitFor(() => h.hasHandler() && h.getOpenedUrl() !== "");
    const authUrl = new URL(h.getOpenedUrl());
    const state = authUrl.searchParams.get("state")!;
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("client_id")).toBe("client-1");

    h.fireUrl(`${NATIVE_CALLBACK_URL}?code=the-code&state=${state}`);
    const token = await promise;
    expect(token.accessToken).toBe("native-token");
    expect(h.isClosed()).toBe(true);
    expect(h.isUnsubscribed()).toBe(true);
  });

  it("rejects state mismatches and closes the browser", async () => {
    const h = nativeDeps();
    const promise = requestNativeTokenWith("client-1", h.deps);
    await waitFor(() => h.hasHandler() && h.getOpenedUrl() !== "");
    h.fireUrl(`${NATIVE_CALLBACK_URL}?code=the-code&state=wrong-state`);
    await expect(promise).rejects.toThrow("state mismatch");
    expect(h.isClosed()).toBe(true);
    expect(h.isUnsubscribed()).toBe(true);
  });

  it("rejects denied callbacks", async () => {
    const h = nativeDeps();
    const promise = requestNativeTokenWith("client-1", h.deps);
    await waitFor(() => h.hasHandler() && h.getOpenedUrl() !== "");
    h.fireUrl(`${NATIVE_CALLBACK_URL}?error=access_denied`);
    await expect(promise).rejects.toThrow("access_denied");
    expect(h.isClosed()).toBe(true);
  });

  it("times out when no callback arrives", async () => {
    const h = nativeDeps({ timeoutMs: 10 });
    const promise = requestNativeTokenWith("client-1", h.deps);
    await expect(promise).rejects.toThrow("timed out");
    expect(h.isClosed()).toBe(true);
  });

  it("ignores unrelated deep links", async () => {
    const h = nativeDeps();
    const promise = requestNativeTokenWith("client-1", h.deps);
    await waitFor(() => h.hasHandler() && h.getOpenedUrl() !== "");
    const authUrl = new URL(h.getOpenedUrl());
    const state = authUrl.searchParams.get("state")!;
    h.fireUrl("com.wzelek.secondbrain://other?code=ignored");
    h.fireUrl(`${NATIVE_CALLBACK_URL}?code=ok&state=${state}`);
    await expect(promise).resolves.toMatchObject({ accessToken: "native-token" });
  });
});

describe("web GIS loader", () => {
  it("rejects outside a browser environment", async () => {
    await expect(loadGis()).rejects.toThrow("only available in a browser");
  });
});
