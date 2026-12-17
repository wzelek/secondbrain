/**
 * Knowledge-graph model: turns the vault's notes and resolved links into
 * nodes/edges for visualization. Pure and framework-agnostic so the graph
 * data (and its filtering) is unit-testable without a DOM.
 */

import { baseName, stripMdExtension } from "./filetree.js";

export interface GraphNodeData {
  /** Note path (unique node id). */
  id: string;
  /** Display label (basename without extension). */
  label: string;
  /** Number of distinct undirected connections. */
  degree: number;
  tags: string[];
  /** True when the note has no resolved connections. */
  orphan: boolean;
}

export interface GraphEdgeData {
  id: string;
  source: string;
  target: string;
}

export interface GraphData {
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
}

export interface RawEdge {
  from: string;
  to: string;
}

/**
 * Builds graph data. Self-links and edges to unknown nodes are ignored;
 * duplicate (undirected) edges are collapsed. Degree counts distinct
 * undirected connections per node.
 */
export function buildGraphData(
  paths: readonly string[],
  edges: readonly RawEdge[],
  tagsByPath: ReadonlyMap<string, readonly string[]>,
  titleOf: (path: string) => string = (p) => baseName(stripMdExtension(p)),
): GraphData {
  const known = new Set(paths);
  const uniqueEdges = new Map<string, GraphEdgeData>();
  for (const e of edges) {
    if (e.from === e.to) continue;
    if (!known.has(e.from) || !known.has(e.to)) continue;
    const key = e.from < e.to ? `${e.from}\u0000${e.to}` : `${e.to}\u0000${e.from}`;
    if (!uniqueEdges.has(key)) {
      uniqueEdges.set(key, { id: `e${uniqueEdges.size}`, source: e.from, target: e.to });
    }
  }

  const degree = new Map<string, number>();
  for (const p of paths) degree.set(p, 0);
  const edgeList = [...uniqueEdges.values()];
  for (const e of edgeList) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }

  const nodes: GraphNodeData[] = paths.map((p) => ({
    id: p,
    label: titleOf(p),
    degree: degree.get(p) ?? 0,
    tags: [...(tagsByPath.get(p) ?? [])],
    orphan: (degree.get(p) ?? 0) === 0,
  }));

  return { nodes, edges: edgeList };
}

export interface GraphFilter {
  /** Substring (case-insensitive) the node label must match; "" = no filter. */
  search?: string;
  /** When true, orphan (degree 0) nodes are excluded. */
  hideOrphans?: boolean;
  /** When set, only nodes carrying one of these tags are kept. */
  tags?: readonly string[];
  /**
   * When set (non-empty), only nodes inside one of these folders are kept.
   * Matching is prefix-based: a note in "folder/sub" matches the "folder"
   * filter. Root-level notes match no folder.
   */
  folders?: readonly string[];
}

/**
 * Filters graph data. Nodes removed by the filter also drop their incident
 * edges. Returns a new GraphData (inputs are not mutated).
 */
export function filterGraphData(data: GraphData, filter: GraphFilter): GraphData {
  const search = (filter.search ?? "").trim().toLowerCase();
  const tags = filter.tags?.map((t) => t.toLowerCase());
  const folders = filter.folders?.filter((f) => f.length > 0).map((f) => f.replace(/\/+$/, ""));
  const keep = new Set<string>();
  for (const node of data.nodes) {
    if (filter.hideOrphans && node.orphan) continue;
    if (search.length > 0 && !node.label.toLowerCase().includes(search)) continue;
    if (tags && tags.length > 0) {
      const nodeTags = node.tags.map((t) => t.toLowerCase());
      if (!tags.some((t) => nodeTags.some((nt) => nt === t || nt.startsWith(`${t}/`)))) continue;
    }
    if (folders && folders.length > 0) {
      const inFolder = folders.some((f) => node.id === f || node.id.startsWith(`${f}/`));
      if (!inFolder) continue;
    }
    keep.add(node.id);
  }
  return {
    nodes: data.nodes.filter((n) => keep.has(n.id)),
    edges: data.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
  };
}
