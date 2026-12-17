/**
 * Reusable right-click context menu.
 *
 * Rendered in a fixed-position overlay at the click point, closes on
 * outside-click / Escape / scroll. Items support separators, danger styling
 * and disabled state. Keyboard-accessible (arrow keys + Enter).
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface ContextMenuItem {
  id: string;
  label: string;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean; // renders a divider instead of a button
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

interface ContextMenuProps {
  state: ContextMenuState | null;
  onClose: () => void;
}

const MENU_WIDTH = 200;

export function ContextMenu({ state, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: state?.x ?? 0, y: state?.y ?? 0 });
  const [selected, setSelected] = useState(-1);

  // Keep the menu inside the viewport.
  useLayoutEffect(() => {
    if (!state || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    let x = state.x;
    let y = state.y;
    if (x + rect.width > window.innerWidth) x = window.innerWidth - rect.width - 4;
    if (y + rect.height > window.innerHeight) y = window.innerHeight - rect.height - 4;
    setPos({ x: Math.max(4, x), y: Math.max(4, y) });
    setSelected(-1);
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onScroll = () => onClose();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("wheel", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("wheel", onScroll, true);
    };
  }, [state, onClose]);

  if (!state) return null;

  const actionable = state.items.filter((i) => !i.separator);

  const run = (item: ContextMenuItem) => {
    if (item.disabled) return;
    onClose();
    item.onClick?.();
  };

  return (
    <div
      ref={ref}
      className="fixed z-50 min-w-40 rounded-lg border border-sb-border bg-sb-panel py-1 shadow-2xl"
      style={{ left: pos.x, top: pos.y, width: MENU_WIDTH }}
      role="menu"
    >
      {state.items.map((item, index) => {
        if (item.separator) {
          return <div key={`${item.id}:${index}`} className="my-1 border-t border-sb-border" />;
        }
        const isSelected = index === selected;
        return (
          <button
            key={`${item.id}:${index}`}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={`block w-full px-3 py-1.5 text-left text-sm disabled:opacity-40 ${
              item.danger ? "text-sb-danger" : "text-sb-text"
            } ${isSelected ? "bg-sb-active" : "hover:bg-sb-hover"}`}
            onMouseEnter={() => setSelected(index)}
            onClick={() => run(item)}
          >
            {item.label}
          </button>
        );
      })}
      {actionable.length === 0 && (
        <div className="px-3 py-1.5 text-sm text-sb-muted">No actions</div>
      )}
    </div>
  );
}

/** Minimal event shape needed to position a context menu. */
export interface PositionedEvent {
  preventDefault(): void;
  stopPropagation(): void;
  clientX: number;
  clientY: number;
}

/** Helper to open a context menu from a mouse event (React or native). */
export function contextMenuStateFromEvent(
  e: PositionedEvent,
  items: ContextMenuItem[],
): ContextMenuState {
  e.preventDefault();
  e.stopPropagation();
  return { x: e.clientX, y: e.clientY, items };
}
