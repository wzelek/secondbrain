/**
 * Markdown rendering pipeline for the preview pane.
 *
 * Pipeline:
 *  1. strip frontmatter
 *  2. replace attachment embeds ("![[image.png]]") with placeholders
 *  3. lift whole-line note embeds ("![[Note]]") into placeholders
 *  4. rewrite wikilinks/embeds into standard markdown links at source level
 *     (using the tested extractWikiLinks scanner, so code blocks are skipped)
 *  5. remark-parse + remark-gfm -> remark-rehype -> rehype-sanitize -> HTML
 *  6. substitute placeholders with transcluded notes / attachment media
 *
 * All emitted HTML passes rehype-sanitize; transcluded notes go through the
 * same pipeline, with a depth limit and a cycle guard. Attachment media
 * (images/files) are injected after sanitization from object URLs the caller
 * supplies via RenderContext.resolveAsset.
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
  /**
   * Resolve an attachment target (e.g. "image.png") to a media URL (object
   * URL). Return null when the target is not a known attachment. Optional.
   */
  resolveAsset?(target: string): string | null;
}

interface AssetRef {
  target: string;
  url: string;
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

  // 1. Attachment embeds ("![[image.png]]") become placeholders first, so the
  //    note-embed and link passes below never touch them.
  const { text: afterAssets, assets } = replaceAssetEmbeds(body, ctx);

  // 2. Whole-line note embeds become placeholders (transcluded in step 6).
  const embeds: string[] = [];
  const lifted = afterAssets.replace(BLOCK_EMBED_RE, (_m, target: string) => {
    embeds.push(target.trim());
    return `SBEMBED:${embeds.length - 1}`;
  });

  // 3. Rewrite remaining wikilinks/embeds into markdown links.
  const rewritten = rewriteLinks(lifted, ctx);

  // 4. Parse -> sanitize -> HTML.
  const html = String(makeProcessor().processSync(rewritten).value);

  // 5. Transclude embeds + inject attachment media. The `seen` set is shared
  //    across recursion so circular transclusions are detected at any depth.
  return substituteEmbeds(html, embeds, assets, ctx, depth, seen);
}

/** Image extensions rendered as <img>; anything else becomes a download link. */
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "bmp", "avif"]);

/**
 * Replaces attachment embeds with `SBASSET:<n>` placeholders. Indices follow
 * document order; replacement is applied back-to-front to keep offsets valid.
 */
function replaceAssetEmbeds(
  body: string,
  ctx: RenderContext,
): { text: string; assets: AssetRef[] } {
  const assets: AssetRef[] = [];
  if (!ctx.resolveAsset) return { text: body, assets };
  const embeds = extractWikiLinks(body).filter((l) => l.embed);
  const matches: { start: number; end: number; target: string; url: string }[] = [];
  for (const link of embeds) {
    const target = link.target.trim();
    if (target.length === 0) continue;
    const url = ctx.resolveAsset(target);
    if (url === null) continue;
    matches.push({ start: link.start, end: link.end, target, url });
  }
  if (matches.length === 0) return { text: body, assets };

  // Ascending order → the array index is the document-order placeholder index.
  matches.sort((a, b) => a.start - b.start);
  for (const m of matches) assets.push({ target: m.target, url: m.url });

  // Apply back-to-front so earlier offsets stay valid.
  let out = body;
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i];
    out = out.slice(0, m.start) + `SBASSET:${i}` + out.slice(m.end);
  }
  return { text: out, assets };
}

function renderAsset(asset: AssetRef): string {
  const ext = (asset.target.split(".").pop() ?? "").toLowerCase();
  const safeTarget = escapeHtml(asset.target);
  const safeUrl = escapeHtml(asset.url);
  if (IMAGE_EXTENSIONS.has(ext)) {
    return `<img src="${safeUrl}" alt="${safeTarget}" class="sb-attachment-img" loading="lazy" />`;
  }
  return `<a href="${safeUrl}" download="${safeTarget}" class="sb-attachment-link">📎 ${safeTarget}</a>`;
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
  assets: AssetRef[],
  ctx: RenderContext,
  depth: number,
  seen: Set<string>,
): string {
  if (embeds.length === 0 && assets.length === 0) return html;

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

  let out = html;

  // Attachment media: whole-line placeholders become a standalone element,
  // then any inline/nested placeholders.
  if (assets.length > 0) {
    out = out.replace(/<p>SBASSET:(\d+)<\/p>/g, (m, idx: string) => {
      const asset = assets[Number(idx)];
      return asset === undefined ? m : renderAsset(asset);
    });
    out = out.replace(/SBASSET:(\d+)/g, (m, idx: string) => {
      const asset = assets[Number(idx)];
      return asset === undefined ? m : renderAsset(asset);
    });
  }

  // Whole-line note embeds end up as their own paragraph.
  if (embeds.length > 0) {
    out = out.replace(/<p>SBEMBED:(\d+)<\/p>/g, (_m, idx: string) => {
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
  }

  return out;
}
