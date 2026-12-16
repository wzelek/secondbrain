/**
 * File explorer tree: implicit folders from vault paths, expand/collapse,
 * open-on-click, inline rename, delete with confirmation, and per-row
 * actions (new note in folder, rename, delete).
 */

import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { useAppStore } from "../state/store.js";
import type { FileNode } from "../core/filetree.js";
import { baseName } from "../core/filetree.js";
import { ConfirmDialog, PromptDialog } from "./Dialogs.js";
import {
  ChevronDown,
  ChevronRight,
  FileIcon,
  FolderIcon,
  FolderPlusIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from "./icons.js";

interface PendingDelete {
  kind: "file" | "folder";
  path: string;
}

interface PendingRename {
  path: string;
  isFolder: boolean;
}

interface PendingNewNote {
  folder: string;
}

export function FileExplorer() {
  const vault = useAppStore((s) => s.vault);
  const vaultVersion = useAppStore((s) => s.vaultVersion);
  const activeTab = useAppStore((s) => s.activeTab);
  const openNote = useAppStore((s) => s.openNote);
  const closeTab = useAppStore((s) => s.closeTab);

  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [renaming, setRenaming] = useState<PendingRename | null>(null);
  const [deleting, setDeleting] = useState<PendingDelete | null>(null);
  const [newNoteIn, setNewNoteIn] = useState<PendingNewNote | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tree = useMemo(() => {
    // vaultVersion is the mutation signal for the in-place vault object.
    void vaultVersion;
    return vault?.fileTree() ?? null;
  }, [vault, vaultVersion]);

  if (!vault || !tree) return null;

  const toggle = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const runRename = async (from: string, to: string, isFolder: boolean) => {
    setError(null);
    try {
      if (isFolder) {
        await vault.renameFolder(from, to);
      } else {
        const final = await vault.renameNote(from, to);
        // Keep tabs pointing at the new path.
        const tabs = useAppStore.getState().openTabs;
        if (tabs.includes(from)) {
          closeTab(from);
          openNote(final);
        }
      }
      setRenaming(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const runDelete = async () => {
    if (!deleting) return;
    setError(null);
    try {
      if (deleting.kind === "file") {
        closeTab(deleting.path);
        await vault.deleteNote(deleting.path);
      } else {
        const victims = vault
          .filePaths()
          .filter((p) => p === deleting.path || p.startsWith(`${deleting.path}/`));
        for (const victim of victims) {
          if (victim.toLowerCase().endsWith(".md")) closeTab(victim);
        }
        await vault.deleteFolder(deleting.path);
      }
      setDeleting(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const renderNode = (node: FileNode, depth: number) => {
    const isFolder = node.kind === "folder";
    const isOpen = expanded.has(node.path);
    const isActive = node.path === activeTab;
    const isRenaming = renaming?.path === node.path;

    return (
      <div key={node.path || "__root"}>
        <div
          className={`group flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-sm ${
            isActive ? "bg-sb-active text-sb-text" : "text-sb-text hover:bg-sb-hover"
          }`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => {
            if (isFolder) toggle(node.path);
            else if (!isRenaming) openNote(node.path);
          }}
          title={node.path}
        >
          {isFolder ? (
            <>
              <span className="text-sb-muted">
                {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </span>
              <FolderIcon size={15} className="shrink-0 text-sb-muted" />
            </>
          ) : (
            <>
              <span className="w-[13px]" />
              <FileIcon size={15} className="shrink-0 text-sb-muted" />
            </>
          )}

          {isRenaming ? (
            <InlineRename
              initialValue={baseName(node.path)}
              onSubmit={(value) => void runRename(node.path, value, isFolder)}
              onCancel={() => setRenaming(null)}
            />
          ) : (
            <span className="truncate">{baseName(node.path) || "vault"}</span>
          )}

          {!isRenaming && (
            <span className="ml-auto hidden shrink-0 items-center gap-0.5 group-hover:flex">
              {!isFolder && (
                <IconButton
                  title="Rename note"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenaming({ path: node.path, isFolder: false });
                  }}
                >
                  <PencilIcon size={13} />
                </IconButton>
              )}
              {isFolder && (
                <IconButton
                  title="New note in folder"
                  onClick={(e) => {
                    e.stopPropagation();
                    setNewNoteIn({ folder: node.path });
                  }}
                >
                  <PlusIcon size={13} />
                </IconButton>
              )}
              <IconButton
                title={isFolder ? "Delete folder" : "Delete note"}
                danger
                onClick={(e) => {
                  e.stopPropagation();
                  setDeleting({ kind: isFolder ? "folder" : "file", path: node.path });
                }}
              >
                <TrashIcon size={13} />
              </IconButton>
            </span>
          )}
        </div>

        {isFolder && isOpen && node.children?.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className="min-h-0 flex-1 overflow-y-auto px-1 py-1"
        role="tree"
        aria-label="File explorer"
      >
        {tree.children?.map((child) => renderNode(child, 0))}
        {tree.children?.length === 0 && (
          <div className="px-3 py-6 text-center text-xs text-sb-muted">
            No notes yet.
            <br />
            Create one with the + button above.
          </div>
        )}
      </div>

      {error && (
        <div className="border-t border-sb-border px-3 py-2 text-xs text-sb-danger" role="alert">
          {error}
          <button type="button" className="ml-2 underline" onClick={() => setError(null)}>
            dismiss
          </button>
        </div>
      )}

      {deleting && (
        <ConfirmDialog
          title={deleting.kind === "folder" ? "Delete folder" : "Delete note"}
          message={
            deleting.kind === "folder" ? (
              <>
                Delete <strong>{deleting.path}</strong> and everything inside it? Links to the
                deleted notes will be marked as broken. This cannot be undone.
              </>
            ) : (
              <>
                Delete <strong>{deleting.path}</strong>? Links to this note will be marked as
                broken. This cannot be undone.
              </>
            )
          }
          onConfirm={() => void runDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}

      {newNoteIn && (
        <PromptDialog
          title="New note"
          label={`Note name (in ${newNoteIn.folder}):`}
          initialValue="Untitled note"
          submitLabel="Create"
          onSubmit={(value) => {
            void (async () => {
              try {
                const path = await vault.createNote(`${newNoteIn.folder}/${value}`);
                openNote(path);
                setExpanded((prev) => new Set(prev).add(newNoteIn.folder));
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setNewNoteIn(null);
              }
            })();
          }}
          onCancel={() => setNewNoteIn(null)}
        />
      )}

      <NewFolderButton onCreated={(path) => setExpanded((prev) => new Set(prev).add(path))} />
    </div>
  );
}

function NewFolderButton({ onCreated }: { onCreated: (path: string) => void }) {
  const vault = useAppStore((s) => s.vault);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!vault) return null;

  return (
    <>
      <button
        type="button"
        className="flex items-center gap-1.5 border-t border-sb-border px-3 py-1.5 text-xs text-sb-muted hover:bg-sb-hover hover:text-sb-text"
        onClick={() => setOpen(true)}
      >
        <FolderPlusIcon size={13} /> New folder
      </button>
      {open && (
        <PromptDialog
          title="New folder"
          label="Folder name:"
          initialValue="New folder"
          submitLabel="Create"
          onSubmit={(value) => {
            void (async () => {
              try {
                await vault.createFolder(value);
                onCreated(value);
                setError(null);
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setOpen(false);
              }
            })();
          }}
          onCancel={() => setOpen(false)}
        />
      )}
      {error && (
        <div className="px-3 py-1 text-xs text-sb-danger" role="alert">
          {error}
        </div>
      )}
    </>
  );
}

function InlineRename({
  initialValue,
  onSubmit,
  onCancel,
}: {
  initialValue: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  return (
    <input
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") onSubmit(value);
        if (e.key === "Escape") onCancel();
      }}
      onBlur={() => onCancel()}
      className="w-full rounded border border-sb-accent bg-sb-bg px-1 py-0 text-sm outline-none"
    />
  );
}

function IconButton({
  title,
  danger,
  onClick,
  children,
}: {
  title: string;
  danger?: boolean;
  onClick: (e: MouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`rounded p-0.5 hover:bg-sb-active ${danger ? "text-sb-muted hover:text-sb-danger" : "text-sb-muted hover:text-sb-text"}`}
    >
      {children}
    </button>
  );
}
