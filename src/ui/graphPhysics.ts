/**
 * Tiny spring/damper physics used while dragging nodes in the knowledge graph.
 *
 * Cytoscape already animates the dragged node under the pointer. This helper
 * moves the other nodes so the graph reacts like a real force layout: edges
 * keep their rest length, so dragging a node pulls/pushes connected nodes,
 * which in turn drag along their neighbours. Pure functions — unit-tested.
 */

export interface PhysicsParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Pinned particles (the node being dragged) are moved by the pointer only. */
  pinned?: boolean;
}

export interface PhysicsSpring {
  a: string;
  b: string;
  /** Rest length captured when the interaction started. */
  rest: number;
}

export interface PhysicsOptions {
  /** Spring stiffness (1/s²). */
  stiffness?: number;
  /** Velocity damping (1/s). */
  damping?: number;
  /** Velocity clamp in px/s. */
  maxSpeed?: number;
}

const DEFAULTS: Required<PhysicsOptions> = {
  stiffness: 26,
  damping: 7,
  maxSpeed: 900,
};

/** Builds springs from edges using the current positions as rest lengths. */
export function buildSprings(
  nodes: Map<string, { x: number; y: number }>,
  edges: { id: string; source: string; target: string }[],
  minRest = 40,
  fallbackRest = 90,
): PhysicsSpring[] {
  const springs: PhysicsSpring[] = [];
  for (const edge of edges) {
    const a = nodes.get(edge.source);
    const b = nodes.get(edge.target);
    if (!a || !b) continue;
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    springs.push({
      a: edge.source,
      b: edge.target,
      rest: distance > 0.001 ? Math.max(minRest, distance) : fallbackRest,
    });
  }
  return springs;
}

/**
 * Advances the simulation by `dt` seconds. Returns the highest speed among
 * moving particles (useful to stop the animation loop once settled).
 */
export function stepPhysics(
  particles: Map<string, PhysicsParticle>,
  springs: PhysicsSpring[],
  dt: number,
  options: PhysicsOptions = {},
): number {
  const { stiffness, damping, maxSpeed } = { ...DEFAULTS, ...options };
  const clampedDt = Math.max(0, Math.min(dt, 1 / 30));
  if (clampedDt === 0) return 0;

  const ax = new Map<string, number>();
  const ay = new Map<string, number>();
  for (const id of particles.keys()) {
    ax.set(id, 0);
    ay.set(id, 0);
  }

  for (const spring of springs) {
    const a = particles.get(spring.a);
    const b = particles.get(spring.b);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 0.001) continue;
    const force = (distance - spring.rest) * stiffness;
    if (Math.abs(force) < 0.01) continue;
    const ux = dx / distance;
    const uy = dy / distance;
    // Stretched (distance > rest): pull together; compressed: push apart.
    if (!a.pinned) {
      ax.set(spring.a, (ax.get(spring.a) ?? 0) + force * ux);
      ay.set(spring.a, (ay.get(spring.a) ?? 0) + force * uy);
    }
    if (!b.pinned) {
      ax.set(spring.b, (ax.get(spring.b) ?? 0) - force * ux);
      ay.set(spring.b, (ay.get(spring.b) ?? 0) - force * uy);
    }
  }

  let maxObserved = 0;
  for (const [id, p] of particles) {
    if (p.pinned) {
      p.vx = 0;
      p.vy = 0;
      continue;
    }
    let vx = p.vx + ((ax.get(id) ?? 0) - damping * p.vx) * clampedDt;
    let vy = p.vy + ((ay.get(id) ?? 0) - damping * p.vy) * clampedDt;
    const speed = Math.hypot(vx, vy);
    if (speed > maxSpeed) {
      vx = (vx / speed) * maxSpeed;
      vy = (vy / speed) * maxSpeed;
    }
    p.vx = vx;
    p.vy = vy;
    p.x += vx * clampedDt;
    p.y += vy * clampedDt;
    const nextSpeed = Math.hypot(vx, vy);
    if (nextSpeed > maxObserved) maxObserved = nextSpeed;
  }
  return maxObserved;
}
