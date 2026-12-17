/**
 * Application shell: resizable sidebars (desktop) / slide-in drawers (mobile),
 * tabbed workspace, status bar, command palette and global shortcuts.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAppStore } from "./state/store.js";
import { baseName, stripMdExtension } from "./core/filetree.js";
import { CommandPalette } from "./ui/CommandPalette.js";
import { EditorArea } from "./ui/EditorArea.js";
import { flushEditor, getEditorView } from "./ui/EditorPane.js";
import { GraphModal } from "./ui/GraphModal.js";
import { LeftSidebar } from "./ui/LeftSidebar.js";
import { RightSidebar } from "./ui/RightSidebar.js";
import { SettingsModal } from "./ui/SettingsModal.js";
import { StatusBar } from "./ui/StatusBar.js";
import { TabBar } from "./ui/TabBar.js";
import { PanelLeftIcon, PanelRightIcon, PlusIcon, SearchIcon } from "./ui/icons.js";
import { useMediaQuery } from "./ui/useMediaQuery.js";

/** Below this width the sidebars become overlay drawers. */
const MOBILE_QUERY = "(max-width: 1023px)";

export default function App() {
  const ready = useAppStore((s) => s.ready);
  const loadError = useAppStore((s) => s.loadError);
  const theme = useAppStore((s) => s.theme);
  const leftSidebar = useAppStore((s) => s.leftSidebar);
  const rightSidebar = useAppStore((s) => s.rightSidebar);
  const leftWidth = useAppStore((s) => s.leftWidth);
  const rightWidth = useAppStore((s) => s.rightWidth);
  const activeTab = useAppStore((s) => s.activeTab);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const isMobile = useMediaQuery(MOBILE_QUERY);
  const [drawer, setDrawer] = useState<"left" | "right" | null>(null);

  // Theme class on <html> (Tailwind dark variant hooks into it).
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  // On mobile, navigating to a note closes an open drawer.
  useEffect(() => {
    setDrawer(null);
  }, [activeTab, isMobile]);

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

  const title = activeTab ? baseName(stripMdExtension(activeTab)) : "SecondBrain";

  const quickNewNote = async () => {
    const vault = useAppStore.getState().vault;
    if (!vault) return;
    try {
      const path = await vault.createNote("Untitled note");
      useAppStore.getState().openNote(path);
    } catch {
      // creation failures surface via the vault UI; ignore here
    }
  };

  if (isMobile) {
    return (
      <div className="flex h-full flex-col">
        <header className="sb-safe-top flex items-center gap-1 border-b border-sb-border bg-sb-panel px-2 py-1.5">
          <TopBarButton
            label="Open file explorer"
            onClick={() => setDrawer((d) => (d === "left" ? null : "left"))}
          >
            <PanelLeftIcon size={18} />
          </TopBarButton>
          <TopBarButton label="New note" onClick={() => void quickNewNote()}>
            <PlusIcon size={18} />
          </TopBarButton>
          <div
            className="min-w-0 flex-1 truncate px-2 text-center text-sm font-medium"
            title={title}
          >
            {title}
          </div>
          <TopBarButton label="Search and commands" onClick={() => setPaletteOpen(true)}>
            <SearchIcon size={18} />
          </TopBarButton>
          <TopBarButton
            label="Open details panel"
            onClick={() => setDrawer((d) => (d === "right" ? null : "right"))}
          >
            <PanelRightIcon size={18} />
          </TopBarButton>
        </header>

        <div className="relative flex min-h-0 flex-1">
          <main className="flex min-w-0 flex-1 flex-col bg-sb-bg">
            <TabBar />
            <EditorArea />
          </main>

          {drawer !== null && (
            <>
              <div
                className="absolute inset-0 z-30 bg-black/40"
                onClick={() => setDrawer(null)}
                aria-hidden="true"
              />
              <div
                className={`absolute inset-y-0 z-40 w-[85%] max-w-80 bg-sb-panel shadow-2xl ${
                  drawer === "left" ? "sb-drawer-left left-0" : "sb-drawer-right right-0"
                }`}
                role="dialog"
                aria-modal="true"
                aria-label={drawer === "left" ? "File explorer drawer" : "Details drawer"}
              >
                {drawer === "left" ? <LeftSidebar /> : <RightSidebar />}
              </div>
            </>
          )}
        </div>

        <StatusBar />
        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
        <GraphModal />
        <SettingsModal />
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
      <SettingsModal />
    </div>
  );
}

function TopBarButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="rounded-md p-2 text-sb-muted hover:bg-sb-hover hover:text-sb-text"
    >
      {children}
    </button>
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
