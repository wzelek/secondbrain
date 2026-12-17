/**
 * End-to-end smoke test for the production build.
 *
 * Serves dist/ over localhost, drives the real UI with headless Chrome and
 * verifies: app boot, note creation, editing + autosave, wikilinks,
 * backlinks panel, preview rendering, and persistence across reload.
 *
 * Usage: node scripts/smoke-test.mjs [--keep-open]
 * Requires: npm run build first; puppeteer-core; a Chrome binary
 * (PUPPETEER_CACHE_PATH or the default ~/.cache/puppeteer location).
 */

import { createServer } from "node:http";
import { readFile, writeFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, extname } from "node:path";
import { tmpdir } from "node:os";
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
const chromePath = findChrome() ?? "/usr/bin/google-chrome";

/**
 * Performs an HTML5 drag & drop between two file-explorer rows using CDP drag
 * interception. Resolves quickly (returns false) if the drag cannot start.
 */
async function cdpDragDrop(page, sourceText, targetText, timeoutMs = 5000) {
  const client = await page.createCDPSession();
  try {
    await client.send("Input.setInterceptDrags", { enabled: true });
    const boxOf = async (text) => {
      const h = await page.evaluateHandle((t) => {
        const tree = document.querySelector('[aria-label="File explorer"]');
        if (!tree) return null;
        for (const row of tree.querySelectorAll(".group")) {
          if ((row.textContent ?? "").includes(t)) return row;
        }
        return null;
      }, text);
      const el = h.asElement();
      return el ? el.boundingBox() : null;
    };
    const sb = await boxOf(sourceText);
    const tb = await boxOf(targetText);
    if (!sb || !tb) return false;
    const sx = sb.x + sb.width / 2;
    const sy = sb.y + sb.height / 2;
    const tx = tb.x + tb.width / 2;
    const ty = tb.y + tb.height / 2;

    const intercepted = new Promise((resolve) => client.once("Input.dragIntercepted", resolve));
    await client.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: sx,
      y: sy,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await client.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: sx + 5,
      y: sy + 5,
      button: "left",
      buttons: 1,
    });
    await client.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: tx,
      y: ty,
      button: "left",
      buttons: 1,
    });
    const ev = await Promise.race([
      intercepted,
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    if (!ev) return false;
    await client.send("Input.dispatchDragEvent", {
      type: "dragEnter",
      x: tx,
      y: ty,
      data: ev.data,
    });
    await client.send("Input.dispatchDragEvent", { type: "dragOver", x: tx, y: ty, data: ev.data });
    await client.send("Input.dispatchDragEvent", { type: "drop", x: tx, y: ty, data: ev.data });
    await client.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: tx,
      y: ty,
      button: "left",
    });
    return true;
  } finally {
    try {
      await client.send("Input.setInterceptDrags", { enabled: false });
    } catch {
      /* session may be gone */
    }
    await client.detach();
  }
}

/** True when the source row is nested inside the target folder row. */
async function isNestedIn(page, sourceText, targetText) {
  return page.evaluate(
    ([src, dst]) => {
      const tree = document.querySelector('[aria-label="File explorer"]');
      if (!tree) return false;
      const rows = Array.from(tree.querySelectorAll(".group"));
      const dstRow = rows.find((r) => (r.textContent ?? "").includes(dst));
      const srcRow = rows.find((r) => (r.textContent ?? "").includes(src));
      if (!dstRow || !srcRow) return false;
      const wrapper = dstRow.parentElement;
      return Boolean(wrapper && wrapper.contains(srcRow));
    },
    [sourceText, targetText],
  );
}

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

