/** Tab bar for open notes: click to activate, middle-click or X to close,
 *  right-click for a context menu (close / close others / close to the right). */

import { useState } from "react";
import { useAppStore } from "../state/store.js";
import { baseName, stripMdExtension } from "../core/filetree.js";
import { ContextMenu, contextMenuStateFromEvent, type ContextMenuItem } from "./ContextMenu.js";
import { XIcon } from "./icons.js";

export function TabBar() {
  const openTabs = useAppStore((s) => s.openTabs);
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const [menu, setMenu] = useState<ReturnType<typeof contextMenuStateFromEvent> | null>(null);

  if (openTabs.length === 0) return null;

  const closeOthers = (keep: string) => {
    setActiveTab(keep);
    for (const path of openTabs) {
      if (path !== keep) closeTab(path);
    }
  };

  const closeToRight = (path: string) => {
    const index = openTabs.indexOf(path);
    for (const other of openTabs.slice(index + 1)) {
      closeTab(other);
    }
  };

  const menuFor = (path: string): ContextMenuItem[] => [
    { id: "close", label: "Close", onClick: () => closeTab(path) },
    {
      id: "close-others",
      label: "Close others",
      disabled: openTabs.length <= 1,
      onClick: () => closeOthers(path),
    },
    {
      id: "close-right",
      label: "Close to the right",
      disabled: openTabs.indexOf(path) === openTabs.length - 1,
      onClick: () => closeToRight(path),
    },
  ];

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
            onContextMenu={(e) => setMenu(contextMenuStateFromEvent(e, menuFor(path)))}
            className={`group flex max-w-52 shrink-0 cursor-pointer items-center gap-1.5 rounded-t-md border-t border-x px-3 py-1.5 text-xs ${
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
                isActive
                  ? "visible"
                  : "invisible group-hover:visible [@media(hover:none)]:visible"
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
      <ContextMenu state={menu} onClose={() => setMenu(null)} />
    </div>
  );
}
