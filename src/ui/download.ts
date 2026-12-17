/**
 * Client-side file download helpers (no server involved — local-first).
 */

/** Triggers a browser download of `text` as `filename`. */
export function downloadText(filename: string, text: string, mime = "text/markdown"): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser a moment to start the download before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Exports a note's markdown content as a downloadable .md file. */
export function exportNote(path: string, content: string): void {
  const name = path.split("/").pop() ?? "note.md";
  downloadText(name.endsWith(".md") ? name : `${name}.md`, content);
}
