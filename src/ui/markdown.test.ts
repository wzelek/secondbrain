import { describe, expect, it } from "vitest";
import { renderMarkdown, type RenderContext } from "./markdown.js";

const notes = new Map<string, string>([
  ["Note.md", "# Hello\n\nWorld content."],
  ["Target.md", "Target body with [[Note]] link."],
  ["CycleA.md", "Embeds [[CycleB]]\n\n![[CycleB]]"],
  ["CycleB.md", "Back to [[CycleA]]\n\n![[CycleA]]"],
]);

const ctx: RenderContext = {
  resolve: (target) => {
    const t = target.replace(/\.md$/i, "");
    for (const path of notes.keys()) {
      if (path.replace(/\.md$/i, "").toLowerCase() === t.toLowerCase()) return path;
    }
    return null;
  },
  getNote: (path) => notes.get(path) ?? null,
};

describe("renderMarkdown", () => {
  it("renders basic markdown", () => {
    const html = renderMarkdown("# Title\n\nSome **bold** text.", ctx);
    expect(html).toContain("<h1");
    expect(html).toContain("<strong>bold</strong>");
  });

  it("strips frontmatter", () => {
    const html = renderMarkdown("---\ntitle: hidden\n---\nVisible", ctx);
    expect(html).toContain("Visible");
    expect(html).not.toContain("hidden");
  });

  it("renders wikilinks as fragment links", () => {
    const html = renderMarkdown("See [[Note]] now.", ctx);
    expect(html).toContain('href="#wikilink:Note"');
    expect(html).toContain(">Note</a>");
  });

  it("renders aliased wikilinks with the alias as text", () => {
    const html = renderMarkdown("See [[Note|the note]] now.", ctx);
    // The href carries the full raw target (alias encoded), the text is the alias.
    expect(html).toContain('href="#wikilink:Note%7Cthe%20note"');
    expect(html).toContain(">the note</a>");
  });

  it("marks broken links", () => {
    const html = renderMarkdown("See [[Missing]] now.", ctx);
    expect(html).toContain('href="#brokenlink:Missing"');
  });

  it("renders heading references in links", () => {
    const html = renderMarkdown("[[Note#Hello|here]]", ctx);
    expect(html).toContain("#wikilink:");
    expect(html).toContain(">here</a>");
  });

  it("does not touch code blocks", () => {
    const html = renderMarkdown("```\n[[Note]]\n```", ctx);
    expect(html).not.toContain("wikilink:");
    expect(html).toContain("[[Note]]");
  });

  it("transcludes block embeds", () => {
    const html = renderMarkdown("Before\n\n![[Note]]\n\nAfter", ctx);
    expect(html).toContain("sb-embed");
    expect(html).toContain("Hello");
    expect(html).toContain("World content.");
    expect(html).toContain("Before");
    expect(html).toContain("After");
  });

  it("shows missing embeds", () => {
    const html = renderMarkdown("![[Nope]]", ctx);
    expect(html).toContain("Note not found");
  });

  it("survives circular embeds", () => {
    const html = renderMarkdown("![[CycleA]]", ctx);
    expect(html).toContain("Circular embed ignored");
  });

  it("respects embed depth limit", () => {
    // Build a chain: D1 -> D2 -> D3 -> D4 -> D5 (beyond MAX_EMBED_DEPTH=4).
    const deep = new Map<string, string>();
    for (let i = 1; i <= 6; i++) deep.set(`D${i}.md`, i < 6 ? `![[D${i + 1}]]` : "end");
    const deepCtx: RenderContext = {
      resolve: (t) => (deep.has(`${t}.md`) ? `${t}.md` : null),
      getNote: (p) => deep.get(p) ?? null,
    };
    const html = renderMarkdown("![[D1]]", deepCtx);
    expect(html).toContain("Maximum embed depth reached");
    expect(html).not.toContain("end");
  });

  it("renders GFM tables and task lists", () => {
    const html = renderMarkdown("| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo", ctx);
    expect(html).toContain("<table>");
    expect(html).toContain('type="checkbox"');
  });

  it("renders inline embed chips", () => {
    const html = renderMarkdown("inline ![[Note]] chip", ctx);
    expect(html).toContain('href="#embedlink:');
  });

  it("escapes html in content", () => {
    const html = renderMarkdown("<script>alert(1)</script> plain", ctx);
    expect(html).not.toContain("<script>");
  });
});

describe("renderMarkdown attachments", () => {
  const assets = new Map<string, string>([
    ["image.png", "blob:https://example.test/image.png"],
    ["photo.jpg", "blob:https://example.test/photo.jpg"],
    ["doc.pdf", "blob:https://example.test/doc.pdf"],
  ]);
  const assetCtx: RenderContext = {
    ...ctx,
    resolveAsset: (target) => assets.get(target.trim()) ?? null,
  };

  it("renders a whole-line image embed as <img>", () => {
    const html = renderMarkdown("Before\n\n![[image.png]]\n\nAfter", assetCtx);
    expect(html).toContain("<img");
    expect(html).toContain('src="blob:https://example.test/image.png"');
    expect(html).toContain("sb-attachment-img");
    expect(html).toContain("Before");
    expect(html).toContain("After");
  });

  it("renders an inline image embed", () => {
    const html = renderMarkdown("see ![[photo.jpg]] inline", assetCtx);
    expect(html).toContain("<img");
    expect(html).toContain("sb-attachment-img");
  });

  it("renders non-image attachments as download links", () => {
    const html = renderMarkdown("![[doc.pdf]]", assetCtx);
    expect(html).toContain("<a");
    expect(html).toContain("download=");
    expect(html).not.toContain("<img");
  });

  it("escapes the attachment target in alt/download attributes", () => {
    const weirdCtx: RenderContext = {
      ...ctx,
      resolveAsset: (t) => (t === 'we"ird.png' ? "blob:x" : null),
    };
    const html = renderMarkdown('![[we"ird.png]]', weirdCtx);
    expect(html).toContain("<img");
    expect(html).not.toContain('alt="we"ird.png"'); // quote escaped
  });

  it("leaves note embeds to transclusion when resolveAsset returns null", () => {
    // ![[Note]] is a note, not an asset → resolveAsset null → transcluded.
    const html = renderMarkdown("![[Note]]", assetCtx);
    expect(html).toContain("sb-embed");
    expect(html).not.toContain("<img");
  });

  it("does not touch image syntax when resolveAsset is absent", () => {
    // Without resolveAsset, ![[image.png]] is treated as before (chip/link).
    const html = renderMarkdown("![[image.png]]", ctx);
    expect(html).not.toContain("<img");
  });
});
