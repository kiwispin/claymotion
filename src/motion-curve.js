// Curved motion between frames, matching StickMotion/SketchMotion:
// between p1 and p2, a cubic Catmull-Rom spline written as a Bezier curve.
// It passes through every frame's point so jumps play as arcs instead of zig-zags.
export function curvePoint(p0, p1, p2, p3, t) {
  const along = (a, b, c, d) => {
    const c1 = b + (c - a) / 6;
    const c2 = c - (d - b) / 6;
    const u = 1 - t;
    return u * u * u * b + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * c;
  };
  return {
    x: along(p0.x, p1.x, p2.x, p3.x),
    y: along(p0.y, p1.y, p2.y, p3.y)
  };
}

export const EASES = ['even', 'in', 'out', 'inout'];

export function easeProgress(ease, t) {
  const k = Math.max(0, Math.min(1, Number(t) || 0));
  if (ease === 'in') return k * k;
  if (ease === 'out') return 1 - (1 - k) * (1 - k);
  if (ease === 'inout') return k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
  return k;
}
