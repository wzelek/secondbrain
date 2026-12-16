/** Modal dialogs: confirm + single-line prompt. Shared by explorer and palette. */

import { useEffect, useRef, useState, type ReactNode } from "react";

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
