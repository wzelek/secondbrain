/**
 * Mobile E2E smoke test: emulates a phone (390x844, touch) against the
 * production build and verifies the mobile layout — top bar, drawer
 * sidebars, note creation/switching, autosave, palette fit, and the
 * absence of horizontal overflow / runtime errors.
 *
 * Usage: node scripts/mobile-test.mjs   (run `npm run build` first,
 * or set TARGET_URL to test a deployed build)
 */

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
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

const PHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

let failures = 0;
function check(name, ok, detail = "") {
  const mark = ok ? "✓" : "✗";
  console.log(`${mark} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

/** Tap the first element whose textContent includes `text` within `scopeSel` (or page). */
async function tapByText(page, text, scopeSel = null) {
  const handle = await page.evaluateHandle(
    ([t, scope]) => {
      const rootEl = scope ? document.querySelector(scope) : document;
      if (!rootEl) return null;
      for (const el of rootEl.querySelectorAll("button, [role='tab'], .group")) {
        if ((el.textContent ?? "").includes(t)) return el;
      }
      return null;
    },
    [text, scopeSel],
  );
  const el = handle.asElement();
  if (!el) return false;
  await el.tap();
  return true;
}

async function tapByLabel(page, label) {
  const el = await page.$(`[aria-label="${label}"]`);
  if (!el) return false;
  await el.tap();
  return true;
}

async function main() {
  const targetUrl = process.env.TARGET_URL ?? null;
  if (!targetUrl && !existsSync(join(distDir, "index.html"))) {
    console.error("dist/index.html missing — run `npm run build` first (or set TARGET_URL).");
    process.exit(2);
  }
  if (!chromePath) {
    console.error("Chrome binary not found. Set CHROME_PATH.");
    process.exit(2);
  }

  let server = null;
  let url = targetUrl;
  if (!url) {
    server = await serve();
    url = `http://127.0.0.1:${server.port}/`;
  }
  console.log(`Mobile-testing ${url}`);

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  try {
    const page = await browser.newPage();
    await page.setUserAgent(PHONE_UA);
    await page.setViewport({
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    // --- boot with mobile layout -------------------------------------------
    await page.goto(url, { waitUntil: "networkidle0" });
    await page.waitForSelector('[aria-label="Open file explorer"]', { timeout: 10000 });
    check("mobile top bar renders", true);

    const asideCount = await page.evaluate(() => document.querySelectorAll("aside").length);
    check(
      "sidebars are drawers (not columns) on mobile",
      asideCount === 0,
      `aside count: ${asideCount}`,
    );

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    check("no horizontal overflow", overflow <= 1, `overflow: ${overflow}px`);

    // --- create a note via the top bar (+) -----------------------------------
    check("top bar + button tapped", await tapByLabel(page, "New note"));
    await sleep(400);
    check(
      "editor opens for the new note",
      await page.evaluate(() => Boolean(document.querySelector(".cm-content"))),
    );

    // --- type + autosave ------------------------------------------------------
    const cm = await page.$(".cm-content");
    await cm.tap();
    await page.keyboard.type("# Mobile Note\n\nTyped on a phone.");
    await sleep(1200);
    check(
      "autosave reports Saved",
      (await page.evaluate(() => document.querySelector("footer")?.textContent ?? "")).includes(
        "Saved",
      ),
    );

    // --- left drawer: create another note, drawer auto-closes -----------------
    check("explorer drawer opens", await tapByLabel(page, "Open file explorer"));
    await sleep(300);
    check(
      "drawer sidebar visible",
      await page.evaluate(() => Boolean(document.querySelector("aside"))),
    );
    check("drawer 'New note' tapped", await tapByText(page, "New note", "aside"));
    await page.waitForSelector("#sb-prompt-input", { timeout: 5000 });
    await page.evaluate(() => {
      const i = document.querySelector("#sb-prompt-input");
      i.value = "";
      i.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type("#sb-prompt-input", "Mobile Second");
    check("prompt Create tapped", await tapByText(page, "Create"));
    await sleep(500);
    check(
      "drawer closed after opening a note",
      await page.evaluate(() => !document.querySelector("aside")),
    );
    check(
      "top bar shows the new note title",
      (await page.evaluate(() => document.querySelector("header")?.textContent ?? "")).includes(
        "Mobile Second",
      ),
    );

    // --- switch back via the drawer (tap a different note) --------------------
    check("explorer drawer reopens", await tapByLabel(page, "Open file explorer"));
    await sleep(300);
    check(
      "drawer sidebar visible again",
      await page.evaluate(() => Boolean(document.querySelector("aside"))),
    );
    check("tapped the first note's row", await tapByText(page, "Untitled note", "aside"));
    await sleep(400);
    check(
      "tapping a note closes the drawer",
      await page.evaluate(() => !document.querySelector("aside")),
    );

    // --- right drawer ----------------------------------------------------------
    check("details drawer opens", await tapByLabel(page, "Open details panel"));
    await sleep(300);
    check(
      "right drawer shows backlinks section",
      (await page.evaluate(() => document.querySelector("aside")?.textContent ?? "")).includes(
        "Backlinks",
      ),
    );
    await tapByLabel(page, "Open details panel"); // toggle closed
    await sleep(250);

    // --- palette fits the viewport ---------------------------------------------
    check("palette button tapped", await tapByLabel(page, "Search and commands"));
    await sleep(250);
    const paletteFits = await page.evaluate(() => {
      const el = document.querySelector('[aria-label="Command palette"]');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.left >= -1 && r.right <= window.innerWidth + 1;
    });
    check("palette fits the viewport", paletteFits);
    await page.keyboard.press("Escape");
    await sleep(200);

    // --- graph modal fits the phone viewport ──────────────────────────────────
    check("explorer drawer reopens for graph", await tapByLabel(page, "Open file explorer"));
    await sleep(300);
    check("graph button tapped", await tapByLabel(page, "Open knowledge graph"));
    await sleep(1000); // lazy chunk + layout
    const graphFits = await page.evaluate(() => {
      const el = document.querySelector('[aria-label="Knowledge graph"]');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.left >= -1 && r.right <= window.innerWidth + 1;
    });
    check("graph modal fits the viewport", graphFits);
    const headerFits = await page.evaluate(() => {
      const el = document.querySelector('[aria-label="Knowledge graph"]');
      if (!el) return false;
      const header = el.firstElementChild;
      return Boolean(header) && header.scrollWidth <= window.innerWidth + 1;
    });
    check("graph modal header does not overflow", headerFits);
    await page.keyboard.press("Escape");
    await sleep(300);
    check("explorer drawer closes after graph", await tapByLabel(page, "Open file explorer"));
    await sleep(300);

    // --- overflow re-check after interactions ----------------------------------
    const overflow2 = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    check("still no horizontal overflow", overflow2 <= 1, `overflow: ${overflow2}px`);

    // --- safe-area regression ---------------------------------------------------
    // Simulate a home-indicator inset (~34px on modern iPhones). The status bar
    // must GROW to fit content + inset; a fixed height would clip the text.
    const safeAreaOk = await page.evaluate(() => {
      const footer = document.querySelector("footer");
      if (!footer) return false;
      footer.style.paddingBottom = "34px";
      const height = footer.getBoundingClientRect().height;
      footer.style.paddingBottom = "";
      return height >= 40;
    });
    check("status bar survives safe-area inset (no clipping)", safeAreaOk);

    const realErrors = errors.filter((e) => !e.includes("favicon") && !e.includes("DevTools"));
    check("no page/runtime errors", realErrors.length === 0, realErrors.slice(0, 3).join(" | "));
  } finally {
    await browser.close();
    server?.server.close();
  }

  console.log(
    failures === 0 ? "\nMOBILE TEST PASSED" : `\nMOBILE TEST FAILED (${failures} checks)`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Mobile test crashed:", err);
  process.exit(1);
});
