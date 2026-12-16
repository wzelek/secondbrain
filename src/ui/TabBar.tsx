/** Tab bar for open notes: click to activate, middle-click or X to close. */

import { useAppStore } from "../state/store.js";
import { baseName, stripMdExtension } from "../core/filetree.js";
import { XIcon } from "./icons.js";

export function TabBar() {
  const openTabs = useAppStore((s) => s.openTabs);
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const closeTab = useAppStore((s) => s.closeTab);

  if (openTabs.length === 0) return null;

  return (
    <div
      className="flex shrink-0 items-stretch gap-0.5 overflow-x-auto border-b border-sb-border bg-sb-panel px-1 pt-1"
      role="tablist"
      aria-label="Open notes"
    >
      {openTabs.map((path) => {
        const isActive = path === activeTab;
        const title = baseName(stripMdExtension(path));
        return (
          <div
            key={path}
            role="tab"
            aria-selected={isActive}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") setActiveTab(path);
            }}
            onClick={() => setActiveTab(path)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                closeTab(path);
              }
            }}
            className={`group flex max-w-52 cursor-pointer items-center gap-1.5 rounded-t-md border-t border-x px-3 py-1.5 text-xs ${
              isActive
                ? "border-sb-border bg-sb-bg text-sb-text"
                : "border-transparent bg-transparent text-sb-muted hover:bg-sb-hover"
            }`}
            title={path}
          >
            <span className="truncate">{title}</span>
            <button
              type="button"
              aria-label={`Close ${title}`}
              className={`rounded p-0.5 hover:bg-sb-active ${
                isActive ? "visible" : "invisible group-hover:visible"
              }`}
              onClick={(e) => {
                e.stopPropagation();
                closeTab(path);
              }}
            >
              <XIcon size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
