// Turning strokes into canvas paths. Pen strokes are shaped with perfect-freehand
// (pressure-sensitive outlines); shapes are uniform polylines. Paths are cached
// per stroke object, so redraws are cheap.

import { getStroke, type StrokeOptions } from 'perfect-freehand';
import type { PageColor, PenStyle, Stroke } from './model';

interface StyleDef {
  opts: StrokeOptions;
  alpha: number;
}

// Pen input is already filtered (see smooth.ts), so no extra "streamline" lag is
// added here. Widths react gently to pressure, like OneNote's pens; a mouse or finger
// draws an even line.
const STYLES: Record<PenStyle, StyleDef> = {
  ballpoint: { opts: { thinning: 0.25, smoothing: 0.5, streamline: 0 }, alpha: 1 },
  fountain: { opts: { thinning: 0.6, smoothing: 0.5, streamline: 0, start: { taper: 2 }, end: { taper: 3 } }, alpha: 1 },
  pencil: { opts: { thinning: 0.12, smoothing: 0.5, streamline: 0 }, alpha: 0.82 },
  highlighter: { opts: { thinning: 0, smoothing: 0.5, streamline: 0 }, alpha: 0.36 },
};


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
    out[j] = [pts[i], pts[i + 1], pressure ? Math.max(0.05, pts[i + 2]) : 0.5];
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

export function buildPath(s: Pick<Stroke, 'style' | 'width' | 'shape' | 'pressure'> & { pts: Float32Array | number[] }): Path2D {
  if (s.shape) return polyline(s.pts);
  const def = STYLES[s.style];
  // `last: true` while drawing too: the live stroke is identical to the finished one
  const outline = getStroke(toInput(s.pts, s.pressure), { ...def.opts, size: s.width, simulatePressure: false, last: true });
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

export const PAGE_COLORS: Record<PageColor, string> = {
  white: '#ffffff',
  cream: '#fbf6e9',
  dark: '#25282d',
  black: '#000000',
};

export function isDarkPage(page: PageColor) {
  return page === 'dark' || page === 'black';
}

function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16) || 0;
  const r = ((n >> 16) & 255) / 255,
    g = ((n >> 8) & 255) / 255,
    b = (n & 255) / 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const brightCache = new Map<string, string>();

/**
 * On dark or black paper, ink is shown bright (like OneNote): dark colours keep
 * their hue but get light, black becomes white. Light colours stay as they are.
 */
export function displayColor(color: string, page: PageColor) {
  if (!isDarkPage(page)) return color;
  let c = brightCache.get(color);
  if (!c) {
    const [h, sat, l] = hexToHsl(color);
    const L = 0.64;
    c = l >= L ? color : hslToHex(h, Math.min(1, sat * 1.05), L + (L - l) * 0.5);
    brightCache.set(color, c);
  }
  return c;
}

/**
 * How highlighter strokes are blended with the page: like a real highlighter pen the colour
 * darkens the paper but never covers the words (multiply); on dark paper it lightens instead.
 */
export function highlightBlend(page: PageColor): GlobalCompositeOperation {
  return isDarkPage(page) ? 'screen' : 'multiply';
}

export const DEFAULT_HIGHLIGHT_OPACITY = 0.4;

export function drawPath(
  ctx: CanvasRenderingContext2D,
  path: Path2D,
  s: Pick<Stroke, 'style' | 'width' | 'shape' | 'color'> & { alpha?: number },
  page: PageColor,
) {
  const color = displayColor(s.color, page);
  ctx.globalAlpha = s.alpha ?? (s.style === 'highlighter' ? DEFAULT_HIGHLIGHT_OPACITY : STYLES[s.style].alpha);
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
