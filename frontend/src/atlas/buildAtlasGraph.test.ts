import { describe, expect, it } from "vitest";
import { createDemoBundle } from "../api/demoData";
import { buildAtlasGraph } from "./buildAtlasGraph";
import { describeArcPath, describeSweepChord, polarToCartesian } from "./geometry";

describe("Radial Atlas geometry & graph builder", () => {
  it("maps polar angle 0 directly to 12 o'clock", () => {
    const p = polarToCartesian(500, 500, 100, 0);
    expect(Math.round(p.x)).toBe(500);
    expect(Math.round(p.y)).toBe(400);
  });

  it("generates valid SVG path strings for chords and TTL arcs", () => {
    const dChord = describeSweepChord({ x: 300, y: 500 }, { x: 700, y: 500 }, 500, 500, 0.65);
    expect(dChord.startsWith("M ")).toBe(true);
    expect(dChord.includes(" C ")).toBe(true);

    const dArc = describeArcPath(100, 100, 24, 0, Math.PI);
    expect(dArc.startsWith("M ")).toBe(true);
    expect(dArc.includes(" A 24 24 ")).toBe(true);
  });

  it("builds clusters, clickable strips, conflict chords, and avatars across all 3 modes", () => {
    const bundle = createDemoBundle();
    for (const mode of ["modules", "agents", "contracts"] as const) {
      const graph = buildAtlasGraph(bundle, mode);
      expect(graph.clusters.length).toBeGreaterThan(0);
      if (mode === "agents") {
        expect(graph.avatars.length).toBe(0);
      } else {
        expect(graph.avatars.length).toBe(bundle.status.active_seats.length);
      }
      expect(graph.chords.some((c) => c.kind === "conflict")).toBe(true);
      expect(graph.counts.tasks).toBe(bundle.tasks.length);
      expect(graph.counts.conflicts).toBe(bundle.conflicts.length);
    }
  });
});
