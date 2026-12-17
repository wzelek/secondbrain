/**
 * Global application state (Zustand).
 *
 * Holds vault instance, open tabs, view modes and UI layout. Layout and
 * theme preferences persist to localStorage; note content never does —
 * the vault (IndexedDB) is the source of truth.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { VaultService } from "../core/vault.js";

export type ViewMode = "edit" | "preview" | "split";
export type SaveState = "saved" | "dirty" | "saving";
export type Theme = "dark" | "light";

export interface CursorInfo {
  line: number;
  col: number;
  selections: number;
}

export interface EditorStatus {
  words: number;
  characters: number;
  cursor: CursorInfo;
  saveState: SaveState;
}

interface PersistedSlice {
  theme: Theme;
  leftSidebar: boolean;
  rightSidebar: boolean;
  leftWidth: number;
  rightWidth: number;
  viewMode: ViewMode;
}

interface AppState extends PersistedSlice {
  vault: VaultService | null;
  ready: boolean;
  loadError: string | null;

  openTabs: string[];
  activeTab: string | null;
  /** Incremented whenever the vault emits note-changed, so editors can react. */
  vaultVersion: number;

  /** Whether the full-screen knowledge graph is open. */
  graphOpen: boolean;
  /** Whether the settings modal (including Google Drive sync) is open. */
  settingsOpen: boolean;

  editorStatus: EditorStatus;

  // actions
  initVault(vault: VaultService): Promise<void>;
  openNote(path: string): void;
  closeTab(path: string): void;
  setActiveTab(path: string): void;
  reorderTabs(from: number, to: number): void;

  openGraph(): void;
  closeGraph(): void;
  openSettings(): void;
  closeSettings(): void;

  setTheme(theme: Theme): void;
  toggleTheme(): void;
  toggleLeftSidebar(): void;
  toggleRightSidebar(): void;
  setLeftWidth(width: number): void;
  setRightWidth(width: number): void;
  setViewMode(mode: ViewMode): void;
  cycleViewMode(): void;

  setEditorStatus(patch: Partial<EditorStatus>): void;
  setLoadError(message: string | null): void;
}

const initialStatus: EditorStatus = {
  words: 0,
  characters: 0,
  cursor: { line: 1, col: 1, selections: 1 },
  saveState: "saved",
};

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      theme: "dark",
      leftSidebar: true,
      rightSidebar: true,
      leftWidth: 260,
      rightWidth: 300,
      viewMode: "edit",

      vault: null,
      ready: false,
      loadError: null,
      openTabs: [],
      activeTab: null,
      vaultVersion: 0,
      graphOpen: false,
      settingsOpen: false,
      editorStatus: initialStatus,

      initVault: async (vault) => {
        set({ vault });
        try {
          await vault.load();
        } catch (error) {
          set({ loadError: error instanceof Error ? error.message : String(error) });
          return;
        }
        // Re-render on vault changes (including reloads after remote sync).
        vault.subscribe((event) => {
          if (
            event.type === "note-changed" ||
            event.type === "notes-changed" ||
            event.type === "loaded"
          ) {
            set((state) => ({ vaultVersion: state.vaultVersion + 1 }));
          }
        });
        set({ ready: true });
      },

      openNote: (path) => {
        const { vault, openTabs } = get();
        if (!vault || !vault.hasNote(path)) return;
        const tabs = openTabs.includes(path) ? openTabs : [...openTabs, path];
        set({ openTabs: tabs, activeTab: path });
      },

      closeTab: (path) => {
        const { openTabs, activeTab } = get();
        const index = openTabs.indexOf(path);
        if (index === -1) return;
        const tabs = openTabs.filter((p) => p !== path);
        let nextActive = activeTab;
        if (activeTab === path) {
          nextActive = tabs[Math.min(index, tabs.length - 1)] ?? null;
        }
        set({ openTabs: tabs, activeTab: nextActive });
      },

      setActiveTab: (path) => set({ activeTab: path }),

      reorderTabs: (from, to) => {
        const tabs = [...get().openTabs];
        if (from === to || from < 0 || from >= tabs.length) return;
        const [moved] = tabs.splice(from, 1);
        tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, moved);
        set({ openTabs: tabs });
      },

      openGraph: () => set({ graphOpen: true }),
      closeGraph: () => set({ graphOpen: false }),
      openSettings: () => set({ settingsOpen: true }),
      closeSettings: () => set({ settingsOpen: false }),

      setTheme: (theme) => set({ theme }),
      toggleTheme: () => set((s) => ({ theme: s.theme === "dark" ? "light" : "dark" })),
      toggleLeftSidebar: () => set((s) => ({ leftSidebar: !s.leftSidebar })),
      toggleRightSidebar: () => set((s) => ({ rightSidebar: !s.rightSidebar })),
      setLeftWidth: (width) => set({ leftWidth: Math.max(180, Math.min(480, width)) }),
      setRightWidth: (width) => set({ rightWidth: Math.max(200, Math.min(520, width)) }),

      setViewMode: (mode) => set({ viewMode: mode }),
      cycleViewMode: () =>
        set((s) => ({
          viewMode: s.viewMode === "edit" ? "preview" : s.viewMode === "preview" ? "split" : "edit",
        })),

      setEditorStatus: (patch) => set((s) => ({ editorStatus: { ...s.editorStatus, ...patch } })),
      setLoadError: (message) => set({ loadError: message }),
    }),
    {
      name: "secondbrain-ui",
      partialize: (state) => ({
        theme: state.theme,
        leftSidebar: state.leftSidebar,
        rightSidebar: state.rightSidebar,
        leftWidth: state.leftWidth,
        rightWidth: state.rightWidth,
        viewMode: state.viewMode,
      }),
    },
  ),
);

/** Selectors that keep components re-rendering narrowly. */
export const selectActiveNote = (s: AppState): string | null => s.activeTab;
export const selectVault = (s: AppState): VaultService | null => s.vault;
