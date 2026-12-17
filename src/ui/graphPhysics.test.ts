import { describe, expect, it } from "vitest";
import {
  buildSprings,
  stepPhysics,
  type PhysicsParticle,
  type PhysicsSpring,
} from "./graphPhysics.js";

function particle(x: number, y = 0, pinned = false): PhysicsParticle {
  return { x, y, vx: 0, vy: 0, pinned };
}

describe("buildSprings", () => {
  it("captures current edge distances as rest lengths and skips dangling edges", () => {
    const nodes = new Map([
      ["a", { x: 0, y: 0 }],
      ["b", { x: 30, y: 40 }], // distance 50
      ["c", { x: 10, y: 0 }], // distance 10 -> clamped to minRest 40
    ]);
    const springs = buildSprings(nodes, [
      { id: "e1", source: "a", target: "b" },
      { id: "e2", source: "a", target: "c" },
      { id: "e3", source: "a", target: "missing" },
    ]);
    expect(springs).toEqual([
      { a: "a", b: "b", rest: 50 },
      { a: "a", b: "c", rest: 40 },
    ]);
  });

  it("uses fallbackRest for zero-length edges", () => {
    const nodes = new Map([
      ["a", { x: 5, y: 5 }],
      ["b", { x: 5, y: 5 }],
    ]);
    expect(buildSprings(nodes, [{ id: "e", source: "a", target: "b" }])).toEqual([
      { a: "a", b: "b", rest: 90 },
    ]);
  });
});

describe("stepPhysics", () => {
  function run(
    particles: Map<string, PhysicsParticle>,
    springs: PhysicsSpring[],
    frames: number,
    dt = 1 / 60,
  ): number {
    let last = 0;
    for (let i = 0; i < frames; i++) last = stepPhysics(particles, springs, dt);
    return last;
  }

  it("does not move particles that are already at rest length", () => {
    const particles = new Map([
      ["a", particle(0, 0, true)],
      ["b", particle(100, 0)],
    ]);
    const springs = [{ a: "a", b: "b", rest: 100 }];
    run(particles, springs, 30);
    expect(particles.get("b")!.x).toBeCloseTo(100, 6);
    expect(particles.get("b")!.y).toBeCloseTo(0, 6);
  });

  it("pulls a connected neighbour toward a dragged pinned node when stretched", () => {
    const particles = new Map([
      ["a", particle(-80, 0, true)],
      ["b", particle(100, 0)],
    ]);
    const springs = [{ a: "a", b: "b", rest: 100 }];
    const peak = run(particles, springs, 12);
    expect(peak).toBeGreaterThan(0);
    // Neighbour moved left (toward the pinned node) and did not move itself.
    expect(particles.get("b")!.x).toBeLessThan(100);
    expect(particles.get("b")!.x).toBeGreaterThan(-80);
    expect(particles.get("a")!.x).toBe(-80);
  });

  it("pushes a connected neighbour away when the spring is compressed", () => {
    const particles = new Map([
      ["a", particle(60, 0, true)],
      ["b", particle(100, 0)],
    ]);
    const springs = [{ a: "a", b: "b", rest: 100 }];
    run(particles, springs, 12);
    expect(particles.get("b")!.x).toBeGreaterThan(100);
  });

  it("damps velocities and settles over time", () => {
    const particles = new Map([
      ["a", particle(-80, 0, true)],
      ["b", particle(100, 0)],
    ]);
    const springs = [{ a: "a", b: "b", rest: 100 }];
    run(particles, springs, 30);
    const b = particles.get("b")!;
    const speedEarly = Math.hypot(b.vx, b.vy);
    expect(speedEarly).toBeGreaterThan(0);
    const late = run(particles, springs, 600);
    expect(late).toBeGreaterThanOrEqual(0);
    expect(Math.abs(particles.get("b")!.vx)).toBeLessThan(1);
  });

  it("propagates motion along a chain of connected nodes", () => {
    // a (pinned) was dragged away from its rest position; b and c follow.
    const particles = new Map([
      ["a", particle(-100, 0, true)],
      ["b", particle(100, 0)],
      ["c", particle(200, 0)],
    ]);
    const springs = [
      { a: "a", b: "b", rest: 100 },
      { a: "b", b: "c", rest: 100 },
    ];
    run(particles, springs, 20);
    expect(particles.get("b")!.x).toBeLessThan(100);
    // c follows b once the b-c spring stretches.
    expect(particles.get("c")!.x).toBeLessThan(200);
  });

  it("handles 2D diagonal springs without changing y for collinear motion", () => {
    const particles = new Map([
      ["a", particle(0, 0, true)],
      ["b", particle(30, 40)],
    ]);
    const springs = [{ a: "a", b: "b", rest: 10 }];
    run(particles, springs, 10);
    // Pulled along the diagonal toward the pinned origin.
    expect(particles.get("b")!.x).toBeLessThan(30);
    expect(particles.get("b")!.y).toBeLessThan(40);
  });

  it("clamps extreme dt and velocity for stability", () => {
    const particles = new Map([
      ["a", particle(-500, 0, true)],
      ["b", particle(0, 0)],
    ]);
    const springs = [{ a: "a", b: "b", rest: 100 }];
    stepPhysics(particles, springs, 10, { maxSpeed: 200 });
    const b = particles.get("b")!;
    expect(Math.hypot(b.vx, b.vy)).toBeLessThanOrEqual(200.0001);
    // dt clamped to 1/30 => max movement 200/30 px in one step.
    expect(Math.abs(b.x)).toBeLessThanOrEqual(200 / 30 + 0.001);
  });
});
