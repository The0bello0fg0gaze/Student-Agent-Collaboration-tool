export interface Point {
  x: number;
  y: number;
}

/**
 * Convert polar coordinates (angle in radians, 0 = top / 12 o'clock, clockwise)
 * into SVG cartesian coordinates around (cx, cy).
 */
export function polarToCartesian(cx: number, cy: number, radius: number, angleRad: number): Point {
  return {
    x: cx + Math.sin(angleRad) * radius,
    y: cy - Math.cos(angleRad) * radius,
  };
}

/**
 * Build a circular arc SVG path for `<textPath>` curving cleanly around the Atlas.
 */
export function describeCirclePath(cx: number, cy: number, radius: number): string {
  return [
    `M ${cx}, ${cy - radius}`,
    `A ${radius},${radius} 0 1,1 ${cx}, ${cy + radius}`,
    `A ${radius},${radius} 0 1,1 ${cx}, ${cy - radius}`,
  ].join(" ");
}

/**
 * Build an arc path (for Redis seat TTL progress ring around floating agent avatars).
 */
export function describeArcPath(
  cx: number,
  cy: number,
  radius: number,
  startAngleRad: number,
  endAngleRad: number,
): string {
  const clampedSpan = Math.max(0.01, Math.min(Math.PI * 1.999, endAngleRad - startAngleRad));
  const start = polarToCartesian(cx, cy, radius, startAngleRad);
  const end = polarToCartesian(cx, cy, radius, startAngleRad + clampedSpan);
  const largeArc = clampedSpan > Math.PI ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/**
 * Build a graceful inward-sweeping quadratic/cubic Bezier chord connecting two radial hub nodes.
 * `curvature` (0.15..0.95) pulls the control points smoothly toward the center (cx, cy).
 */
export function describeSweepChord(
  a: Point,
  b: Point,
  cx: number,
  cy: number,
  curvature = 0.65,
): string {
  const pull = Math.max(0.15, Math.min(0.95, curvature));
  const c1x = a.x + (cx - a.x) * pull;
  const c1y = a.y + (cy - a.y) * pull;
  const c2x = b.x + (cx - b.x) * pull;
  const c2y = b.y + (cy - b.y) * pull;
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
}

/**
 * Return readable text rotation (degrees) and text-anchor for a radial label at `angleRad`.
 */
export function labelAlignment(angleRad: number): {
  anchor: "start" | "end" | "middle";
  dx: number;
} {
  const norm = ((angleRad % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  if (norm < 0.2 || norm > Math.PI * 2 - 0.2 || Math.abs(norm - Math.PI) < 0.2) {
    return { anchor: "middle", dx: 0 };
  }
  if (norm < Math.PI) {
    return { anchor: "start", dx: 8 };
  }
  return { anchor: "end", dx: -8 };
}
