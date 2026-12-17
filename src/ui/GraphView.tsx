/**
 * Knowledge-graph visualization built on Cytoscape.js.
 *
 * Lazy-loaded (default export) so the cytoscape bundle is only fetched when
 * the graph is first opened. Nodes are notes (sized by connection count),
 * edges are resolved wikilinks. Clicking a node opens the note.
 */

import { useEffect, useRef } from "react";
import cytoscape, { type Core, type EdgeSingular, type NodeSingular } from "cytoscape";
import type { GraphData } from "../core/graph.js";
import type { Theme } from "../state/store.js";
import {
  buildSprings,
  stepPhysics,
  type PhysicsParticle,
  type PhysicsSpring,
} from "./graphPhysics.js";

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

interface DragPhysicsController {
  /** Stops any running simulation (call before removing elements). */
  reset(): void;
  destroy(): void;
}

/**
 * Attaches spring-damper drag physics: the dragged node is pinned to the
 * pointer (cytoscape moves it) while its local neighbourhood (two hops,
 * capped for large hubs) follows smoothly via the physics loop, then settles
 * after release.
 */
function attachDragPhysics(cy: Core): DragPhysicsController {
  let activeId: string | null = null;
  let pinnedId: string | null = null;
  let raf = 0;
  let lastTs = 0;
  let settleUntil = 0;
  let particles = new Map<string, PhysicsParticle>();
  let springs: PhysicsSpring[] = [];

  const stopLoop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    lastTs = 0;
  };

  const reset = () => {
    stopLoop();
    activeId = null;
    pinnedId = null;
    settleUntil = 0;
    particles = new Map();
    springs = [];
  };

  const collectLocalIds = (root: NodeSingular): Set<string> => {
    const direct = new Set<string>([root.id()]);
    for (const n of root.neighborhood().nodes()) direct.add(n.id());

    const local = new Set<string>(direct);
    let frontier = [...direct];
    for (let depth = 0; depth < 2; depth++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const neighbor of cy.getElementById(id).neighborhood().nodes()) {
          const nid = neighbor.id();
          if (!local.has(nid)) {
            local.add(nid);
            next.push(nid);
          }
        }
      }
      frontier = next;
    }
    // Avoid running full-graph physics on dense hub nodes.
    return local.size > 150 ? direct : local;
  };

  const beginInteraction = (root: NodeSingular) => {
    reset();
    activeId = root.id();
    pinnedId = activeId;
    const ids = collectLocalIds(root);
    const positions = new Map<string, { x: number; y: number }>();
    for (const id of ids) {
      const node = cy.getElementById(id);
      if (node.empty()) continue;
      const pos = node.position();
      positions.set(id, { x: pos.x, y: pos.y });
      particles.set(id, {
        x: pos.x,
        y: pos.y,
        vx: 0,
        vy: 0,
        pinned: id === pinnedId,
      });
    }
    const edges = cy
      .edges()
      .toArray()
      .map((e) => e as EdgeSingular)
      .filter((e) => ids.has(e.source().id()) && ids.has(e.target().id()))
      .map((e) => ({ id: e.id(), source: e.source().id(), target: e.target().id() }));
    springs = buildSprings(positions, edges);
  };

  const tick = (now: number) => {
    raf = 0;
    if (activeId === null || cy.getElementById(activeId).empty()) {
      reset();
      return;
    }
    const dt = lastTs ? Math.min(0.033, (now - lastTs) / 1000) : 1 / 60;
    lastTs = now;

    // Read the pointer-driven position of the dragged node each frame.
    if (pinnedId !== null) {
      const dragged = cy.getElementById(pinnedId);
      const p = particles.get(pinnedId);
      if (!dragged.empty() && p) {
        const pos = dragged.position();
        p.x = pos.x;
        p.y = pos.y;
      }
    }

    const peak = stepPhysics(particles, springs, dt);

    cy.batch(() => {
      for (const [id, p] of particles) {
        if (id === pinnedId) continue;
        const node = cy.getElementById(id);
        if (!node.empty()) node.position({ x: p.x, y: p.y });
      }
    });

    if (pinnedId !== null) {
      raf = requestAnimationFrame(tick);
    } else if (now < settleUntil && peak > 1) {
      raf = requestAnimationFrame(tick);
    } else {
      reset();
      lastTs = 0;
    }
  };

  const startLoop = () => {
    if (raf || activeId === null) return;
    lastTs = 0;
    raf = requestAnimationFrame(tick);
  };

  const onGrab = (evt: cytoscape.EventObject) => {
    beginInteraction(evt.target as NodeSingular);
    startLoop();
  };

  const onDrag = (evt: cytoscape.EventObject) => {
    const node = evt.target as NodeSingular;
    if (activeId !== node.id()) beginInteraction(node);
    const p = particles.get(node.id());
    if (p) {
      const pos = node.position();
      p.x = pos.x;
      p.y = pos.y;
    }
    startLoop();
  };

  const onFree = (evt: cytoscape.EventObject) => {
    const node = evt.target as NodeSingular;
    if (activeId !== node.id()) return;
    const p = particles.get(node.id());
    if (p) {
      p.pinned = false;
      const pos = node.position();
      p.x = pos.x;
      p.y = pos.y;
    }
    pinnedId = null;
    settleUntil = performance.now() + 900;
    startLoop();
  };

  cy.on("grab", "node", onGrab);
  cy.on("drag", "node", onDrag);
  cy.on("free", "node", onFree);

  return {
    reset,
    destroy: () => {
      reset();
      cy.removeListener("grab", "node", onGrab);
      cy.removeListener("drag", "node", onDrag);
      cy.removeListener("free", "node", onFree);
    },
  };
}

export default function GraphView({ data, theme, highlightId, onOpenNode }: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const physicsRef = useRef<DragPhysicsController | null>(null);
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
    const physics = attachDragPhysics(cy);
    physicsRef.current = physics;
    cyRef.current = cy;
    return () => {
      physics.destroy();
      physicsRef.current = null;
      cy.destroy();
      cyRef.current = null;
    };
  }, [theme]);

  // Rebuild elements + layout when the data (or theme) changes.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    physicsRef.current?.reset();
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
