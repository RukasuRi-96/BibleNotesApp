// Data model of a note page.

export type PenStyle = 'ballpoint' | 'fountain' | 'pencil' | 'highlighter';

export interface BBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Stroke {
  id: number;
  style: PenStyle;
  /** #rrggbb */
  color: string;
  /** nominal width in page units (CSS px at 100 % zoom) */
  width: number;
  /** uniform-width polyline (shapes, straight lines) instead of a pressure-shaped pen stroke */
  shape: boolean;
  /** points carry real pen pressure (otherwise pressure is simulated from speed) */
  pressure: boolean;
  /** packed x, y, pressure triplets */
  pts: Float32Array;
  /** opacity 0..1 (highlighters); undefined = the style's default */
  alpha?: number;
  bbox: BBox;
}

export interface VerseMeta {
  /** display reference, e.g. "John 3:16–17" */
  ref: string;
  /** module abbreviation, e.g. "KJV" */
  version: string;
  /** module / source id */
  source: string;
  book: number;
  chapter: number;
  verses: number[];
}

export interface TextItem {
  id: string;
  type: 'text';
  x: number;
  y: number;
  w: number;
  /** measured height (kept for hit testing; the DOM decides the real height) */
  h: number;
  html: string;
  verse?: VerseMeta;
  /** verse blocks: shrunk to a few lines, or closed (only the reference shows); open when absent */
  fold?: 'short' | 'closed';
  /** verse blocks: each verse starts on a new line (otherwise the verses run on as a paragraph) */
  lines?: true;
}

export interface ImageItem {
  id: string;
  type: 'image';
  x: number;
  y: number;
  w: number;
  h: number;
  asset: string;
}

export type Item = TextItem | ImageItem;

export interface Asset {
  id: string;
  mime: string;
  data: Uint8Array;
}

export type PageBackground = 'plain' | 'ruled' | 'grid' | 'dots';
export type PageColor = 'white' | 'cream' | 'dark' | 'black';

export interface ViewState {
  x: number;
  y: number;
  zoom: number;
}

export interface NoteDoc {
  title: string;
  created: number;
  modified: number;
  background: PageBackground;
  pageColor: PageColor;
  strokes: Stroke[];
  items: Item[];
  assets: Map<string, Asset>;
  view: ViewState;
}

export function newDoc(title: string, background: PageBackground = 'ruled', pageColor: PageColor = 'white'): NoteDoc {
  const now = Date.now();
  return {
    title,
    created: now,
    modified: now,
    background,
    pageColor,
    strokes: [],
    items: [],
    assets: new Map(),
    view: { x: 0, y: 0, zoom: 1 },
  };
}

let strokeCounter = 1;
export function nextStrokeId() {
  return strokeCounter++;
}

export function newId(prefix = 'i'): string {
  const r = crypto.getRandomValues(new Uint32Array(2));
  return `${prefix}${r[0].toString(36)}${r[1].toString(36)}`;
}

export function computeBBox(pts: Float32Array, pad = 0): BBox {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const x = pts[i],
      y = pts[i + 1];
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  if (x0 === Infinity) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

export function makeStroke(p: Omit<Stroke, 'id' | 'bbox'> & { id?: number }): Stroke {
  return { ...p, id: p.id ?? nextStrokeId(), bbox: computeBBox(p.pts, p.width) };
}
