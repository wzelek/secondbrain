/**
 * Markdown rendering pipeline for the preview pane.
 *
 * Pipeline:
 *  1. strip frontmatter
 *  2. lift whole-line embeds ("![[Note]]") into placeholders
 *  3. rewrite wikilinks/embeds into standard markdown links at source level
 *     (using the tested extractWikiLinks scanner, so code blocks are skipped)
 *  4. remark-parse + remark-gfm -> remark-rehype -> rehype-sanitize -> HTML
 *  5. substitute embed placeholders with recursively transcluded content
 *
 * All emitted HTML passes rehype-sanitize; transcluded notes go through the
 * same pipeline, with a depth limit and a cycle guard.
 */

import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { extractWikiLinks, stripFrontmatter } from "../core/wikilinks.js";

export interface RenderContext {
  /** Resolve a wikilink target to a note path (null = broken link). */
  resolve(target: string): string | null;
  /** Fetch note content for transclusion. */
  getNote(path: string): string | null;
}

const BLOCK_EMBED_RE = /^[ \t]*!\[\[([^[\]]+)\]\][ \t]*$/gm;
const MAX_EMBED_DEPTH = 4;

const sanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    div: [...(defaultSchema.attributes?.div ?? []), "className"],
    span: [...(defaultSchema.attributes?.span ?? []), "className"],
    a: [...(defaultSchema.attributes?.a ?? []), "className", "title"],
  },
};

function makeProcessor() {
  return unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype)
    .use(rehypeSanitize, sanitizeSchema)
    .use(rehypeStringify);
}

/** Renders markdown source to sanitized HTML with wikilink support. */
export function renderMarkdown(
  source: string,
  ctx: RenderContext,
  depth = 0,
  seen: Set<string> = new Set(),
): string {
  const { body } = stripFrontmatter(source);

  // 1. Whole-line embeds become placeholders (transcluded in step 5).
  const embeds: string[] = [];
  const lifted = body.replace(BLOCK_EMBED_RE, (_m, target: string) => {
    embeds.push(target.trim());
    return `SBEMBED:${embeds.length - 1}`;
  });

  // 2. Rewrite remaining wikilinks/embeds into markdown links.
  const rewritten = rewriteLinks(lifted, ctx);

  // 3. Parse -> sanitize -> HTML.
  const html = String(makeProcessor().processSync(rewritten).value);

  // 4. Transclude embeds. The `seen` set is shared across recursion so
  //    circular transclusions are detected no matter how deep they nest.
  return substituteEmbeds(html, embeds, ctx, depth, seen);
}

/**
 * Replaces every wikilink/embed found by the scanner with a markdown link
 * pointing at an internal fragment. Applied back-to-front to keep offsets.
 *
 * Fragment conventions (styled/click-handled by the preview pane):
 *   #wikilink:<encoded>    resolved note link
 *   #brokenlink:<encoded>  unresolvable link (styled as broken)
 *   #embedlink:<encoded>   inline embed chip
 */
function rewriteLinks(body: string, ctx: RenderContext): string {
  const links = extractWikiLinks(body);
  if (links.length === 0) return body;
  let out = body;
  const sorted = [...links].sort((a, b) => b.start - a.start);
  for (const link of sorted) {
    const parsed = splitTarget(link.target, link.alias);
    if (parsed === null) continue;
    const { target, display } = parsed;
    const safeDisplay = escapeLinkText(display);
    const encoded = encodeURIComponent(link.raw);
    let markdownLink: string;
    if (link.embed) {
      markdownLink = `[⤷ ${safeDisplay}](#embedlink:${encoded})`;
    } else {
      const resolved = ctx.resolve(target) !== null;
      const prefix = resolved ? "#wikilink:" : "#brokenlink:";
      markdownLink = `[${safeDisplay}](${prefix}${encoded})`;
    }
    out = out.slice(0, link.start) + markdownLink + out.slice(link.end);
  }
  return out;
}

function splitTarget(
  target: string,
  alias: string | undefined,
): { target: string; display: string } | null {
  const t = target.trim();
  if (t.length === 0) return null;
  return { target: t, display: alias && alias.trim().length > 0 ? alias.trim() : t };
}

function escapeLinkText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function substituteEmbeds(
  html: string,
  embeds: string[],
  ctx: RenderContext,
  depth: number,
  seen: Set<string>,
): string {
  if (embeds.length === 0) return html;

  const renderEmbed = (target: string): string => {
    const label = `<div class="sb-embed-label">Transcluding: ${escapeHtml(target)}</div>`;
    if (depth >= MAX_EMBED_DEPTH) {
      return `<div class="sb-embed">${label}<em>Maximum embed depth reached.</em></div>`;
    }
    const resolved = ctx.resolve(target);
    const content = resolved === null ? null : ctx.getNote(resolved);
    if (resolved === null || content === null) {
      return `<div class="sb-embed">${label}<span class="sb-wikilink-broken">Note not found: ${escapeHtml(target)}</span></div>`;
    }
    if (seen.has(resolved)) {
      return `<div class="sb-embed">${label}<em>Circular embed ignored.</em></div>`;
    }
    seen.add(resolved);
    const inner = renderMarkdown(content, ctx, depth + 1, seen);
    return `<div class="sb-embed">${label}${inner}</div>`;
  };

  // Whole-line embeds end up as their own paragraph.
  let out = html.replace(/<p>SBEMBED:(\d+)<\/p>/g, (_m, idx: string) => {
    const target = embeds[Number(idx)];
    return target === undefined ? "" : renderEmbed(target);
  });
  // Safety net: embeds nested inside other blocks (lists, quotes).
  out = out.replace(/SBEMBED:(\d+)/g, (_m, idx: string) => {
    const target = embeds[Number(idx)];
    return target === undefined
      ? ""
      : `<span class="sb-embed-label">Transcluding: ${escapeHtml(target)}</span>`;
  });
  return out;
}
