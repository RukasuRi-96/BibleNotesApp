import type { BBox, Item } from './model';

export function intersects(a: BBox, b: BBox) {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;
}

export function union(a: BBox | null, b: BBox): BBox {
  if (!a) return { ...b };
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

export function itemBBox(it: Item): BBox {
  return { x0: it.x, y0: it.y, x1: it.x + it.w, y1: it.y + Math.max(it.h, 20) };
}

export function contains(b: BBox, x: number, y: number, pad = 0) {
  return x >= b.x0 - pad && x <= b.x1 + pad && y >= b.y0 - pad && y <= b.y1 + pad;
}

/** squared distance from point p to segment ab */
export function distSqToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax,
    dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len > 0 ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * dx - px,
    cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

/** squared distance between segments ab and cd */
export function segSegDistSq(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  return Math.min(
    distSqToSegment(ax, ay, cx, cy, dx, dy),
    distSqToSegment(bx, by, cx, cy, dx, dy),
    distSqToSegment(cx, cy, ax, ay, bx, by),
    distSqToSegment(dx, dy, ax, ay, bx, by),
  );
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** even-odd point in polygon; poly is packed x,y pairs */
export function pointInPolygon(x: number, y: number, poly: number[]) {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[2 * i],
      yi = poly[2 * i + 1],
      xj = poly[2 * j],
      yj = poly[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Densify a polyline so no segment is longer than `step` (keeps erasing precise on shapes). */
export function densify(points: number[], step: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < points.length; i += 3) {
    if (i > 0) {
      const ax = points[i - 3],
        ay = points[i - 2],
        bx = points[i],
        by = points[i + 1];
      const d = Math.hypot(bx - ax, by - ay);
      const n = Math.floor(d / step);
      for (let k = 1; k < n; k++) {
        const t = k / n;
        out.push(ax + (bx - ax) * t, ay + (by - ay) * t, points[i + 2]);
      }
    }
    out.push(points[i], points[i + 1], points[i + 2]);
  }
  return out;
}