async function serve() {
  const server = createServer(async (req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0];
    let filePath = join(distDir, urlPath === "/" ? "index.html" : urlPath);
    if (!existsSync(filePath)) filePath = join(distDir, "index.html"); // SPA fallback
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
  if (typeof address === "object") {
    return { server, port: address.port };
  }
  throw new Error("failed to bind server");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Clicks the first button whose text includes `text`. */
async function clickButtonByText(page, text) {
  for (const b of await page.$$("button")) {
    const t = await b.evaluate((el) => el.textContent ?? "");
    if (t.includes(text)) {
      await b.click();
      return true;
    }
  }
  return false;
}

/** Fills the shared prompt dialog and submits it. */
async function createViaPrompt(page, name, submitText) {
  await page.waitForSelector("#sb-prompt-input");
  await page.evaluate(() => {
    const i = document.querySelector("#sb-prompt-input");
    i.value = "";
    i.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.type("#sb-prompt-input", name);
  for (const b of await page.$$("button")) {
    const t = await b.evaluate((el) => el.textContent ?? "");
    if (t.trim() === submitText) {
      await b.click();
      return;
    }
  }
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
      if (msg.type() === "error") {
        const loc = msg.location()?.url ?? "";
        errors.push(`${msg.text()}${loc ? ` @ ${loc}` : ""}`);
      }
    });

    // --- boot -------------------------------------------------------------
    await page.goto(url, { waitUntil: "networkidle0" });
    await page.waitForSelector("aside", { timeout: 10000 });
    check("app boots and renders sidebar", true);
    check("branding present", (await page.content()).includes("SecondBrain"));

    // --- create first note -------------------------------------------------
    const buttons = await page.$$("button");
    let newNoteBtn = null;
    for (const b of buttons) {
      const text = await b.evaluate((el) => el.textContent ?? "");
      if (text.includes("New note")) {
        newNoteBtn = b;
        break;
      }
    }
    check("New note button exists", newNoteBtn !== null);
    await newNoteBtn.click();
    await page.waitForSelector("#sb-prompt-input");
    await page.evaluate(() => {
      const input = document.querySelector("#sb-prompt-input");
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type("#sb-prompt-input", "Smoke Test Note");
    const createBtn = await page.$$("button");
    for (const b of createBtn) {
      const text = await b.evaluate((el) => el.textContent ?? "");
      if (text.trim() === "Create") {
        await b.click();
        break;
      }
    }
    await sleep(400);
    check("note appears in explorer", (await page.content()).includes("Smoke Test Note"));

    // --- type markdown into the editor ------------------------------------
    await page.waitForSelector(".cm-content", { timeout: 5000 });
    await page.click(".cm-content");
    await page.keyboard.type(
      "# Smoke Heading\n\nThis note links to [[Missing Note]] and has #smoketag.\n\n- [ ] a task",
    );
    // List continuation: Enter at the end of a checklist item creates a new
    // checklist item (handled by @codemirror/lang-markdown, marker preserved).
    await page.keyboard.press("Enter");
    await page.keyboard.type("more task");
    await sleep(1200); // autosave debounce + margin
    const bodyText = await page.content();
    check("status bar reports Saved after autosave", bodyText.includes("Saved"));
    const editorDoc = await page.evaluate(
      () => document.querySelector(".cm-content")?.textContent ?? "",
    );
    check("list continuation creates new checklist item", editorDoc.includes("- [ ] more task"));
    const livePreviewCount = await page.evaluate(
      () => document.querySelectorAll(".sb-live-wikilink").length,
    );
    check("live preview decorates wikilinks", livePreviewCount > 0);
    const liveHeadingCount = await page.evaluate(
      () => document.querySelectorAll(".sb-live-h1").length,
    );
    check("live preview styles headings", liveHeadingCount > 0);

    // Editor context menu (right-click inside the editor).
    const cmContent = await page.$(".cm-content");
    if (cmContent) {
      await cmContent.click({ button: "right" });
      await sleep(200);
      const editorMenu = await page.evaluate(
        () => document.querySelector('[role="menu"]')?.textContent ?? "",
      );
      check(
        "editor context menu opens",
        editorMenu.includes("Bold") && editorMenu.includes("Strikethrough"),
      );
      await page.keyboard.press("Escape");
      await sleep(150);
    }

    // --- backlinks panel ----------------------------------------------------
    // Create a second note linking to the first.
    const buttons2 = await page.$$("button");
    for (const b of buttons2) {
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
    await page.type("#sb-prompt-input", "Linking Note");
    const buttons3 = await page.$$("button");
    for (const b of buttons3) {
      const text = await b.evaluate((el) => el.textContent ?? "");
      if (text.trim() === "Create") {
        await b.click();
        break;
      }
    }
    await sleep(300);
    await page.waitForSelector(".cm-content", { timeout: 5000 });
    await page.click(".cm-content");
    await page.keyboard.type("Back to [[Smoke Test Note]] now.");
    await sleep(1200);

    // Open the first note again and check backlinks.
    const explorerRows = await page.$$(".group");
    let opened = false;
    for (const row of explorerRows) {
      const text = await row.evaluate((el) => el.textContent ?? "");
      if (text.includes("Smoke Test Note")) {
        await row.click();
        opened = true;
        break;
      }
    }
    check("reopened note from explorer", opened);
    await sleep(400);
    const afterOpen = await page.content();
    check(
      "backlinks panel lists Linking Note",
      afterOpen.includes("Linking Note") && afterOpen.includes("Backlinks"),
    );
    check("broken link listed for Missing Note", afterOpen.includes("Missing Note"));
    check("outline shows heading", afterOpen.includes("Smoke Heading"));

    // --- preview mode -------------------------------------------------------
    await page.keyboard.down("Control");
    await page.keyboard.press("e");
    await page.keyboard.up("Control");
    await sleep(300);
    const previewHtml = await page.evaluate(() => {
      const el = document.querySelector(".sb-preview");
      return el ? el.innerHTML : "";
    });
    check(
      "preview renders heading",
      previewHtml.includes("<h1") && previewHtml.includes("Smoke Heading"),
    );
    check("preview renders task list", previewHtml.includes('type="checkbox"'));
    check("preview marks broken wikilink", previewHtml.includes("#brokenlink:"));

    // Back to editor.
    await page.keyboard.down("Control");
    await page.keyboard.press("e");
    await page.keyboard.up("Control");
    await page.keyboard.down("Control");
    await page.keyboard.press("e");
    await page.keyboard.up("Control");
    await sleep(200);

    // --- command palette ----------------------------------------------------
    await page.keyboard.down("Control");
    await page.keyboard.press("k");
    await page.keyboard.up("Control");
    await sleep(200);
    const paletteVisible = await page.evaluate(() =>
      Boolean(document.querySelector('[aria-label="Command palette"]')),
    );
    check("Ctrl+K opens command palette", paletteVisible);
    await page.type('[aria-label="Command palette input"]', "Toggle theme");
    await sleep(150);
    await page.keyboard.press("Enter");
    await sleep(200);
    const isLight = await page.evaluate(() => !document.documentElement.classList.contains("dark"));
    check("theme toggled to light via palette", isLight);
    // Toggle back.
    await page.keyboard.down("Control");
    await page.keyboard.press("k");
    await page.keyboard.up("Control");
    await sleep(150);
    await page.type('[aria-label="Command palette input"]', "Toggle theme");
    await sleep(150);
    await page.keyboard.press("Enter");
    await sleep(200);

    // --- context menus -----------------------------------------------------
    // Right-click the "Smoke Test Note" row in the file explorer tree.
    const treeRow = await page.evaluateHandle(() => {
      const tree = document.querySelector('[aria-label="File explorer"]');
      if (!tree) return null;
      for (const row of tree.querySelectorAll(".group")) {
        if ((row.textContent ?? "").includes("Smoke Test Note")) return row;
      }
      return null;
    });
    const hasTreeRow = await page.evaluate((el) => el !== null, treeRow);
    check("explorer row located for context menu", hasTreeRow);
    if (hasTreeRow) {
      await treeRow.asElement().click({ button: "right" });
      await sleep(150);
      const menuText = await page.evaluate(
        () => document.querySelector('[role="menu"]')?.textContent ?? "",
      );
      check(
        "explorer context menu opens",
        menuText.includes("Rename") && menuText.includes("Delete note"),
      );
      await page.keyboard.press("Escape");
      await sleep(100);
      check(
        "context menu closes on Escape",
        await page.evaluate(() => !document.querySelector('[role="menu"]')),
      );
    }

    // Right-click a tab.
    const tab = await page.$('[role="tablist"] [role="tab"]');
    if (tab) {
      await tab.click({ button: "right" });
      await sleep(150);
      const tabMenu = await page.evaluate(
        () => document.querySelector('[role="menu"]')?.textContent ?? "",
      );
      check("tab context menu opens", tabMenu.includes("Close others"));
      await page.keyboard.press("Escape");
      await sleep(100);
    }

    // --- drag & drop -------------------------------------------------------
    // Create a note and a folder, then drag the note onto the folder.
    await clickButtonByText(page, "New note");
    await createViaPrompt(page, "DND Src", "Create");
    await sleep(300);
    await clickButtonByText(page, "New folder");
    await createViaPrompt(page, "DND Dst", "Create");
    await sleep(300);
    const dragged = await cdpDragDrop(page, "DND Src", "DND Dst");
    check("drag gesture completed", dragged);
    await sleep(500);
    check("dropped note moved into folder", await isNestedIn(page, "DND Src", "DND Dst"));

    // --- markdown import ---------------------------------------------------
    const importFile = join(tmpdir(), `sb-import-${Date.now()}.md`);
    await writeFile(importFile, "# Imported Note\n\nThis came from an import.\n");
    const fileInput = await page.$('[data-action="import-files"]');
    check("import file input exists", fileInput !== null);
    if (fileInput) {
      await fileInput.uploadFile(importFile);
      await sleep(600);
      check("imported note appears in explorer", (await page.content()).includes("sb-import-"));
    }
    await rm(importFile, { force: true });

    // --- version history ---------------------------------------------------
    // Open the history dialog for the active note via the command palette.
    await page.keyboard.down("Control");
    await page.keyboard.press("k");
    await page.keyboard.up("Control");
    await sleep(200);
    await page.type('[aria-label="Command palette input"]', "Version history");
    await sleep(150);
    await page.keyboard.press("Enter");
    await sleep(250);
    check(
      "version history dialog opens",
      await page.evaluate(() =>
        Boolean(document.querySelector('[role="dialog"][aria-label^="Version history"]')),
      ),
    );
    await page.keyboard.press("Escape");
    await sleep(150);

    // --- attachment --------------------------------------------------------
    // Attach a tiny PNG to the active note; verify the embed lands in the editor.
    const pngB64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const pngPath = join(tmpdir(), `sb-attach-${Date.now()}.png`);
    await writeFile(pngPath, Buffer.from(pngB64, "base64"));
    const noteRow = await page.evaluateHandle(() => {
      const tree = document.querySelector('[aria-label="File explorer"]');
      if (!tree) return null;
      for (const row of tree.querySelectorAll(".group")) {
        if ((row.textContent ?? "").includes("Smoke Test Note")) return row;
      }
      return null;
    });
    if (await page.evaluate((el) => el !== null, noteRow)) {
      await noteRow.asElement().click();
      await sleep(400);
    }
    const attachInput = await page.$('[data-action="attach-file"]');
    check("attachment input exists", attachInput !== null);
    if (attachInput) {
      await attachInput.uploadFile(pngPath);
      await sleep(700);
      const editorText = await page.evaluate(
        () => document.querySelector(".cm-content")?.textContent ?? "",
      );
      check("attachment embed inserted into editor", editorText.includes("attachments/"));
    }
    await rm(pngPath, { force: true });

    // --- knowledge graph ---------------------------------------------------
    const graphBtn = await page.$('[aria-label="Open knowledge graph"]');
    check("graph button exists", graphBtn !== null);
    if (graphBtn) {
      await graphBtn.click();
      await sleep(800); // lazy chunk + layout
      check(
        "graph modal opens",
        await page.evaluate(() =>
          Boolean(document.querySelector('[aria-label="Knowledge graph"]')),
        ),
      );
      check(
        "graph canvas renders",
        await page.evaluate(() => Boolean(document.querySelector("[data-graph-view] canvas"))),
      );
      const graphText = await page.evaluate(
        () => document.querySelector('[aria-label="Knowledge graph"]')?.textContent ?? "",
      );
      check("graph shows note/link counts", /\d+ notes · \d+ links/.test(graphText));
      const initialCount = /(\d+) notes/.exec(graphText)?.[1] ?? null;

      // --- tag filter: only the tagged note should remain ────────────────
      const tagButton = await page.$('[aria-label="Filter graph by tag"]');
      check("graph tag filter button exists", tagButton !== null);
      if (tagButton) {
        await tagButton.click();
        await sleep(200);
        const tagCheckbox = await page.$('[data-tag-filter="smoketag"]');
        check("graph lists the #smoketag tag", tagCheckbox !== null);
        if (tagCheckbox) {
          await tagCheckbox.click();
          await sleep(300);
          const filteredText = await page.evaluate(
            () => document.querySelector('[aria-label="Knowledge graph"]')?.textContent ?? "",
          );
          check("graph filters by tag (1 note)", /1 notes/.test(filteredText));
          const clearBtn = await page.$('button[title="Clear all filters"]');
          check("graph clear-filters button appears", clearBtn !== null);
          if (clearBtn) {
            await clearBtn.click();
            await sleep(300);
            const clearedText = await page.evaluate(
              () => document.querySelector('[aria-label="Knowledge graph"]')?.textContent ?? "",
            );
            check(
              "graph clears filters",
              initialCount === null || new RegExp(`${initialCount} notes`).test(clearedText),
            );
          }
        }
      }
      // Escape closes the tag panel if it is still open; the second closes the modal.
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await sleep(250);
      check(
        "graph modal closes on Escape",
        await page.evaluate(() => !document.querySelector('[aria-label="Knowledge graph"]')),
      );
    }

    // --- persistence across reload ------------------------------------------
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector("aside", { timeout: 10000 });
    await sleep(300);
    const afterReload = await page.content();
    check(
      "notes persisted across reload",
      afterReload.includes("Smoke Test Note") && afterReload.includes("Linking Note"),
    );

    // Open the note and verify content survived.
    const rows2 = await page.$$(".group");
    for (const row of rows2) {
      const text = await row.evaluate((el) => el.textContent ?? "");
      if (text.includes("Smoke Test Note")) {
        await row.click();
        break;
      }
    }
    await sleep(400);
    const docText = await page.evaluate(() => {
      const el = document.querySelector(".cm-content");
      return el ? (el.textContent ?? "") : "";
    });
    check(
      "edited content persisted",
      docText.includes("Smoke Heading") && docText.includes("[[Missing Note]]"),
    );

    // --- runtime errors ------------------------------------------------------
    const realErrors = errors.filter((e) => {
      if (e.includes("favicon") || e.includes("DevTools")) return false;
      // A bare "Failed to load resource … 404" is only a real problem when it
      // concerns an asset we actually ship (js/css/map/fonts/images).
      if (/Failed to load resource.*404/.test(e)) {
        return /\.(js|css|mjs|map|png|svg|woff2?)(\s|@|$)/i.test(e);
      }
      return true;
    });
    check("no page/runtime errors", realErrors.length === 0, realErrors.slice(0, 3).join(" | "));
  } finally {
    await browser.close();
    server?.server.close();
  }

  console.log(failures === 0 ? "\nSMOKE TEST PASSED" : `\nSMOKE TEST FAILED (${failures} checks)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Smoke test crashed:", err);
  process.exit(1);
});
