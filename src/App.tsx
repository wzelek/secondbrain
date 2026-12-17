/**
 * Application shell: resizable sidebars, tabbed workspace, status bar,
 * command palette and global keyboard shortcuts.
 */

import { useEffect, useRef, useState } from "react";
import { useAppStore } from "./state/store.js";
import { CommandPalette } from "./ui/CommandPalette.js";
import { EditorArea } from "./ui/EditorArea.js";
import { flushEditor, getEditorView } from "./ui/EditorPane.js";
import { GraphModal } from "./ui/GraphModal.js";
import { LeftSidebar } from "./ui/LeftSidebar.js";
import { RightSidebar } from "./ui/RightSidebar.js";
import { StatusBar } from "./ui/StatusBar.js";
import { TabBar } from "./ui/TabBar.js";

export default function App() {
  const ready = useAppStore((s) => s.ready);
  const loadError = useAppStore((s) => s.loadError);
  const theme = useAppStore((s) => s.theme);
  const leftSidebar = useAppStore((s) => s.leftSidebar);
  const rightSidebar = useAppStore((s) => s.rightSidebar);
  const leftWidth = useAppStore((s) => s.leftWidth);
  const rightWidth = useAppStore((s) => s.rightWidth);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Theme class on <html> (Tailwind dark variant hooks into it).
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  // Global keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const key = e.key.toLowerCase();
      const state = useAppStore.getState();

      if (key === "k" || key === "p") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (key === "e" && !e.shiftKey) {
        e.preventDefault();
        state.cycleViewMode();
        return;
      }
      if (key === "b") {
        e.preventDefault();
        if (e.shiftKey) state.toggleRightSidebar();
        else state.toggleLeftSidebar();
        return;
      }
      if (key === "s") {
        // Let CodeMirror handle it when the editor is focused; otherwise
        // flush the active editor explicitly (prevents print dialog).
        e.preventDefault();
        const active = state.activeTab;
        if (active) {
          flushEditor(active);
          getEditorView(active)?.focus();
        }
        return;
      }
      if (key === "f" && !e.shiftKey) {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
        e.preventDefault();
        if (!state.leftSidebar) state.toggleLeftSidebar();
        // Focus the vault search input (rendered by LeftSidebar).
        requestAnimationFrame(() => {
          const input = document.querySelector<HTMLInputElement>("[data-vault-search]");
          input?.focus();
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (loadError !== null) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md rounded-lg border border-sb-border bg-sb-panel p-6 text-center">
          <h1 className="text-base font-semibold text-sb-danger">Vault could not be loaded</h1>
          <p className="mt-2 text-sm text-sb-muted">{loadError}</p>
          <p className="mt-2 text-xs text-sb-muted">
            SecondBrain stores notes in this browser (IndexedDB). If storage is blocked (e.g.
            private browsing), enable site data and reload.
          </p>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-sm text-sb-muted">Loading vault…</div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        {leftSidebar && (
          <>
            <div style={{ width: leftWidth }} className="shrink-0">
              <LeftSidebar />
            </div>
            <ResizeHandle
              direction="left"
              onDrag={(dx) => useAppStore.getState().setLeftWidth(leftWidth + dx)}
            />
          </>
        )}

        <main className="flex min-w-0 flex-1 flex-col bg-sb-bg">
          <TabBar />
          <EditorArea />
        </main>

        {rightSidebar && (
          <>
            <ResizeHandle
              direction="right"
              onDrag={(dx) => useAppStore.getState().setRightWidth(rightWidth - dx)}
            />
            <div style={{ width: rightWidth }} className="shrink-0">
              <RightSidebar />
            </div>
          </>
        )}
      </div>
      <StatusBar />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <GraphModal />
    </div>
  );
}

function ResizeHandle({
  direction,
  onDrag,
}: {
  direction: "left" | "right";
  onDrag: (deltaX: number) => void;
}) {
  const dragRef = useRef<{ startX: number } | null>(null);

  return (
    <div
      className="w-1 shrink-0 cursor-col-resize hover:bg-sb-accent-soft"
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${direction} sidebar`}
      onPointerDown={(e) => {
        dragRef.current = { startX: e.clientX };
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragRef.current) return;
        const dx = e.clientX - dragRef.current.startX;
        dragRef.current.startX = e.clientX;
        onDrag(dx);
      }}
      onPointerUp={(e) => {
        dragRef.current = null;
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      }}
    />
  );
}
