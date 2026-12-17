/**
 * Right sidebar: backlinks, outline and properties for the active note.
 * Sections collapse independently; everything recomputes from the vault.
 */

import { useMemo, useState, type ReactNode } from "react";
import { useAppStore } from "../state/store.js";
import { extractOutline } from "../core/stats.js";
import { parseFrontmatter, inferPropertyType, type PropertyValue } from "../core/frontmatter.js";
import { baseName, stripMdExtension } from "../core/filetree.js";
import { getEditorView } from "./EditorPane.js";
import { LinkIcon, ListIcon, TagIcon } from "./icons.js";

export function RightSidebar() {
  const vault = useAppStore((s) => s.vault);
  const activeTab = useAppStore((s) => s.activeTab);
  const vaultVersion = useAppStore((s) => s.vaultVersion);
  const openNote = useAppStore((s) => s.openNote);

  const entry = useMemo(() => {
    // vaultVersion is the mutation signal for the in-place vault object.
    void vaultVersion;
    return vault && activeTab ? vault.getNoteEntry(activeTab) : undefined;
  }, [vault, activeTab, vaultVersion]);
  const content = vault && activeTab ? vault.readNote(activeTab) : null;

  const outline = useMemo(() => (content !== null ? extractOutline(content) : []), [content]);
  const frontmatter = useMemo(
    () => (content !== null ? parseFrontmatter(content) : null),
    [content],
  );
  const mentions = useMemo(() => {
    void vaultVersion;
    return vault && activeTab ? vault.unlinkedMentions(activeTab) : [];
  }, [vault, activeTab, vaultVersion]);

  if (!vault) return null;

  const scrollToHeading = (line: number) => {
    if (!activeTab) return;
    const view = getEditorView(activeTab);
    if (!view) return;
    const doc = view.state.doc;
    const clamped = Math.max(1, Math.min(line + 1, doc.lines));
    const pos = doc.line(clamped).from;
    view.dispatch({
      selection: { anchor: pos },
      scrollIntoView: true,
    });
    view.focus();
  };

  return (
    <aside className="flex h-full w-full flex-col overflow-y-auto border-l border-sb-border bg-sb-panel text-sm">
      <Section title="Backlinks" icon={<LinkIcon size={13} />}>
        {activeTab === null ? (
          <Empty hint="Open a note to see its backlinks." />
        ) : !entry || entry.incoming.length === 0 ? (
          <Empty hint="No notes link here yet. Create one with [[this note's name]]." />
        ) : (
          <ul className="space-y-1">
            {entry.incoming.map((from) => {
              const fromEntry = vault.getNoteEntry(from);
              const link = fromEntry?.outgoing.find((l) => l.resolved === activeTab);
              return (
                <li key={from}>
                  <button
                    type="button"
                    className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-sb-hover"
                    onClick={() => openNote(from)}
                  >
                    <span className="block truncate text-xs font-medium">
                      {baseName(stripMdExtension(from))}
                    </span>
                    {link && (
                      <span className="block truncate text-[11px] text-sb-muted">
                        via “{link.display}”{link.heading ? ` → ${link.heading}` : ""}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title="Unlinked mentions" icon={<LinkIcon size={13} />}>
        {activeTab === null ? (
          <Empty hint="Open a note to see unlinked mentions." />
        ) : mentions.length === 0 ? (
          <Empty hint="No unlinked mentions." />
        ) : (
          <ul className="space-y-1">
            {mentions.map((m) => (
              <li key={m.path}>
                <button
                  type="button"
                  className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-sb-hover"
                  onClick={() => openNote(m.path)}
                  title={`Open ${m.path}`}
                >
                  <span className="block truncate text-xs font-medium">{m.title}</span>
                  <span className="block truncate text-[11px] text-sb-muted">{m.snippet}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Outline" icon={<ListIcon size={13} />}>
        {outline.length === 0 ? (
          <Empty hint="No headings in this note." />
        ) : (
          <ul>
            {outline.map((h, i) => (
              <li key={`${h.line}:${i}`}>
                <button
                  type="button"
                  className="block w-full truncate rounded-md px-2 py-1 text-left text-xs hover:bg-sb-hover"
                  style={{ paddingLeft: 8 + (h.level - 1) * 12 }}
                  onClick={() => scrollToHeading(h.line)}
                  title={h.text}
                >
                  {h.text}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Properties" icon={<TagIcon size={13} />}>
        {frontmatter === null || Object.keys(frontmatter.values).length === 0 ? (
          <Empty hint="No properties. Add YAML frontmatter between --- lines." />
        ) : (
          <table className="w-full text-xs">
            <tbody>
              {Object.entries(frontmatter.values).map(([key, value]) => (
                <tr key={key} className="border-b border-sb-border/50 last:border-0">
                  <td className="py-1.5 pr-2 align-top font-medium text-sb-muted">{key}</td>
                  <td className="py-1.5 align-top">
                    <PropertyDisplay value={value} type={inferPropertyType(value)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      {activeTab && entry && entry.broken.length > 0 && (
        <Section title="Broken links" icon={<LinkIcon size={13} />}>
          <ul className="space-y-0.5">
            {entry.broken.map((link, i) => (
              <li key={`${link.start}:${i}`} className="px-2 py-1 text-xs text-sb-danger">
                {link.display}
                <span className="ml-1 text-[10px] text-sb-muted">(note missing)</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </aside>
  );
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="border-b border-sb-border">
      <button
        type="button"
        className="flex w-full items-center gap-1.5 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-sb-muted hover:text-sb-text"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {icon}
        {title}
        <span className="ml-auto text-[10px]">{open ? "−" : "+"}</span>
      </button>
      {open && <div className="px-2 pb-2">{children}</div>}
    </div>
  );
}

function Empty({ hint }: { hint: string }) {
  return <div className="px-2 py-1.5 text-xs text-sb-muted">{hint}</div>;
}

function PropertyDisplay({ value, type }: { value: PropertyValue; type: string }) {
  if (Array.isArray(value)) {
    return (
      <span className="text-sb-muted">
        {value.length === 0 ? "[]" : value.map((v) => String(v)).join(", ")}
      </span>
    );
  }
  if (value === null) return <span className="text-sb-muted">null</span>;
  if (type === "date") return <span className="text-sb-warning">{String(value)}</span>;
  if (type === "boolean") return <span className="text-sb-success">{String(value)}</span>;
  if (type === "number") return <span>{String(value)}</span>;
  return <span>{String(value)}</span>;
}
