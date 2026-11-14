// Turning strokes into canvas paths. Pen strokes are shaped with perfect-freehand
// (pressure-sensitive outlines); shapes are uniform polylines. Paths are cached
// per stroke object, so redraws are cheap.

import { getStroke, type StrokeOptions } from 'perfect-freehand';
import type { PageColor, PenStyle, Stroke } from './model';

interface StyleDef {
  opts: StrokeOptions;
  alpha: number;
}

const STYLES: Record<PenStyle, StyleDef> = {
  ballpoint: { opts: { thinning: 0.5, smoothing: 0.55, streamline: 0.38 }, alpha: 1 },
  fountain: {
    opts: { thinning: 0.8, smoothing: 0.6, streamline: 0.42, start: { taper: 4 }, end: { taper: 6 } },
    alpha: 1,
  },
  pencil: { opts: { thinning: 0.2, smoothing: 0.4, streamline: 0.3 }, alpha: 0.82 },
  highlighter: { opts: { thinning: 0, smoothing: 0.6, streamline: 0.5 }, alpha: 0.36 },
};

export function styleAlpha(style: PenStyle) {
  return STYLES[style].alpha;
}

const pathCache = new WeakMap<Stroke, Path2D>();

function outlineToPath(outline: number[][]): Path2D {
  const p = new Path2D();
  const n = outline.length;
  if (n < 2) return p;
  p.moveTo(outline[0][0], outline[0][1]);
  for (let i = 1; i < n; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % n];
    p.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  p.closePath();
  return p;
}

function toInput(pts: Float32Array | number[], pressure: boolean): number[][] {
  const out: number[][] = new Array(pts.length / 3);
  for (let i = 0, j = 0; i < pts.length; i += 3, j++) {
    out[j] = pressure ? [pts[i], pts[i + 1], Math.max(0.05, pts[i + 2])] : [pts[i], pts[i + 1]];
  }
  return out;
}

function polyline(pts: Float32Array | number[]): Path2D {
  const p = new Path2D();
  if (pts.length < 3) return p;
  p.moveTo(pts[0], pts[1]);
  if (pts.length === 3) p.lineTo(pts[0] + 0.01, pts[1]);
  for (let i = 3; i < pts.length; i += 3) p.lineTo(pts[i], pts[i + 1]);
  return p;
}

export function buildPath(
  s: Pick<Stroke, 'style' | 'width' | 'shape' | 'pressure'> & { pts: Float32Array | number[] },
  complete = true,
): Path2D {
  if (s.shape) return polyline(s.pts);
  const def = STYLES[s.style];
  const outline = getStroke(toInput(s.pts, s.pressure), {
    ...def.opts,
    size: s.width,
    simulatePressure: !s.pressure,
    last: complete,
  });
  return outlineToPath(outline);
}

export function strokePath(s: Stroke): Path2D {
  let p = pathCache.get(s);
  if (!p) {
    p = buildPath(s);
    pathCache.set(s, p);
  }
  return p;
}

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255,
    g = (n >> 8) & 255,
    b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** On a dark page, black ink is shown light so it stays readable. */
export function displayColor(color: string, page: PageColor) {
  if (page === 'dark' && luminance(color) < 0.22) return '#ececec';
  return color;
}

export function drawPath(
  ctx: CanvasRenderingContext2D,
  path: Path2D,
  s: Pick<Stroke, 'style' | 'width' | 'shape' | 'color'>,
  page: PageColor,
) {
  const color = displayColor(s.color, page);
  ctx.globalAlpha = STYLES[s.style].alpha;
  if (s.shape) {
    ctx.strokeStyle = color;
    ctx.lineWidth = s.width;
    ctx.lineCap = s.style === 'highlighter' ? 'butt' : 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(path);
  } else {
    ctx.fillStyle = color;
    ctx.fill(path);
  }
  ctx.globalAlpha = 1;
}

export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, page: PageColor) {
  drawPath(ctx, strokePath(s), s, page);
}
