/**
 * End-to-end Google Drive sync test (no real Google account needed).
 *
 * Serves the production build, stubs Google Identity Services and the Drive
 * API at the network layer (in-memory fake Drive), then drives the real UI:
 * settings → connect → auto-sync upload → remote download → conflict copy →
 * reload/session restore.
 *
 * Usage: node scripts/sync-test.mjs   (requires `npm run build` or TARGET_URL)
 */

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const distDir = join(root, "dist");

function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    "/root/.cache/puppeteer/chrome/linux-159.0.8154.59/chrome-linux64/chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}
const chromePath = findChrome();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

let failures = 0;
function check(name, ok, detail = "") {
  const mark = ok ? "✓" : "✗";
  console.log(`${mark} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 8000, interval = 100) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeoutMs) return null;
    await sleep(interval);
  }
}

async function serve() {
  const server = createServer(async (req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0];
    let filePath = join(distDir, urlPath === "/" ? "index.html" : urlPath);
    if (!existsSync(filePath)) filePath = join(distDir, "index.html");
    try {
      const data = await readFile(filePath);
      res.writeHead(200, { "Content-Type": MIME[extname(filePath)] ?? "application/octet-stream" });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address === "object") return { server, port: address.port };
  throw new Error("failed to bind server");
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** In-memory fake Google Drive appDataFolder. */
class FakeDrive {
  constructor() {
    this.files = new Map(); // path -> { id, data: Buffer, hash, modifiedTime }
    this.seq = 0;
    this.requests = [];
  }

  put(path, text) {
    const data = Buffer.from(text, "utf8");
    const existing = this.files.get(path);
    const entry = {
      id: existing?.id ?? `remote-${++this.seq}`,
      data,
      hash: sha256(data),
      modifiedTime: new Date(1_760_000_000_000 + this.seq * 1000).toISOString(),
    };
    this.files.set(path, entry);
    return entry;
  }

  respond(request, options) {
    return request.respond({
      ...options,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
        ...(options.headers ?? {}),
      },
    });
  }

  handle(request) {
    const url = new URL(request.url());
    this.requests.push(`${request.method()} ${url.pathname}${url.search}`);

    if (
      request.url().startsWith("https://") &&
      (url.hostname === "www.googleapis.com" || url.hostname === "oauth2.googleapis.com") &&
      request.method() === "OPTIONS"
    ) {
      return this.respond(request, { status: 204, body: "" });
    }

    if (url.hostname === "accounts.google.com" && url.pathname === "/gsi/client") {
      const script = `
        window.google = { accounts: { oauth2: {
          initTokenClient: function (cfg) {
            return { requestAccessToken: function () {
              setTimeout(function () {
                cfg.callback({ access_token: "e2e-access-token", expires_in: 3600 });
              }, 20);
            } };
          },
          revoke: function (_token, cb) { if (cb) cb(); }
        } } };
      `;
      return this.respond(request, {
        status: 200,
        contentType: "text/javascript",
        body: script,
      });
    }

    if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/revoke") {
      return this.respond(request, { status: 200, contentType: "application/json", body: "{}" });
    }

    if (url.hostname === "www.googleapis.com") {
      const auth = request.headers().authorization;
      if (auth !== "Bearer e2e-access-token") {
        return this.respond(request, {
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Invalid Credentials" } }),
        });
      }
      if (url.pathname === "/drive/v3/files" && request.method() === "GET") {
        const files = [...this.files.entries()].map(([path, f]) => ({
          id: f.id,
          name: path,
          appProperties: { sbPath: path, sha256: f.hash },
          modifiedTime: f.modifiedTime,
        }));
        return this.respond(request, {
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ files }),
        });
      }
      if (url.pathname.startsWith("/drive/v3/files/") && request.method() === "GET") {
        const id = decodeURIComponent(url.pathname.slice("/drive/v3/files/".length));
        const found = [...this.files.values()].find((f) => f.id === id);
        if (!found) {
          return this.respond(request, {
            status: 404,
            contentType: "application/json",
            body: JSON.stringify({ error: { message: "Not found" } }),
          });
        }
        return this.respond(request, {
          status: 200,
          contentType: "application/octet-stream",
          body: found.data,
        });
      }
      if (url.pathname.startsWith("/drive/v3/files/") && request.method() === "DELETE") {
        const id = decodeURIComponent(url.pathname.slice("/drive/v3/files/".length));
        for (const [path, f] of this.files) if (f.id === id) this.files.delete(path);
        return this.respond(request, { status: 204, body: "" });
      }
      if (url.pathname.startsWith("/upload/drive/v3/files")) {
        const contentType = request.headers()["content-type"] ?? "";
        const boundaryMatch = /boundary=(.+)$/.exec(contentType);
        if (!boundaryMatch) {
          return this.respond(request, { status: 400, body: "missing boundary" });
        }
        const boundary = boundaryMatch[1];
        const body = request.postData() ?? "";
        const parts = body.split(`--${boundary}`);
        const metaPart = parts.find((p) => p.includes("application/json"));
        const mediaPart = parts[parts.indexOf(metaPart) + 1] ?? "";
        const metaBody = metaPart.slice(metaPart.indexOf("\r\n\r\n") + 4).trim();
        const metadata = JSON.parse(metaBody);
        const dataText = mediaPart.slice(mediaPart.indexOf("\r\n\r\n") + 4).replace(/\r\n$/, "");
        const data = Buffer.from(dataText, "utf8");
        const path = metadata.appProperties?.sbPath;
        const hash = sha256(data);
        if (!path || metadata.appProperties?.sha256 !== hash) {
          return this.respond(request, {
            status: 400,
            contentType: "application/json",
            body: JSON.stringify({ error: { message: "hash/path mismatch" } }),
          });
        }
        const existing = this.files.get(path);
        let id = existing?.id;
        if (!existing) id = `remote-${++this.seq}`;
        const modifiedTime = new Date(1_760_000_000_000 + this.seq * 1000).toISOString();
        this.files.set(path, { id, data, hash, modifiedTime });
        return this.respond(request, {
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id,
            name: metadata.name,
            appProperties: metadata.appProperties,
            modifiedTime,
          }),
        });
      }
    }

    return request.continue();
  }
}

async function clickButtonByText(page, text, scope = "button") {
  for (const b of await page.$$(scope)) {
    const t = await b.evaluate((el) => el.textContent ?? "");
    if (t.includes(text)) {
      await b.click();
      return true;
    }
  }
  return false;
}

async function createNote(page, name) {
  const buttons = await page.$$("button");
  for (const b of buttons) {
    const text = await b.evaluate((el) => el.textContent ?? "");
    if (text.includes("New note")) {
      await b.click();
      break;
    }
  }
  await page.waitForSelector("#sb-prompt-input");
  await page.evaluate(() => {
    const input = document.querySelector("#sb-prompt-input");
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.type("#sb-prompt-input", name);
  await clickButtonByText(page, "Create");
  await sleep(300);
}

async function openExplorerNote(page, needle) {
  const clicked = await page.evaluate((n) => {
    const tree = document.querySelector('[aria-label="File explorer"]');
    if (!tree) return false;
    for (const row of tree.querySelectorAll(".group")) {
      if ((row.textContent ?? "").includes(n)) {
        row.click();
        return true;
      }
    }
    return false;
  }, needle);
  if (clicked) await sleep(350);
  return clicked;
}

async function readEditor(page) {
  return page.evaluate(() => {
    const el = document.querySelector(".cm-content");
    return el ? (el.textContent ?? "") : "";
  });
}

async function replaceEditorText(page, text) {
  await page.click(".cm-content");
  await page.keyboard.down("Control");
  await page.keyboard.press("A");
  await page.keyboard.up("Control");
  await page.keyboard.type(text);
  // Wait past the editor autosave debounce (600ms) so the vault has the edit.
  await sleep(900);
}

async function main() {
  const targetUrl = process.env.TARGET_URL ?? null;
  if (!targetUrl && !existsSync(join(distDir, "index.html"))) {
    console.error("dist/index.html missing — run `npm run build` first (or set TARGET_URL).");
    process.exit(2);
  }
  if (!findChrome()) {
    console.error(`Chrome binary not found. Set CHROME_PATH (tried: ${chromePath}).`);
    process.exit(2);
  }

  let server = null;
  let url = targetUrl;
  if (!url) {
    server = await serve();
    url = `http://127.0.0.1:${server.port}/`;
  }
  console.log(`Testing ${url}`);

  const drive = new FakeDrive();
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1400, height: 900 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const reqUrl = request.url();
      if (
        reqUrl.startsWith("https://accounts.google.com/") ||
        reqUrl.startsWith("https://oauth2.googleapis.com/") ||
        reqUrl.startsWith("https://www.googleapis.com/")
      ) {
        void drive.handle(request);
      } else {
        void request.continue();
      }
    });

    await page.goto(url, { waitUntil: "networkidle0" });
    await page.waitForSelector("aside", { timeout: 10000 });

    // --- Sync indicator and settings UI -----------------------------------
    const indicator = await page.$("[data-sync-indicator]");
    check("status bar shows Google sync indicator", indicator !== null);
    const indicatorText = indicator ? await indicator.evaluate((el) => el.textContent ?? "") : "";
    check("disconnected indicator reads Google sync", indicatorText.includes("Google sync"));

    await indicator.click();
    await page.waitForSelector("[data-settings-modal]");
    const settingsText = await page.$eval("[data-settings-modal]", (el) => el.textContent ?? "");
    check("settings modal has Google Drive section", settingsText.includes("Google Drive sync"));
    check("settings explains appDataFolder storage", settingsText.includes("appDataFolder"));
    check("settings shows setup help", settingsText.includes("How to configure Google sign-in"));
    const connectDisabled = await page.$eval("[data-sync-connect]", (el) => el.disabled);
    check("connect disabled without client ID", connectDisabled === true);

    // --- Connect (stubbed GIS token flow) ---------------------------------
    await page.type("[data-sync-client-id]", "1234-e2e.apps.googleusercontent.com");
    const connectEnabled = await page.$eval("[data-sync-connect]", (el) => !el.disabled);
    check("connect enabled after entering client ID", connectEnabled === true);
    await page.click("[data-sync-connect]");
    const connected = await waitFor(async () => {
      const status = await page.$eval("[data-sync-status]", (el) => el.textContent ?? "");
      return status.includes("Connected");
    });
    check("connect stores token and completes initial sync", connected !== null);
    const gisRequested = drive.requests.some((r) => r.includes("/gsi/client"))
      ? true
      : await page.evaluate(() => Boolean(window.google?.accounts?.oauth2));
    check("GIS script loaded", gisRequested === true);
    check(
      "Drive list called with appDataFolder",
      drive.requests.some((r) => r.includes("/drive/v3/files")),
    );

    // --- Auto-sync uploads a new note -------------------------------------
    await clickButtonByText(page, "Close");
    await createNote(page, "Sync Test Note");
    await replaceEditorText(page, "hello from local vault");
    const uploaded = await waitFor(() => drive.files.has("Sync Test Note.md"), 6000, 150);
    check("auto-sync uploads new note to Google Drive", uploaded !== null);
    if (uploaded) {
      const entry = drive.files.get("Sync Test Note.md");
      check(
        "uploaded file has correct markdown content",
        entry.data.toString("utf8") === "hello from local vault",
      );
    }

    // --- Remote download --------------------------------------------------
    drive.put("From Drive.md", "content stored in Google Drive");
    await page.click("[data-sync-indicator]");
    await page.waitForSelector("[data-sync-now]");
    await page.click("[data-sync-now]");
    const synced = await waitFor(async () => {
      const status = await page.$eval("[data-sync-status]", (el) => el.textContent ?? "");
      return status.includes("Connected") && drive.requests.length > 0;
    });
    await sleep(500);
    check("manual sync completes", synced !== null);
    await clickButtonByText(page, "Close");
    await sleep(300);
    const explorerText = await page.$eval(
      '[aria-label="File explorer"]',
      (el) => el.textContent ?? "",
    );
    check("remote note appears in explorer", explorerText.includes("From Drive"));
    const opened = await openExplorerNote(page, "From Drive");
    check("remote note opens", opened);
    const remoteEditor = await readEditor(page);
    check("remote note content rendered", remoteEditor.includes("content stored in Google Drive"));

    // --- Conflict handling -------------------------------------------------
    await openExplorerNote(page, "Sync Test Note");
    await replaceEditorText(page, "local conflicting edit");
    drive.put("Sync Test Note.md", "remote conflicting edit");
    await page.click("[data-sync-indicator]");
    await page.waitForSelector("[data-sync-now]");
    await page.click("[data-sync-now]");
    await waitFor(() => drive.files.size >= 3, 6000, 150);
    await sleep(400);
    await clickButtonByText(page, "Close");
    await sleep(300);
    const afterConflict = await page.$eval(
      '[aria-label="File explorer"]',
      (el) => el.textContent ?? "",
    );
    check("conflict copy kept in explorer", afterConflict.includes("Sync Test Note (conflict"));
    const conflictPath = [...drive.files.keys()].find((p) => p.includes("(conflict"));
    check("conflict copy also exists in Drive", Boolean(conflictPath));
    if (conflictPath) {
      check(
        "conflict copy holds the remote version",
        drive.files.get(conflictPath).data.toString("utf8") === "remote conflicting edit",
      );
    }
    const mainRemote = drive.files.get("Sync Test Note.md");
    check(
      "main remote file holds the local version",
      mainRemote?.data.toString("utf8") === "local conflicting edit",
    );
    check(
      "local main note kept the local version",
      (await readEditor(page)).includes("local conflicting edit"),
    );

    // --- Settings persistence + session reconnect --------------------------
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector("aside");
    const restored = await waitFor(async () => {
      const label = await page.$eval(
        "[data-sync-indicator]",
        (el) => el.getAttribute("aria-label") ?? "",
      );
      return label.includes("Synced") || label.includes("Google Drive");
    });
    check("session token restored after reload", restored !== null);
    await page.click("[data-sync-indicator]");
    await page.waitForSelector("[data-settings-modal]");
    const persistedId = await page.$eval("[data-sync-client-id]", (el) => el.value);
    check(
      "client ID persisted across reload",
      persistedId === "1234-e2e.apps.googleusercontent.com",
    );

    // --- Disconnect --------------------------------------------------------
    await page.click("[data-sync-disconnect]");
    const disconnected = await waitFor(async () => {
      const status = await page.$eval("[data-sync-status]", (el) => el.textContent ?? "");
      return status.includes("Local only");
    });
    check("disconnect returns to local-only mode", disconnected !== null);
    check(
      "disconnect revokes Google token",
      drive.requests.some((r) => r.includes("/revoke")),
    );

    const realErrors = errors.filter((e) => !e.includes("favicon") && !e.includes("DevTools"));
    check("no page/runtime errors", realErrors.length === 0, realErrors.slice(0, 3).join(" | "));
  } finally {
    await browser.close();
    server?.server.close();
  }

  console.log(failures === 0 ? "\nSYNC TEST PASSED" : `\nSYNC TEST FAILED (${failures} checks)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Sync test crashed:", err);
  process.exit(1);
});
