import { describe, expect, it } from "vitest";
import {
  inferPropertyType,
  parseFrontmatter,
  parseYamlSubset,
  stringifyFrontmatter,
  type PropertyValue,
} from "./frontmatter.js";

describe("parseFrontmatter", () => {
  it("returns empty result when no frontmatter", () => {
    const result = parseFrontmatter("# Just a heading");
    expect(result.raw).toBeNull();
    expect(result.values).toEqual({});
    expect(result.bodyOffset).toBe(0);
  });

  it("parses basic key-value pairs", () => {
    const content = ["---", "title: My Note", "status: active", "---", "# Body"].join("\n");
    const result = parseFrontmatter(content);
    expect(result.values.title).toBe("My Note");
    expect(result.values.status).toBe("active");
    expect(result.bodyOffset).toBe(content.indexOf("# Body"));
  });

  it("parses frontmatter with a blank line before the body", () => {
    const content = ["---", "title: x", "---", "", "# Body"].join("\n");
    const result = parseFrontmatter(content);
    // The body starts right after the closing "---\n" and includes the blank line.
    expect(result.bodyOffset).toBe("---\ntitle: x\n---\n".length);
    expect(result.body).toBe("\n# Body");
  });

  it("parses numbers, booleans and nulls", () => {
    const values = parseYamlSubset(
      "count: 42\nratio: 3.5\nenabled: true\ndone: false\nempty: null\ntilde: ~",
    );
    expect(values.count).toBe(42);
    expect(values.ratio).toBe(3.5);
    expect(values.enabled).toBe(true);
    expect(values.done).toBe(false);
    expect(values.empty).toBeNull();
    expect(values.tilde).toBeNull();
  });

  it("parses quoted strings", () => {
    const values = parseYamlSubset("a: \"hello: world\"\nb: 'single'");
    expect(values.a).toBe("hello: world");
    expect(values.b).toBe("single");
  });

  it("parses inline lists", () => {
    const values = parseYamlSubset("tags: [development, architecture]");
    expect(values.tags).toEqual(["development", "architecture"]);
  });

  it("parses inline lists with quoted commas", () => {
    const values = parseYamlSubset('items: ["a, b", c]');
    expect(values.items).toEqual(["a, b", "c"]);
  });

  it("parses block lists", () => {
    const yaml = ["tags:", "  - development", "  - architecture"].join("\n");
    expect(parseYamlSubset(yaml).tags).toEqual(["development", "architecture"]);
  });

  it("parses the example from the plan", () => {
    const yaml = [
      "title: Example Note",
      "tags:",
      "  - development",
      "  - architecture",
      "status: active",
      "created: 2026-12-16",
    ].join("\n");
    const values = parseYamlSubset(yaml);
    expect(values.title).toBe("Example Note");
    expect(values.tags).toEqual(["development", "architecture"]);
    expect(values.status).toBe("active");
    expect(values.created).toBe("2026-12-16");
  });

  it("skips comments and blank lines", () => {
    const values = parseYamlSubset("# comment\n\nkey: value");
    expect(values.key).toBe("value");
    expect(Object.keys(values)).toHaveLength(1);
  });
});

describe("inferPropertyType", () => {
  it("classifies types", () => {
    expect(inferPropertyType("hello")).toBe("text");
    expect(inferPropertyType(42)).toBe("number");
    expect(inferPropertyType(true)).toBe("boolean");
    expect(inferPropertyType("2026-12-16")).toBe("date");
    expect(inferPropertyType("2026-12-16T10:30:00Z")).toBe("date");
    expect(inferPropertyType(["a"])).toBe("list");
  });
});

describe("stringifyFrontmatter", () => {
  it("round-trips supported values", () => {
    const values: Record<string, PropertyValue> = {
      title: "My Note",
      count: 7,
      enabled: true,
      empty: null,
      tags: ["a", "b"],
    };
    const yaml = stringifyFrontmatter(values);
    expect(parseYamlSubset(yaml)).toEqual(values);
  });

  it("quotes strings with special characters", () => {
    const yaml = stringifyFrontmatter({ title: "hello: world" });
    expect(parseYamlSubset(yaml).title).toBe("hello: world");
  });

  it("serializes empty lists", () => {
    expect(stringifyFrontmatter({ tags: [] })).toBe("tags: []");
    expect(parseYamlSubset(stringifyFrontmatter({ tags: [] })).tags).toEqual([]);
  });
});
