/**
 * File explorer tree: implicit folders from vault paths, expand/collapse,
 * open-on-click, inline rename, delete with confirmation, right-click context
 * menu, and drag & drop organization (drop a note/folder onto a folder to
 * move it; drop on the background to move to the vault root).
 */

import { useMemo, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { useAppStore } from "../state/store.js";
import type { FileNode } from "../core/filetree.js";
import { baseName } from "../core/filetree.js";
import { ConfirmDialog, PromptDialog } from "./Dialogs.js";
import { exportNote } from "./download.js";
import {
  ContextMenu,
  contextMenuStateFromEvent,
  type ContextMenuItem,
  type ContextMenuState,
} from "./ContextMenu.js";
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

interface DragPayload {
  path: string;
  kind: "file" | "folder";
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
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [dragPath, setDragPath] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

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

  const expandTo = (path: string) => setExpanded((prev) => new Set(prev).add(path));

  const runRename = async (from: string, to: string, isFolder: boolean) => {
    setError(null);
    try {
      if (isFolder) {
        await vault.renameFolder(from, to);
      } else {
        const final = await vault.renameNote(from, to);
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

  /** Move a note or folder into `targetFolder` ("" = vault root). */
  const moveNode = async (payload: DragPayload, targetFolder: string) => {
    setError(null);
    const name = baseName(payload.path);
    const target = targetFolder === "" ? name : `${targetFolder}/${name}`;
    if (target === payload.path) return; // dropped in the same place
    try {
      if (payload.kind === "folder") {
        await vault.renameFolder(payload.path, target);
      } else {
        const final = await vault.renameNote(payload.path, target);
        const tabs = useAppStore.getState().openTabs;
        if (tabs.includes(payload.path)) {
          closeTab(payload.path);
          openNote(final);
        }
      }
      if (targetFolder !== "") expandTo(targetFolder);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const readDragPayload = (e: DragEvent): DragPayload | null => {
    try {
      const raw = e.dataTransfer.getData("text/plain");
      const parsed = JSON.parse(raw) as DragPayload;
      return typeof parsed.path === "string" ? parsed : null;
    } catch {
      return null;
    }
  };

  const onFolderDrop = (e: DragEvent, folder: string) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = readDragPayload(e);
    setDragOver(null);
    setDragPath(null);
    if (payload) void moveNode(payload, folder);
  };

  const onRootDrop = (e: DragEvent) => {
    // Only handle drops that were not consumed by a folder row.
    e.preventDefault();
    const payload = readDragPayload(e);
    setDragOver(null);
    setDragPath(null);
    if (payload) void moveNode(payload, "");
  };

  const contextItemsFor = (node: FileNode): ContextMenuItem[] => {
    const isFolder = node.kind === "folder";
    if (isFolder) {
      return [
        { id: "new-note", label: "New note…", onClick: () => setNewNoteIn({ folder: node.path }) },
        {
          id: "rename",
          label: "Rename…",
          onClick: () => setRenaming({ path: node.path, isFolder: true }),
        },
        {
          id: "delete",
          label: "Delete folder",
          danger: true,
          onClick: () => setDeleting({ kind: "folder", path: node.path }),
        },
      ];
    }
    return [
      { id: "open", label: "Open", onClick: () => openNote(node.path) },
      {
        id: "rename",
        label: "Rename…",
        onClick: () => setRenaming({ path: node.path, isFolder: false }),
      },
      {
        id: "export",
        label: "Export as Markdown",
        onClick: () => {
          const content = vault.readNote(node.path);
          if (content !== null) exportNote(node.path, content);
        },
      },
      {
        id: "delete",
        label: "Delete note",
        danger: true,
        onClick: () => setDeleting({ kind: "file", path: node.path }),
      },
    ];
  };

  const renderNode = (node: FileNode, depth: number) => {
    const isFolder = node.kind === "folder";
    const isOpen = expanded.has(node.path);
    const isActive = node.path === activeTab;
    const isRenaming = renaming?.path === node.path;
    const isDragOver = dragOver === node.path;
    const isDragging = dragPath === node.path;

    return (
      <div key={node.path || "__root"}>
        <div
          className={`group flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-sm ${
            isActive ? "bg-sb-active text-sb-text" : "text-sb-text hover:bg-sb-hover"
          } ${isDragOver ? "ring-1 ring-sb-accent" : ""} ${isDragging ? "opacity-50" : ""}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          draggable={!isRenaming}
          onDragStart={(e) => {
            e.dataTransfer.setData(
              "text/plain",
              JSON.stringify({ path: node.path, kind: node.kind } satisfies DragPayload),
            );
            e.dataTransfer.effectAllowed = "move";
            setDragPath(node.path);
          }}
          onDragEnd={() => {
            setDragPath(null);
            setDragOver(null);
          }}
          onDragOver={(e) => {
            if (!isFolder || !dragPath || dragPath === node.path) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            e.stopPropagation();
            setDragOver(node.path);
          }}
          onDragLeave={() => setDragOver((cur) => (cur === node.path ? null : cur))}
          onDrop={(e) => {
            if (isFolder) onFolderDrop(e, node.path);
          }}
          onClick={() => {
            if (isFolder) toggle(node.path);
            else if (!isRenaming) openNote(node.path);
          }}
          onContextMenu={(e) => setMenu(contextMenuStateFromEvent(e, contextItemsFor(node)))}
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
            <span className="ml-auto hidden shrink-0 items-center gap-0.5 group-hover:flex [@media(hover:none)]:flex">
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
        onDragOver={(e) => {
          if (dragPath) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }
        }}
        onDrop={onRootDrop}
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

      <ContextMenu state={menu} onClose={() => setMenu(null)} />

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
                expandTo(newNoteIn.folder);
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

      <NewFolderButton onCreated={expandTo} />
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
