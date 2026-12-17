/**
 * Full-screen knowledge-graph overlay. Lazy-loads the cytoscape-backed
 * GraphView so its bundle is only fetched on first open. Provides search and
 * orphan-filter controls; clicking a node opens that note.
 */

import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useAppStore } from "../state/store.js";
import { filterGraphData, type GraphData } from "../core/graph.js";
import { SearchIcon, XIcon } from "./icons.js";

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

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  const data = useMemo(() => {
    void vaultVersion;
    if (!vault) return EMPTY;
    return filterGraphData(vault.getGraphData(), { search, hideOrphans });
  }, [vault, vaultVersion, search, hideOrphans]);

  if (!open || !vault) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-sb-bg"
      role="dialog"
      aria-modal="true"
      aria-label="Knowledge graph"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-sb-border bg-sb-panel px-4 py-2">
        <h2 className="text-sm font-semibold">Knowledge graph</h2>
        <span className="text-xs text-sb-muted">
          {data.nodes.length} notes · {data.edges.length} links
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 rounded-md border border-sb-border bg-sb-bg px-2">
            <SearchIcon size={13} className="shrink-0 text-sb-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter notes…"
              aria-label="Filter graph notes"
              className="w-40 bg-transparent py-1 text-xs outline-none placeholder:text-sb-muted"
            />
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
