/**
 * Full-screen knowledge-graph overlay. Lazy-loads the cytoscape-backed
 * GraphView so its bundle is only fetched on first open. Provides search,
 * tag (multi-select) and folder (single-select) filters, a hide-orphans
 * toggle and a clear-filters action; clicking a node opens that note.
 */

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useAppStore } from "../state/store.js";
import { filterGraphData, type GraphData } from "../core/graph.js";
import { ChevronDown, FolderIcon, SearchIcon, TagIcon, XIcon } from "./icons.js";

const GraphView = lazy(() => import("./GraphView.js"));

const EMPTY: GraphData = { nodes: [], edges: [] };

export function GraphModal() {
  const vault = useAppStore((s) => s.vault);
  const vaultVersion = useAppStore((s) => s.vaultVersion);
  const activeTab = useAppStore((s) => s.activeTab);
  const theme = useAppStore((s) => s.theme);
  const openNote = useAppStore((s) => s.openNote);
  const open = useAppStore((s) => s.graphOpen);
  const onClose = useAppStore((s) => s.closeGraph);

  const [search, setSearch] = useState("");
  const [hideOrphans, setHideOrphans] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [folder, setFolder] = useState<string>("");
  const [tagPanelOpen, setTagPanelOpen] = useState(false);
  const tagPanelRef = useRef<HTMLDivElement>(null);

  const allTags = useMemo(() => {
    void vaultVersion;
    if (!vault) return [] as { tag: string; count: number }[];
    return [...vault.linkIndexData.tags.entries()]
      .map(([tag, paths]) => ({ tag, count: paths.length }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }, [vault, vaultVersion]);

  const allFolders = useMemo(() => {
    void vaultVersion;
    if (!vault) return [] as string[];
    return vault.folders();
  }, [vault, vaultVersion]);

  const activeFilterCount =
    (search.trim().length > 0 ? 1 : 0) +
    (selectedTags.length > 0 ? 1 : 0) +
    (folder ? 1 : 0) +
    (hideOrphans ? 1 : 0);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (tagPanelOpen) {
        setTagPanelOpen(false);
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose, tagPanelOpen]);

  useEffect(() => {
    if (!tagPanelOpen) return;
    const onDown = (e: MouseEvent) => {
      if (tagPanelRef.current && !tagPanelRef.current.contains(e.target as Node)) {
        setTagPanelOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [tagPanelOpen]);

  const data = useMemo(() => {
    void vaultVersion;
    if (!vault) return EMPTY;
    return filterGraphData(vault.getGraphData(), {
      search,
      hideOrphans,
      tags: selectedTags,
      folders: folder ? [folder] : undefined,
    });
  }, [vault, vaultVersion, search, hideOrphans, selectedTags, folder]);

  if (!open || !vault) return null;

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const clearFilters = () => {
    setSearch("");
    setHideOrphans(false);
    setSelectedTags([]);
    setFolder("");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-sb-bg"
      role="dialog"
      aria-modal="true"
      aria-label="Knowledge graph"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-sb-border bg-sb-panel px-3 py-2 sm:px-4 sm:gap-3">
        <h2 className="text-sm font-semibold">Knowledge graph</h2>
        <span className="text-xs text-sb-muted">
          {data.nodes.length} notes · {data.edges.length} links
        </span>
        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-sb-border bg-sb-bg px-2 sm:flex-none">
            <SearchIcon size={13} className="shrink-0 text-sb-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter notes…"
              aria-label="Filter graph notes"
              className="w-full min-w-0 bg-transparent py-1 text-xs outline-none placeholder:text-sb-muted sm:w-36"
            />
          </div>
          <label className="flex min-w-0 items-center gap-1 rounded-md border border-sb-border bg-sb-bg px-2 py-1 text-xs text-sb-muted">
            <FolderIcon size={13} className="shrink-0" />
            <select
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              aria-label="Filter graph by folder"
              className="max-w-28 min-w-0 bg-transparent py-0.5 text-xs text-sb-text outline-none sm:max-w-36"
            >
              <option value="">All folders</option>
              {allFolders.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <div className="relative" ref={tagPanelRef}>
            <button
              type="button"
              aria-expanded={tagPanelOpen}
              aria-label="Filter graph by tag"
              onClick={() => setTagPanelOpen((v) => !v)}
              className={`flex items-center gap-1 rounded-md border px-2 py-1 text-xs ${
                selectedTags.length > 0
                  ? "border-sb-accent text-sb-accent"
                  : "border-sb-border text-sb-muted hover:bg-sb-hover"
              }`}
            >
              <TagIcon size={13} />
              <span>Tags{selectedTags.length > 0 ? ` (${selectedTags.length})` : ""}</span>
              <ChevronDown size={12} />
            </button>
            {tagPanelOpen && (
              <div
                className="absolute right-0 top-full z-10 mt-1 max-h-64 w-56 overflow-y-auto rounded-md border border-sb-border bg-sb-panel py-1 shadow-xl"
                aria-label="Filter by tag"
              >
                {allTags.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-sb-muted">No tags in this vault</div>
                ) : (
                  allTags.map(({ tag, count }) => {
                    const checked = selectedTags.includes(tag);
                    return (
                      <label
                        key={tag}
                        className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs hover:bg-sb-hover"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTag(tag)}
                          className="accent-sb-accent"
                          data-tag-filter={tag}
                        />
                        <span className="min-w-0 flex-1 truncate">#{tag}</span>
                        <span className="text-sb-muted">{count}</span>
                      </label>
                    );
                  })
                )}
                {selectedTags.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedTags([])}
                    className="block w-full border-t border-sb-border px-3 py-1.5 text-left text-xs text-sb-muted hover:bg-sb-hover hover:text-sb-text"
                  >
                    Clear tags
                  </button>
                )}
              </div>
            )}
          </div>
          <label className="flex items-center gap-1.5 text-xs text-sb-muted">
            <input
              type="checkbox"
              checked={hideOrphans}
              onChange={(e) => setHideOrphans(e.target.checked)}
              className="accent-sb-accent"
            />
            Hide orphans
          </label>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={clearFilters}
              title="Clear all filters"
              className="rounded-md border border-sb-border px-2 py-1 text-xs text-sb-muted hover:bg-sb-hover hover:text-sb-text"
            >
              Clear ({activeFilterCount})
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close graph"
            title="Close (Esc)"
            className="rounded-md border border-sb-border p-1.5 text-sb-muted hover:bg-sb-hover hover:text-sb-text"
          >
            <XIcon size={14} />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center text-sm text-sb-muted">
              Loading graph…
            </div>
          }
        >
          <GraphView
            data={data}
            theme={theme}
            highlightId={activeTab}
            onOpenNode={(id) => {
              openNote(id);
              onClose();
            }}
          />
        </Suspense>
      </div>
    </div>
  );
}
