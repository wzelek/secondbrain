/**
 * YAML frontmatter parsing/serialization for markdown notes.
 *
 * Supports the subset Obsidian uses for properties:
 *   key: value            (string, quoted string, number, boolean, null, date)
 *   key: [a, b, c]        (inline list)
 *   key:\n  - item        (block list)
 *
 * Nested maps are intentionally out of scope for now (documented); they are
 * preserved verbatim in `raw` so round-trips never lose data.
 */

export type PropertyValue = string | number | boolean | null | PropertyValue[];
export type PropertyType = "text" | "number" | "boolean" | "date" | "list";

export interface Frontmatter {
  /** Parsed values keyed by property name. */
  values: Record<string, PropertyValue>;
  /** Original YAML text (null when the note has no frontmatter). */
  raw: string | null;
  /** Body text (frontmatter removed). */
  body: string;
  /** Character offset in the source where the body starts. */
  bodyOffset: number;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}([Tt ]\d{2}:\d{2}(:\d{2})?([.,]\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const NUMBER_RE = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

export function parseFrontmatter(content: string): Frontmatter {
  const normalized = content.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n") && normalized !== "---") {
    return { values: {}, raw: null, body: normalized, bodyOffset: 0 };
  }
  const lines = normalized.split("\n");
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "---" || lines[i] === "...") {
      end = i;
      break;
    }
  }
  if (end === -1) {
    return { values: {}, raw: null, body: normalized, bodyOffset: 0 };
  }
  const raw = lines.slice(1, end).join("\n");
  const values = parseYamlSubset(raw);
  const body = lines.slice(end + 1).join("\n");
  const bodyOffset = normalized.length - body.length;
  return { values, raw, body, bodyOffset };
}

/** Parses the supported YAML subset into plain values. */
export function parseYamlSubset(yaml: string): Record<string, PropertyValue> {
  const values: Record<string, PropertyValue> = {};
  const lines = yaml.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().length === 0 || line.trimStart().startsWith("#")) {
      i++;
      continue;
    }
    const m = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) {
      i++;
      continue;
    }
    const key = m[1];
    const inline = m[2];
    if (inline.length > 0) {
      values[key] = parseScalar(inline);
      i++;
      continue;
    }
    // Block list or nested block following the key.
    const block: string[] = [];
    let j = i + 1;
    while (j < lines.length && /^\s*-\s+/.test(lines[j])) {
      block.push(lines[j].replace(/^\s*-\s+/, ""));
      j++;
    }
    if (block.length > 0) {
      values[key] = block.map(parseScalar);
      i = j;
      continue;
    }
    // Key with empty value.
    values[key] = null;
    i++;
  }
  return values;
}

function parseScalar(s: string): PropertyValue {
  const t = s.trim();
  if (t.length === 0) return null;
  if (t === "null" || t === "~") return null;
  if (t === "true" || t === "True" || t === "TRUE") return true;
  if (t === "false" || t === "False" || t === "FALSE") return false;
  if (t.startsWith("[") && t.endsWith("]")) {
    const inner = t.slice(1, -1).trim();
    if (inner.length === 0) return [];
    return splitInlineList(inner).map(parseScalar);
  }
  if (
    (t.startsWith('"') && t.endsWith('"') && t.length >= 2) ||
    (t.startsWith("'") && t.endsWith("'") && t.length >= 2)
  ) {
    return t.slice(1, -1);
  }
  if (NUMBER_RE.test(t)) return Number(t);
  return t;
}

/** Splits "a, b, \"c, d\"" respecting quotes. */
function splitInlineList(inner: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const ch of inner) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ",") {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

export function inferPropertyType(value: PropertyValue): PropertyType {
  if (Array.isArray(value)) return "list";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "string" && DATE_RE.test(value)) return "date";
  return "text";
}

/** Serializes values back to the YAML subset (round-trip safe for supported types). */
export function stringifyFrontmatter(values: Record<string, PropertyValue>): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${key}: []`);
        continue;
      }
      lines.push(`${key}:`);
      for (const item of value) {
        lines.push(`  - ${formatScalar(item)}`);
      }
      continue;
    }
    lines.push(`${key}: ${formatScalar(value)}`);
  }
  return lines.join("\n");
}

function formatScalar(value: PropertyValue): string {
  if (value === null) return "null";
  if (typeof value === "string") {
    if (value.length === 0) return '""';
    if (/[:#[\]{}]|^\s|\s$|^-/.test(value) || value !== value.trim()) {
      return JSON.stringify(value);
    }
    return value;
  }
  return String(value);
}

/** Convenience: parse frontmatter and return just the values. */
export function getFrontmatterValues(content: string): Record<string, PropertyValue> {
  return parseFrontmatter(content).values;
}
