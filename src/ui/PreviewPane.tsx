/**
 * Reading/preview pane: renders the note through the shared markdown
 * pipeline, handles wikilink clicks (open, or create when broken), and
 * resolves attachment embeds ("![[image.png]]") to object URLs.
 */

import { useEffect, useRef } from "react";
import { useAppStore } from "../state/store.js";
import { extractWikiLinks, stripFrontmatter } from "../core/wikilinks.js";
import { renderMarkdown, type RenderContext } from "./markdown.js";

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

    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest?.("a") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      const match = /^#(?:wikilink|brokenlink|embedlink):(.+)$/.exec(href);
      if (!match) return; // normal in-page anchor or attachment link
      event.preventDefault();
      const raw = decodeURIComponent(match[1]);
      const target = raw.split("|")[0].split("#")[0].trim();
      if (target.length === 0) return;
      const resolved = service.resolveTarget(target, path);
      if (resolved !== null) {
        openNote(resolved);
        return;
      }
      // Broken link: create the note (Obsidian behavior on click).
      void (async () => {
        try {
          const created = await service.createNote(target);
          openNote(created);
        } catch (error) {
          console.error("Failed to create note from wikilink:", error);
        }
      })();
    };

    container.addEventListener("click", onClick);
    return () => {
      cancelled = true;
      container.removeEventListener("click", onClick);
      for (const url of createdUrls) URL.revokeObjectURL(url);
    };
  }, [path, vault, vaultVersion, openNote]);

  return (
    <div
      ref={containerRef}
      className="sb-preview h-full overflow-y-auto px-6 py-4"
      data-preview-path={path}
    />
  );
}
