/**
 * Reading/preview pane: renders the note through the shared markdown
 * pipeline, handles wikilink clicks (open, or create when broken), shows a
 * right-click context menu for links, and resolves attachment embeds
 * ("![[image.png]]") to object URLs.
 */

import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../state/store.js";
import { extractWikiLinks, stripFrontmatter } from "../core/wikilinks.js";
import { renderMarkdown, type RenderContext } from "./markdown.js";
import {
  ContextMenu,
  contextMenuStateFromEvent,
  type ContextMenuState,
  type ContextMenuItem,
} from "./ContextMenu.js";

interface PreviewPaneProps {
  path: string;
}

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  webp: "image/webp",
  bmp: "image/bmp",
  avif: "image/avif",
  ico: "image/x-icon",
  pdf: "application/pdf",
};

function mimeForPath(path: string): string {
  const ext = (path.split(".").pop() ?? "").toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

export function PreviewPane({ path }: PreviewPaneProps) {
  const vault = useAppStore((s) => s.vault);
  const vaultVersion = useAppStore((s) => s.vaultVersion);
  const openNote = useAppStore((s) => s.openNote);
  const containerRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const service = vault;
    if (!container || !service) return;
    let cancelled = false;
    const createdUrls: string[] = [];

    const render = async () => {
      const content = service.readNote(path) ?? "";

      // Pre-load attachment embeds as object URLs (renderMarkdown is sync).
      const assetUrls = new Map<string, string>();
      const { body } = stripFrontmatter(content);
      const embeds = extractWikiLinks(body).filter((l) => l.embed);
      const seenTargets = new Set<string>();
      for (const l of embeds) {
        const target = l.target.trim();
        if (target.length === 0 || seenTargets.has(target)) continue;
        seenTargets.add(target);
        const filePath = service.resolveAsset(target);
        if (filePath === null) continue;
        const data = await service.readFileBytes(filePath);
        if (cancelled) return;
        if (data !== null) {
          // Copy into a plain ArrayBuffer so it is a valid BlobPart
          // (TS models Uint8Array as Uint8Array<ArrayBufferLike>).
          const ab = new ArrayBuffer(data.byteLength);
          new Uint8Array(ab).set(data);
          const url = URL.createObjectURL(new Blob([ab], { type: mimeForPath(filePath) }));
          assetUrls.set(target, url);
          createdUrls.push(url);
        }
      }
      if (cancelled) return;

      const ctx: RenderContext = {
        resolve: (target) => service.resolveTarget(target, path),
        getNote: (p) => service.readNote(p),
        resolveAsset: (target) => assetUrls.get(target.trim()) ?? null,
      };
      container.innerHTML = renderMarkdown(content, ctx);
      // External links open in a new tab.
      for (const a of container.querySelectorAll<HTMLAnchorElement>(
        'a[href^="http://"], a[href^="https://"]',
      )) {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
    };

    void render();

    /** Resolve a wikilink raw target and open it (creating when broken). */
    const openTarget = (raw: string) => {
      const target = raw.split("|")[0].split("#")[0].trim();
      if (target.length === 0) return;
      const resolved = service.resolveTarget(target, path);
      if (resolved !== null) {
        openNote(resolved);
        return;
      }
      void (async () => {
        try {
          const created = await service.createNote(target);
          openNote(created);
        } catch (error) {
          console.error("Failed to create note from wikilink:", error);
        }
      })();
    };

    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest?.("a") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      const match = /^#(?:wikilink|brokenlink|embedlink):(.+)$/.exec(href);
      if (!match) return; // normal in-page anchor or attachment link
      event.preventDefault();
      openTarget(decodeURIComponent(match[1]));
    };

    const onContextMenu = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest?.("a") as HTMLAnchorElement | null;
      if (!anchor) return; // let the browser show its default menu
      const href = anchor.getAttribute("href") ?? "";
      const text = anchor.textContent ?? "";
      const items: ContextMenuItem[] = [];

      const wikilink = /^#(?:wikilink|brokenlink|embedlink):(.+)$/.exec(href);
      if (wikilink) {
        const broken = href.startsWith("#brokenlink:");
        items.push({
          id: "open",
          label: broken ? "Create note" : "Open note",
          onClick: () => openTarget(decodeURIComponent(wikilink[1])),
        });
      } else if (/^https?:\/\//.test(href)) {
        items.push({
          id: "open-ext",
          label: "Open in new tab",
          onClick: () => window.open(href, "_blank", "noopener,noreferrer"),
        });
      } else {
        return; // attachment / other links: native menu
      }
      items.push({
        id: "copy",
        label: "Copy link text",
        onClick: () => {
          void navigator.clipboard?.writeText(text).catch(() => undefined);
        },
      });
      setMenu(contextMenuStateFromEvent(event, items));
    };

    container.addEventListener("click", onClick);
    container.addEventListener("contextmenu", onContextMenu);
    return () => {
      cancelled = true;
      container.removeEventListener("click", onClick);
      container.removeEventListener("contextmenu", onContextMenu);
      for (const url of createdUrls) URL.revokeObjectURL(url);
    };
  }, [path, vault, vaultVersion, openNote]);

  return (
    <>
      <div
        ref={containerRef}
        className="sb-preview h-full overflow-y-auto px-6 py-4"
        data-preview-path={path}
      />
      <ContextMenu state={menu} onClose={() => setMenu(null)} />
    </>
  );
}
