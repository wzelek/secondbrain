/** Modal dialogs: confirm + single-line prompt. Shared by explorer and palette. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { VersionSnapshot } from "../core/vault.js";

interface ModalProps {
  title: string;
  children: ReactNode;
  onClose: () => void;
}

export function Modal({ title, children, onClose }: ModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[15vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md rounded-lg border border-sb-border bg-sb-panel shadow-2xl">
        <div className="border-b border-sb-border px-4 py-3 text-sm font-semibold">{title}</div>
        <div className="px-4 py-3">{children}</div>
      </div>
    </div>
  );
}

interface ConfirmDialogProps {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = "Delete",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal title={title} onClose={onCancel}>
      <div className="text-sm text-sb-muted">{message}</div>
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          className="rounded-md border border-sb-border px-3 py-1.5 text-sm hover:bg-sb-hover"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="rounded-md bg-sb-danger px-3 py-1.5 text-sm text-white hover:opacity-90"
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

interface PromptDialogProps {
  title: string;
  label: string;
  initialValue?: string;
  submitLabel?: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

export function PromptDialog({
  title,
  label,
  initialValue = "",
  submitLabel = "OK",
  onSubmit,
  onCancel,
}: PromptDialogProps) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const submit = () => {
    const trimmed = value.trim();
    if (trimmed.length === 0) return;
    onSubmit(trimmed);
  };

  return (
    <Modal title={title} onClose={onCancel}>
      <label className="block text-sm text-sb-muted" htmlFor="sb-prompt-input">
        {label}
      </label>
      <input
        id="sb-prompt-input"
        ref={inputRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
        className="mt-2 w-full rounded-md border border-sb-border bg-sb-bg px-3 py-2 text-sm outline-none focus:border-sb-accent"
      />
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          className="rounded-md border border-sb-border px-3 py-1.5 text-sm hover:bg-sb-hover"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="rounded-md bg-sb-accent px-3 py-1.5 text-sm text-white hover:opacity-90 disabled:opacity-40"
          onClick={submit}
          disabled={value.trim().length === 0}
        >
          {submitLabel}
        </button>
      </div>
    </Modal>
  );
}

interface HistoryDialogProps {
  path: string;
  versions: VersionSnapshot[];
  onRestore: (ts: number) => void;
  onClose: () => void;
}

/** Lists previous versions of a note with restore actions (newest first). */
export function HistoryDialog({ path, versions, onRestore, onClose }: HistoryDialogProps) {
  const ordered = [...versions].sort((a, b) => b.ts - a.ts);
  return (
    <Modal title={`Version history — ${path}`} onClose={onClose}>
      {ordered.length === 0 ? (
        <div className="py-2 text-sm text-sb-muted">
          No previous versions yet. Versions are captured automatically as you edit.
        </div>
      ) : (
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {ordered.map((v) => {
            const firstLine = v.content.split("\n").find((l) => l.trim().length > 0) ?? "";
            const preview = firstLine.length > 70 ? `${firstLine.slice(0, 70)}…` : firstLine;
            return (
              <li
                key={v.ts}
                className="flex items-center gap-2 rounded-md border border-sb-border px-2 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-sb-muted">
                    {new Date(v.ts).toLocaleString()}
                  </div>
                  <div className="truncate text-sm">{preview || "(empty)"}</div>
                </div>
                <button
                  type="button"
                  className="shrink-0 rounded-md border border-sb-border px-2 py-1 text-xs hover:bg-sb-hover"
                  onClick={() => onRestore(v.ts)}
                >
                  Restore
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="rounded-md border border-sb-border px-3 py-1.5 text-sm hover:bg-sb-hover"
          onClick={onClose}
        >
          Close
        </button>
      </div>
    </Modal>
  );
}
