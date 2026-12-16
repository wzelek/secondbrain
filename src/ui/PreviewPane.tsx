/**
 * Reading/preview pane: renders the note through the shared markdown
 * pipeline and handles wikilink clicks (open, or create when broken).
 */

import { useEffect, useRef } from "react";
import { useAppStore } from "../state/store.js";
import { renderMarkdown, type RenderContext } from "./markdown.js";

interface PreviewPaneProps {
  path: string;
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

    const render = () => {
      const content = service.readNote(path) ?? "";
      const ctx: RenderContext = {
        resolve: (target) => service.resolveTarget(target, path),
        getNote: (p) => service.readNote(p),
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

    render();

    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest?.("a") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      const match = /^#(?:wikilink|brokenlink|embedlink):(.+)$/.exec(href);
      if (!match) return; // normal in-page anchor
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
    return () => container.removeEventListener("click", onClick);
  }, [path, vault, vaultVersion, openNote]);

  return (
    <div
      ref={containerRef}
      className="sb-preview h-full overflow-y-auto px-6 py-4"
      data-preview-path={path}
    />
  );
}
