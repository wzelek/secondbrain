/**
 * Knowledge-graph visualization built on Cytoscape.js.
 *
 * Lazy-loaded (default export) so the cytoscape bundle is only fetched when
 * the graph is first opened. Nodes are notes (sized by connection count),
 * edges are resolved wikilinks. Clicking a node opens the note.
 */

import { useEffect, useRef } from "react";
import cytoscape, { type Core } from "cytoscape";
import type { GraphData } from "../core/graph.js";
import type { Theme } from "../state/store.js";

interface GraphViewProps {
  data: GraphData;
  theme: Theme;
  /** Node id to emphasize (e.g. the active note), or null. */
  highlightId?: string | null;
  onOpenNode: (id: string) => void;
}

interface Palette {
  background: string;
  node: string;
  nodeOrphan: string;
  nodeHighlight: string;
  edge: string;
  label: string;
  labelOutline: string;
}

const PALETTES: Record<Theme, Palette> = {
  dark: {
    background: "#1e1e28",
    node: "#9d8cff",
    nodeOrphan: "#6b6b78",
    nodeHighlight: "#ffffff",
    edge: "#4a4a58",
    label: "#e8e8f0",
    labelOutline: "#1e1e28",
  },
  light: {
    background: "#ffffff",
    node: "#7c6cf0",
    nodeOrphan: "#9a9aac",
    nodeHighlight: "#1c1c24",
    edge: "#c9c9d6",
    label: "#1c1c24",
    labelOutline: "#ffffff",
  },
};

interface StyleRule {
  selector: string;
  style: Record<string, string | number>;
}

function buildStyle(p: Palette): StyleRule[] {
  return [
    {
      selector: "node",
      style: {
        "background-color": p.node,
        label: "data(label)",
        color: p.label,
        "text-outline-color": p.labelOutline,
        "text-outline-width": 2,
        "font-size": 9,
        "text-valign": "bottom",
        "text-margin-y": 4,
        width: 24,
        height: 24,
      },
    },
    { selector: "node.orphan", style: { "background-color": p.nodeOrphan } },
    {
      selector: "node.highlighted",
      style: { "border-width": 3, "border-color": p.nodeHighlight },
    },
    {
      selector: "edge",
      style: {
        width: 1.5,
        "line-color": p.edge,
        "curve-style": "bezier",
      },
    },
    { selector: ".faded", style: { opacity: 0.15 } },
  ];
}

export default function GraphView({ data, theme, highlightId, onOpenNode }: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const openRef = useRef(onOpenNode);
  openRef.current = onOpenNode;

  // (Re)create the cytoscape instance; depends on theme so switching themes
  // while the graph is open re-styles it.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const cy = cytoscape({
      container: el,
      style: buildStyle(PALETTES[theme]) as never,
      wheelSensitivity: 0.25,
      minZoom: 0.05,
      maxZoom: 4,
    });
    cy.on("tap", "node", (evt) => {
      openRef.current(evt.target.id());
    });
    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, [theme]);

  // Rebuild elements + layout when the data (or theme) changes.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.elements().remove();
    cy.add([
      ...data.nodes.map((n) => ({
        group: "nodes" as const,
        data: {
          id: n.id,
          label: n.label,
          degree: n.degree,
          classes: n.orphan ? "orphan" : "",
        },
      })),
      ...data.edges.map((e) => ({
        group: "edges" as const,
        data: { id: e.id, source: e.source, target: e.target },
      })),
    ]);
    // Size nodes by connection count (programmatic, avoids function styles).
    cy.nodes().forEach((n) => {
      const degree = (n.data("degree") as number) ?? 0;
      const size = 14 + Math.min(degree, 12) * 3;
      n.style({ width: size, height: size });
    });
    if (data.nodes.length > 0) {
      cy.layout({
        name: "cose",
        animate: false,
        nodeRepulsion: 20000,
        idealEdgeLength: 90,
        padding: 40,
      }).run();
      cy.fit(undefined, 30);
    }
  }, [data, theme]);

  // Highlight the focused node and fade the rest.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.nodes().removeClass("highlighted faded");
    cy.edges().removeClass("faded");
    if (highlightId) {
      const node = cy.getElementById(highlightId);
      if (node.nonempty()) {
        node.addClass("highlighted");
        const neighborhood = node.closedNeighborhood();
        cy.elements().subtract(neighborhood).addClass("faded");
      }
    }
  }, [highlightId, data, theme]);

  return (
    <div
      ref={containerRef}
      className="h-full w-full"
      style={{ background: PALETTES[theme].background }}
      data-graph-view
    />
  );
}
