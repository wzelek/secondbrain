import { describe, expect, it } from "vitest";
import {
  extractHeadings,
  extractTags,
  extractWikiLinks,
  parseLinkTarget,
  stripFrontmatter,
} from "./wikilinks.js";

describe("extractWikiLinks", () => {
  it("parses a plain wikilink", () => {
    const links = extractWikiLinks("See [[Other Note]] for details.");
    expect(links).toHaveLength(1);
    expect(links[0].target).toBe("Other Note");
    expect(links[0].heading).toBeUndefined();
    expect(links[0].alias).toBeUndefined();
    expect(links[0].embed).toBe(false);
    expect(links[0].display).toBe("Other Note");
    expect("See [[Other Note]] for details.".slice(links[0].start, links[0].end)).toBe(
      "[[Other Note]]",
    );
  });

  it("parses alias syntax", () => {
    const links = extractWikiLinks("Check [[Note|the note]] out");
    expect(links[0].target).toBe("Note");
    expect(links[0].alias).toBe("the note");
    expect(links[0].display).toBe("the note");
  });

  it("parses heading references", () => {
    const links = extractWikiLinks("[[Note#Deep Section]]");
    expect(links[0].target).toBe("Note");
    expect(links[0].heading).toBe("Deep Section");
  });

  it("parses heading + alias together", () => {
    const links = extractWikiLinks("[[Note#Heading|click here]]");
    expect(links[0].target).toBe("Note");
    expect(links[0].heading).toBe("Heading");
    expect(links[0].alias).toBe("click here");
  });

  it("parses embeds", () => {
    const links = extractWikiLinks("![[image.png]] and ![[Note#Section]]");
    expect(links).toHaveLength(2);
    expect(links[0].embed).toBe(true);
    expect(links[0].target).toBe("image.png");
    expect(links[1].embed).toBe(true);
    expect(links[1].heading).toBe("Section");
  });

  it("parses folder paths in targets", () => {
    const links = extractWikiLinks("[[Projects/Roadmap|roadmap]]");
    expect(links[0].target).toBe("Projects/Roadmap");
    expect(links[0].alias).toBe("roadmap");
  });

  it("ignores links inside fenced code blocks", () => {
    const text = ["```md", "[[Hidden]]", "```", "[[Visible]]"].join("\n");
    const links = extractWikiLinks(text);
    expect(links.map((l) => l.target)).toEqual(["Visible"]);
  });

  it("ignores links inside inline code", () => {
    const links = extractWikiLinks("Use `[[NotALink]]` but [[Real]]");
    expect(links.map((l) => l.target)).toEqual(["Real"]);
  });

  it("ignores escaped brackets", () => {
    const links = extractWikiLinks("\\[\\[Escaped]] [[Real]]");
    expect(links.map((l) => l.target)).toEqual(["Real"]);
  });

  it("handles multiple links on one line", () => {
    const links = extractWikiLinks("[[A]] between [[B]] and [[C|D]]");
    expect(links.map((l) => l.target)).toEqual(["A", "B", "C"]);
    expect(links[2].alias).toBe("D");
  });

  it("handles CRLF input", () => {
    const links = extractWikiLinks("[[A]]\r\n[[B]]");
    expect(links.map((l) => l.target)).toEqual(["A", "B"]);
  });

  it("returns empty array for empty text", () => {
    expect(extractWikiLinks("")).toEqual([]);
    expect(extractWikiLinks("no links here")).toEqual([]);
  });
});

describe("parseLinkTarget", () => {
  it("returns null for empty targets", () => {
    expect(parseLinkTarget("")).toBeNull();
    expect(parseLinkTarget("   ")).toBeNull();
    expect(parseLinkTarget("|alias only")).toBeNull();
  });

  it("trims whitespace", () => {
    const parsed = parseLinkTarget("  Note  ");
    expect(parsed?.target).toBe("Note");
  });

  it("treats empty heading as absent", () => {
    const parsed = parseLinkTarget("Note#");
    expect(parsed?.target).toBe("Note");
    expect(parsed?.heading).toBeUndefined();
  });
});

describe("stripFrontmatter", () => {
  it("splits frontmatter from body", () => {
    const { frontmatter, body } = stripFrontmatter("---\ntitle: x\n---\n# Body");
    expect(frontmatter).toBe("title: x");
    expect(body).toBe("# Body");
  });

  it("returns whole content when no frontmatter", () => {
    const { frontmatter, body } = stripFrontmatter("# Just body");
    expect(frontmatter).toBeNull();
    expect(body).toBe("# Just body");
  });

  it("treats unterminated frontmatter as body", () => {
    const { frontmatter, body } = stripFrontmatter("---\ntitle: x\nbody text");
    expect(frontmatter).toBeNull();
    expect(body).toBe("---\ntitle: x\nbody text");
  });
});

describe("extractTags", () => {
  it("extracts simple tags", () => {
    expect(extractTags("hello #world and #foo-bar")).toEqual(["world", "foo-bar"]);
  });

  it("extracts nested tags", () => {
    expect(extractTags("tag: #projects/active/plans")).toEqual(["projects/active/plans"]);
  });

  it("ignores ATX headings", () => {
    expect(extractTags("# Real Heading\n#tag here")).toEqual(["tag"]);
  });

  it("ignores tags in code", () => {
    expect(extractTags("`#inline` and #real")).toEqual(["real"]);
  });

  it("ignores hashes in the middle of words", () => {
    expect(extractTags("C# is nice")).toEqual([]);
  });

  it("deduplicates nothing (caller decides)", () => {
    expect(extractTags("#a #a")).toEqual(["a", "a"]);
  });
});

describe("extractHeadings", () => {
  it("extracts ATX headings with levels", () => {
    const headings = extractHeadings("# One\n## Two\n### Three");
    expect(headings.map((h) => [h.level, h.text])).toEqual([
      [1, "One"],
      [2, "Two"],
      [3, "Three"],
    ]);
  });

  it("skips headings inside code fences", () => {
    const text = ["# Real", "```md", "# Fake", "```", "## Also real"].join("\n");
    const headings = extractHeadings(text);
    expect(headings.map((h) => h.text)).toEqual(["Real", "Also real"]);
  });

  it("extracts setext headings", () => {
    const headings = extractHeadings("Title\n=====\nSubtitle\n-----");
    expect(headings.map((h) => [h.level, h.text])).toEqual([
      [1, "Title"],
      [2, "Subtitle"],
    ]);
  });

  it("records line numbers", () => {
    const headings = extractHeadings("intro\n# H1\nmore");
    expect(headings[0].line).toBe(1);
  });
});
