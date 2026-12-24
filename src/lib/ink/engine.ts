// The note canvas engine: pen input, rendering, tools, selection, zoom and undo.
//
// Layers inside the viewport element (bottom to top):
//   background pattern (CSS on the viewport)
//   world  – DOM layer with text boxes, verse blocks and pictures (rendered by Svelte)
//   static – canvas with all committed ink (redrawn only when something changes)
//   live   – canvas for the stroke being drawn, previews, eraser cursor, selection
//
// Battery: nothing is animated or polled. Work happens only in response to input,
// coalesced to at most one redraw per display frame.

import { buildPath, DEFAULT_HIGHLIGHT_OPACITY, displayColor, drawPath, drawStroke, highlightBlend, isDarkPage, PAGE_COLORS } from './render';
import { InkFilter, SMOOTHING } from './smooth';
import { contains, densify, distSqToSegment, intersects, itemBBox, pointInPolygon, segSegDistSq, union } from './geometry';
import {
  computeBBox,
  makeStroke,
  newId,
  type BBox,
  type Item,
  type NoteDoc,
  type PenStyle,
  type Stroke,
  type TextItem,
  type ViewState,
} from './model';

interface InkPresenterLike {
  updateInkTrailStartPoint(event: PointerEvent, style: { color: string; diameter: number }): void;
}

export type ToolKind = 'pen' | 'highlighter' | 'eraser' | 'lasso' | 'text' | 'shape' | 'pan';
export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle';

export interface PenSettings {
  style: PenStyle;
  color: string;
  width: number;
  /** highlighters: colour strength 0..1 */
  opacity?: number;
}

export interface ToolState {
  kind: ToolKind;
  pen: PenSettings;
  highlighter: PenSettings;
  shape: ShapeKind;
  eraserMode: 'stroke' | 'point';
  eraserSize: number;
  fingerDraws: boolean;
  barrelButton: 'lasso' | 'eraser' | 'none';
  /** Settings → Ink smoothing: 0 off, 1 light, 2 strong */
  smoothing: 0 | 1 | 2;
}

export interface SelectionInfo {
  /** screen rect relative to the viewport */
  rect: { left: number; top: number; width: number; height: number };
  strokes: number;
  items: number;
  textItem?: TextItem;
}

export interface EngineCallbacks {
  /** document content changed (strokes or items) – used for autosave */
  onChange(): void;
  /** items array replaced – re-render the DOM layer */
  onItems(items: Item[]): void;
  /** `byUser` is false when the view changed because a note was loaded */
  onView(view: ViewState, byUser: boolean): void;
  onSelection(sel: SelectionInfo | null): void;
  onHistory(canUndo: boolean, canRedo: boolean): void;
  /** ask the DOM layer to focus a text box for typing */
  focusText(id: string, atEnd?: boolean): void;
  /** user tapped the reference header of a verse block (or chose "open in Bible") */
  openVerse?(item: TextItem): void;
  /** touch-and-hold (or right-click) on empty paper: show the Paste menu at this point */
  onContextMenu?(at: { left: number; top: number; x: number; y: number }): void;
}

interface Snapshot {
  strokes: Stroke[];
  items: Item[];
}

type Gesture =
  | {
      kind: 'draw';
      id: number;
      /** filtered points: x, y, pressure (page units) */
      pts: number[];
      filter: InkFilter;
      /** timestamp of the last pen sample used (raw and normal move events carry the same samples) */
      lastT: number;
      /** device-pixel box of the ink drawn so far on the live layer */
      box: BBox | null;
      /** number of point values already included in `box` */
      boxN: number;
      /** the newest raw pen position (x, y, pressure): the ink always reaches all the way to the pen */
      tail: number[] | null;
      /** new samples not drawn yet */
      dirty: boolean;
      style: PenStyle;
      color: string;
      width: number;
      /** highlighter strength */
      alpha?: number;
      pressure: boolean;
      touch: boolean;
    }
  | { kind: 'shape'; id: number; x0: number; y0: number; x1: number; y1: number }
  | { kind: 'erase'; id: number; lx: number; ly: number; before: Snapshot; changed: boolean }
  | { kind: 'lasso'; id: number; poly: number[]; item?: string }
  | { kind: 'move'; id: number; sx: number; sy: number; dx: number; dy: number; moved: boolean }
  | { kind: 'width'; id: number; item: string; sx: number; w0: number; w: number }
  | { kind: 'scale'; id: number; ax: number; ay: number; bx: number; by: number; f: number }
  | { kind: 'pan'; id: number; sx: number; sy: number; vx: number; vy: number; t0?: number; moved?: boolean; touch?: boolean }
  | null;

interface Selection {
  strokes: Set<number>;
  items: Set<string>;
  bbox: BBox;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const HANDLE = 14; // screen px
const HANDLE_TOUCH = 30; // the resize handle's reach for a finger

let clipboard: { strokes: Stroke[]; items: Item[] } | null = null;

const isVerse = (it: Item) => it.type === 'text' && !!it.verse;

export class InkEngine {
  private doc!: NoteDoc;
  private strokes: Stroke[] = [];
  private items: Item[] = [];
  private view: ViewState = { x: 0, y: 0, zoom: 1 };
  private dpr = 1;
  private w = 0;
  private h = 0;
  private sctx: CanvasRenderingContext2D;
  private lctx: CanvasRenderingContext2D;
  /**
   * Highlighter strokes live on their own layer under the ink, blended with the page like a
   * real highlighter (multiply on light paper, screen on dark paper), so the words underneath
   * stay readable.
   */
  private hlCanvas: HTMLCanvasElement;
  private hctx: CanvasRenderingContext2D;
  private undoStack: { before: Snapshot; after: Snapshot }[] = [];
  private redoStack: { before: Snapshot; after: Snapshot }[] = [];
  private gesture: Gesture = null;
  private touches = new Map<number, { x: number; y: number }>();
  private pinch: { dist: number; cx: number; cy: number; zoom: number; px: number; py: number } | null = null;
  private penNear = 0; // timestamp of last pen activity (palm rejection)
  private sel: Selection | null = null;
  private staticDirty = true;
  private liveDirty = true;
  private raf = 0;
  private hover: { x: number; y: number } | null = null;
  private spaceDown = false;
  private textEditBefore: { id: string; before: Snapshot } | null = null;
  private lastTap: { x: number; y: number } | null = null;
  /** "Insert into note": the next tap on the page chooses where the verse goes */
  private placing: ((p: { x: number; y: number } | null) => void) | null = null;
  private lastInsert: { id: string; at: number } | null = null;
  private pendingText: { id: number; x: number; y: number; sx: number; sy: number } | null = null;
  private lastInput = 0;
  private holdTimer = 0;
  private lastPointerType = '';
  /** extra area (CSS px) rendered around the viewport, so panning can just slide the picture */
  private margin = 0;
  /** the view the static (ink) layer was last rendered for */
  private rv: ViewState = { x: 0, y: 0, zoom: 1 };
  private settleTimer = 0;
  /** page lines / dots: a separate layer that only slides (no repaint) while panning */
  private bg: HTMLDivElement;
  private liveHasContent = false;
  private bgKey = '';
  /** Windows/Edge "delegated ink trail": the OS draws the newest bit of ink right at the pen tip */
  private inkPresenter: InkPresenterLike | null = null;
  private ro: ResizeObserver;
  private disposers: (() => void)[] = [];
  tool: ToolState;

  constructor(
    private viewport: HTMLElement,
    private staticCanvas: HTMLCanvasElement,
    private liveCanvas: HTMLCanvasElement,
    private world: HTMLElement,
    private cb: EngineCallbacks,
    tool: ToolState,
  ) {
    this.tool = tool;
    this.sctx = staticCanvas.getContext('2d', { alpha: true })!;
    // low-latency canvas for the stroke in progress
    this.lctx = (liveCanvas.getContext('2d', { alpha: true, desynchronized: true } as CanvasRenderingContext2DSettings) ??
      liveCanvas.getContext('2d'))!;
    const nav = navigator as Navigator & { ink?: { requestPresenter(o: { presentationArea: Element }): Promise<InkPresenterLike> } };
    nav.ink
      ?.requestPresenter({ presentationArea: viewport })
      .then((p) => (this.inkPresenter = p))
      .catch(() => {});
    this.bg = document.createElement('div');
    this.bg.className = 'page-lines';
    Object.assign(this.bg.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none', willChange: 'transform', transformOrigin: '0 0' });
    viewport.prepend(this.bg);
    Object.assign(staticCanvas.style, { willChange: 'transform', transformOrigin: '0 0' });
    this.hlCanvas = document.createElement('canvas');
    this.hlCanvas.className = 'hl-ink';
    Object.assign(this.hlCanvas.style, { position: 'absolute', pointerEvents: 'none', willChange: 'transform', transformOrigin: '0 0', display: 'none' });
    staticCanvas.before(this.hlCanvas);
    this.hctx = this.hlCanvas.getContext('2d', { alpha: true })!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(viewport);
    const on = <K extends keyof HTMLElementEventMap>(t: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      viewport.addEventListener(t, f as EventListener, o);
      this.disposers.push(() => viewport.removeEventListener(t, f as EventListener, o));
    };
    on('pointerdown', (e) => this.onDown(e));
    // pointerrawupdate delivers pen samples as soon as they arrive (not once per frame);
    // ink is drawn right away from them, which removes up to a frame of lag
    if ('onpointerrawupdate' in window) on('pointerrawupdate' as 'pointermove', (e) => this.onRaw(e));
    on('pointermove', (e) => this.onMove(e));
    on('pointerup', (e) => this.onUp(e));
    on('pointercancel', (e) => this.onUp(e, true));
    on('pointerleave', () => {
      this.hover = null;
      this.liveDirty = true;
      this.schedule();
    });
    on('wheel', (e) => this.onWheel(e), { passive: false });
    on('dblclick', (e) => this.onDblClick(e));
    on('contextmenu', (e) => {
      e.preventDefault();
      // mouse right-click; touch uses its own touch-and-hold timer, the pen is left alone while writing
      if (this.lastPointerType !== 'mouse' || (e.target as HTMLElement).closest('.no-ink')) return;
      if (this.cancelPlacing()) return;
      const p = this.local(e);
      this.openContextMenu(p);
    });
    const kd = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isEditable(e.target)) this.spaceDown = true;
    };
    const ku = (e: KeyboardEvent) => {
      if (e.code === 'Space') this.spaceDown = false;
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    this.disposers.push(() => window.removeEventListener('keydown', kd), () => window.removeEventListener('keyup', ku));
    this.resize();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    for (const d of this.disposers) d();
  }

  // ------------------------------------------------------------------ document

  load(doc: NoteDoc) {
    this.cancelPlacing();
    this.commitTextEdit();
    this.doc = doc;
    this.strokes = doc.strokes;
    this.items = doc.items;
    this.view = { ...doc.view };
    this.undoStack = [];
    this.redoStack = [];
    this.sel = null;
    this.gesture = null;
    this.lastTap = null;
    this.cb.onItems(this.items);
    this.cb.onSelection(null);
    this.cb.onHistory(false, false);
    this.staticDirty = true; // a different note: draw its ink (not just slide the old picture)
    this.applyView(false);
  }

  /** current document state (for saving) */
  snapshotDoc(): NoteDoc {
    this.syncTextFromDom();
    return { ...this.doc, strokes: this.strokes, items: this.items, view: { ...this.view } };
  }

  get pageColor() {
    return this.doc?.pageColor ?? 'white';
  }

  setPageStyle(background: NoteDoc['background'], pageColor: NoteDoc['pageColor']) {
    this.doc.background = background;
    this.doc.pageColor = pageColor;
    this.staticDirty = true; // ink colours depend on the paper
    this.applyView();
    this.cb.onChange();
  }

  private snap(): Snapshot {
    return { strokes: this.strokes, items: this.items };
  }

  private restore(s: Snapshot) {
    const itemsChanged = s.items !== this.items;
    this.strokes = s.strokes;
    this.items = s.items;
    if (itemsChanged) this.cb.onItems(this.items);
    this.staticDirty = true;
    this.schedule();
  }

  /** record an undoable change */
  private commit(before: Snapshot, after: Snapshot) {
    if (before.strokes === after.strokes && before.items === after.items) return;
    this.undoStack.push({ before, after });
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
    this.restore(after);
    this.changed();
  }

  private changed() {
    this.doc.modified = Date.now();
    this.cb.onHistory(this.undoStack.length > 0, this.redoStack.length > 0);
    this.cb.onChange();
  }

  undo() {
    this.commitTextEdit();
    const e = this.undoStack.pop();
    if (!e) return;
    this.redoStack.push(e);
    this.clearSelection();
    this.restore(e.before);
    this.changed();
  }

  redo() {
    this.commitTextEdit();
    const e = this.redoStack.pop();
    if (!e) return;
    this.undoStack.push(e);
    this.clearSelection();
    this.restore(e.after);
    this.changed();
  }

  // ------------------------------------------------------------------ view

  private resize() {
    const r = this.viewport.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.w = Math.max(1, Math.round(r.width));
    this.h = Math.max(1, Math.round(r.height));
    this.margin = Math.round(Math.min(320, Math.max(160, Math.max(this.w, this.h) * 0.25)));
    const m = this.margin;
    const sc = this.staticCanvas;
    sc.width = Math.round((this.w + 2 * m) * this.dpr);
    sc.height = Math.round((this.h + 2 * m) * this.dpr);
    Object.assign(sc.style, { left: `${-m}px`, top: `${-m}px`, width: `${this.w + 2 * m}px`, height: `${this.h + 2 * m}px` });
    const hc = this.hlCanvas;
    hc.width = sc.width;
    hc.height = sc.height;
    Object.assign(hc.style, { left: sc.style.left, top: sc.style.top, width: sc.style.width, height: sc.style.height });
    const lc = this.liveCanvas;
    lc.width = Math.round(this.w * this.dpr);
    lc.height = Math.round(this.h * this.dpr);
    lc.style.width = `${this.w}px`;
    lc.style.height = `${this.h}px`;
    this.liveHasContent = true;
    this.applyBackground();
    this.staticDirty = this.liveDirty = true;
    this.schedule();
  }

  get viewState() {
    return { ...this.view };
  }

  private applyView(byUser = true) {
    const { x, y, zoom: z } = this.view;
    this.world.style.transform = `translate(${-x * z}px, ${-y * z}px) scale(${z})`;
    this.applyBackground();
    this.updateCursor();
    this.liveDirty = true;
    this.composeStatic();
    this.schedule();
    this.cb.onView({ ...this.view }, byUser);
    this.emitSelection();
  }

  private applyBackground() {
    if (!this.doc) return;
    const { x, y, zoom: z } = this.view;
    const bg = this.doc.background;
    const vp = this.viewport.style;
    const dark = isDarkPage(this.doc.pageColor);
    vp.setProperty('--page', PAGE_COLORS[this.doc.pageColor]);
    this.viewport.dataset.page = dark ? 'dark' : 'light';
    this.hlCanvas.style.mixBlendMode = highlightBlend(this.doc.pageColor);
    const b = this.bg.style;
    if (bg === 'plain') {
      b.backgroundImage = 'none';
      return;
    }
    const line = dark ? 'rgba(150,175,220,0.2)' : 'rgba(80,130,200,0.22)';
    const step = (bg === 'dots' ? 24 : 32) * z;
    const key = `${bg}|${dark}|${step.toFixed(3)}|${this.w}|${this.h}`;
    if (key !== this.bgKey) {
      // pattern and size change only when zooming, so moving the page never repaints it
      this.bgKey = key;
      b.backgroundImage =
        bg === 'ruled'
          ? `linear-gradient(to bottom, transparent calc(100% - 1px), ${line} calc(100% - 1px))`
          : bg === 'grid'
            ? `linear-gradient(to bottom, transparent calc(100% - 1px), ${line} calc(100% - 1px)), linear-gradient(to right, transparent calc(100% - 1px), ${line} calc(100% - 1px))`
            : `radial-gradient(circle at 1px 1px, ${line.replace('0.2)', '0.55)').replace('0.22)', '0.55)')} 1.2px, transparent 1.3px)`;
      b.backgroundSize = `${step}px ${step}px`;
      b.width = `${this.w + 2 * step}px`;
      b.height = `${this.h + 2 * step}px`;
    }
    const ox = (((-x * z) % step) + step) % step;
    const oy = (((-y * z) % step) + step) % step;
    b.transform = `translate(${ox - step}px, ${oy - step}px)`;
  }

  /**
   * Moving or zooming the page: slide/scale the already rendered ink with a CSS transform
   * (done by the graphics chip, nearly free) and redraw it sharp once the page stops.
   * Only when the movement goes past the pre-rendered margin is a redraw needed right away.
   */
  private composeStatic() {
    if (this.staticDirty) return;
    const { x, y, zoom: z } = this.view;
    const rv = this.rv;
    const s = z / rv.zoom;
    const m = this.margin;
    const covered =
      x >= rv.x - m / rv.zoom - 0.5 &&
      y >= rv.y - m / rv.zoom - 0.5 &&
      x + this.w / z <= rv.x + (this.w + m) / rv.zoom + 0.5 &&
      y + this.h / z <= rv.y + (this.h + m) / rv.zoom + 0.5;
    if (!covered || s < 0.5 || s > 2) {
      this.staticDirty = true;
      return;
    }
    // while moving, let the graphics chip slide the text layer too; it is re-rasterised sharp when the page stops
    this.world.style.willChange = 'transform';
    const tx = m * (1 - s) + z * (rv.x - x);
    const ty = m * (1 - s) + z * (rv.y - y);
    const t = tx === 0 && ty === 0 && s === 1 ? '' : `translate(${tx}px, ${ty}px) scale(${s})`;
    this.staticCanvas.style.transform = t;
    this.hlCanvas.style.transform = t;
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => {
      const v = this.view;
      if (v.x !== this.rv.x || v.y !== this.rv.y || v.zoom !== this.rv.zoom) {
        this.staticDirty = true;
        this.schedule();
      }
    }, 220);
  }

  private setView(v: ViewState) {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom));
    this.view = { x: Math.max(-60, v.x), y: Math.max(-60, v.y), zoom };
    this.applyView();
  }

  /** zoom keeping the page point under screen point (sx, sy) fixed */
  zoomAt(zoom: number, sx = this.w / 2, sy = this.h / 3) {
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    const px = this.view.x + sx / this.view.zoom;
    const py = this.view.y + sy / this.view.zoom;
    this.setView({ zoom: z, x: px - sx / z, y: py - sy / z });
  }

  /** restore a view (e.g. after reloading a note that changed on another device) */
  setViewState(v: ViewState) {
    this.setView(v);
  }

  /** back to the top-left of the page (Ctrl+Home) */
  scrollToTop() {
    this.setView({ ...this.view, x: 0, y: 0 });
  }

  zoomBy(f: number) {
    this.zoomAt(this.view.zoom * f);
  }

  scrollBy(dx: number, dy: number) {
    this.setView({ ...this.view, x: this.view.x + dx / this.view.zoom, y: this.view.y + dy / this.view.zoom });
  }

  screenToPage(sx: number, sy: number) {
    return { x: this.view.x + sx / this.view.zoom, y: this.view.y + sy / this.view.zoom };
  }

  pageToScreen(x: number, y: number) {
    return { x: (x - this.view.x) * this.view.zoom, y: (y - this.view.y) * this.view.zoom };
  }

  private local(e: { clientX: number; clientY: number }) {
    const r = this.viewport.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // ------------------------------------------------------------------ tools

  setTool(t: ToolState) {
    if (t.kind !== this.tool.kind) {
      if (t.kind !== 'lasso') this.clearSelection();
      if (t.kind !== 'text') {
        const a = document.activeElement as HTMLElement | null;
        if (a && this.world.contains(a)) a.blur();
        this.commitTextEdit();
      }
    }
    this.tool = t;
    this.viewport.dataset.tool = t.kind;
    this.updateCursor();
    this.liveDirty = true;
    this.schedule();
  }

  private cursorKey = '';

  /** OneNote-style cursor: a small dot in the pen's colour and size instead of a cross */
  private updateCursor() {
    const t = this.tool.kind;
    let css: string;
    if (t === 'pen' || t === 'highlighter' || t === 'shape') {
      const pen = t === 'highlighter' ? this.tool.highlighter : this.tool.pen;
      const color = displayColor(pen.color, this.pageColor);
      const z = this.view.zoom;
      const hl = t === 'highlighter';
      const w = hl ? Math.max(4, Math.min(14, pen.width * z * 0.35)) : Math.max(3, Math.min(20, pen.width * z));
      const h = hl ? Math.max(8, Math.min(30, pen.width * z)) : w;
      const size = Math.ceil(Math.max(w, h)) + 4;
      const key = `${t}|${color}|${w.toFixed(1)}|${h.toFixed(1)}|${this.pageColor}`;
      if (key === this.cursorKey) return;
      this.cursorKey = key;
      const ring = isDarkPage(this.pageColor) ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.9)';
      const shape = hl
        ? `<rect x="${(size - w) / 2}" y="${(size - h) / 2}" width="${w}" height="${h}" rx="1.5" fill="${color}" fill-opacity="0.75" stroke="${ring}" stroke-width="1"/>`
        : `<circle cx="${size / 2}" cy="${size / 2}" r="${w / 2}" fill="${color}" stroke="${ring}" stroke-width="1"/>`;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${shape}</svg>`;
      css = `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${size / 2} ${size / 2}, crosshair`;
    } else {
      this.cursorKey = t;
      css = t === 'eraser' ? 'none' : t === 'text' ? 'text' : t === 'pan' ? 'grab' : 'default';
    }
    this.viewport.style.cursor = css;
  }

  private capture(id: number) {
    try {
      this.viewport.setPointerCapture(id);
    } catch {
      /* pointer already gone */
    }
  }

  private effectiveTool(e: PointerEvent): ToolKind {
    if (this.spaceDown) return 'pan';
    if (e.pointerType === 'pen') {
      if (e.button === 5 || (e.buttons & 32) !== 0) return 'eraser';
      if ((e.buttons & 2) !== 0 && this.tool.barrelButton !== 'none') return this.tool.barrelButton;
    }
    return this.tool.kind;
  }

  // ------------------------------------------------------------------ pointer input

  /** lets the page style the handles for the input in use (the pen writes over them) */
  private markInput(e: PointerEvent) {
    if (this.viewport.dataset.input !== e.pointerType) this.viewport.dataset.input = e.pointerType;
  }

  private onDown(e: PointerEvent) {
    const target = e.target as HTMLElement;
    this.lastPointerType = e.pointerType;
    this.markInput(e);
    if (target.closest('.no-ink')) return; // floating toolbars etc.
    // choosing where an inserted verse goes: the pen or mouse puts it right there; a finger
    // places it with a tap (and can still scroll first)
    if (this.placing && (e.pointerType !== 'touch' || this.tool.fingerDraws)) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      if (e.pointerType === 'pen') this.penNear = performance.now();
      const p = this.local(e);
      this.endPlacing(this.screenToPage(p.x, p.y));
      return;
    }
    // a verse block's open / shrink / close buttons work with a finger, the mouse, or the pen with
    // the lasso; otherwise the pen writes over them
    if (target.closest('.vbtn') && (e.pointerType !== 'pen' || this.effectiveTool(e) === 'lasso')) return;

    if (e.pointerType === 'pen') this.penNear = performance.now();

    if (e.pointerType === 'touch') {
      // palm rejection: ignore the hand while the pen is in use
      if (this.gesture?.kind === 'draw' && !this.gesture.touch) return;
      if (performance.now() - this.penNear < 600) return;
      const p = this.local(e);
      this.touches.set(e.pointerId, p);
      this.capture(e.pointerId);
      if (this.touches.size === 1) {
        const kind = this.tool.kind;
        const inkTool = kind === 'pen' || kind === 'highlighter' || kind === 'eraser' || kind === 'shape';
        if (this.grabSelection(e.pointerId, this.screenToPage(p.x, p.y), true)) {
          // the finger moves or resizes what is selected (tap a picture or block first to select it)
          (document.activeElement as HTMLElement | null)?.blur?.();
          this.commitTextEdit();
        } else if (this.tool.fingerDraws && inkTool) {
          this.begin(e, kind, true);
        } else if (kind === 'lasso' && this.tool.fingerDraws) {
          this.begin(e, kind, true);
        } else if (kind === 'text' && target.closest('.item-text .body')) {
          this.touches.delete(e.pointerId); // let the text box handle it
        } else {
          this.gesture = { kind: 'pan', id: e.pointerId, sx: p.x, sy: p.y, vx: this.view.x, vy: this.view.y, t0: performance.now(), moved: false, touch: true };
          // touch and hold (without moving): menu with Paste, like OneNote
          clearTimeout(this.holdTimer);
          this.holdTimer = window.setTimeout(() => this.longPress(e.pointerId, p), 550);
        }
      } else if (this.touches.size === 2) {
        clearTimeout(this.holdTimer);
        // second finger: switch to pinch, discarding a finger stroke or move in progress
        this.abortGesture();
        const [a, b] = [...this.touches.values()];
        const cx = (a.x + b.x) / 2,
          cy = (a.y + b.y) / 2;
        const pp = this.screenToPage(cx, cy);
        this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), cx, cy, zoom: this.view.zoom, px: pp.x, py: pp.y };
        this.schedule();
      }
      e.preventDefault();
      return;
    }

    if (e.pointerType === 'mouse' && e.button === 1) {
      const p = this.local(e);
      this.capture(e.pointerId);
      this.gesture = { kind: 'pan', id: e.pointerId, sx: p.x, sy: p.y, vx: this.view.x, vy: this.view.y };
      e.preventDefault();
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const kind = this.effectiveTool(e);
    if (kind === 'text') {
      if (target.closest('.item-text .body, .vgrip, .grip, .wgrip')) return; // typing / clicking inside a text box
      e.preventDefault();
      // the box is created on pointer-up: focusing it now would be undone by the click's own focus handling
      const p = this.local(e);
      const pp = this.screenToPage(p.x, p.y);
      this.pendingText = { id: e.pointerId, x: pp.x, y: pp.y, sx: p.x, sy: p.y };
      this.lastTap = pp;
      return;
    }
    this.begin(e, kind, false);
  }

  private begin(e: PointerEvent, kind: ToolKind, touch: boolean) {
    e.preventDefault();
    this.commitTextEdit();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const p = this.local(e);
    const pp = this.screenToPage(p.x, p.y);
    this.lastTap = pp;
    this.capture(e.pointerId);
    switch (kind) {
      case 'pen':
      case 'highlighter': {
        const s = kind === 'pen' ? this.tool.pen : this.tool.highlighter;
        const pressure = e.pointerType === 'pen';
        const filter = new InkFilter(SMOOTHING[this.tool.smoothing ?? 1]);
        filter.next(p.x, p.y, pressure ? e.pressure || 0.5 : 0.5, e.timeStamp);
        this.gesture = {
          kind: 'draw',
          id: e.pointerId,
          filter,
          lastT: e.timeStamp,
          box: null,
          boxN: 0,
          tail: null,
          dirty: false,
          pts: [pp.x, pp.y, pressure ? e.pressure || 0.5 : 0.5],
          style: kind === 'highlighter' ? 'highlighter' : s.style,
          color: s.color,
          width: s.width,
          ...(kind === 'highlighter' ? { alpha: s.opacity ?? DEFAULT_HIGHLIGHT_OPACITY } : {}),
          pressure,
          touch,
        };
        // the stroke in progress is blended with the page just like the finished one
        this.liveCanvas.style.mixBlendMode = kind === 'highlighter' ? highlightBlend(this.pageColor) : '';
        this.clearSelection();
        break;
      }
      case 'shape':
        this.gesture = { kind: 'shape', id: e.pointerId, x0: pp.x, y0: pp.y, x1: pp.x, y1: pp.y };
        this.clearSelection();
        break;
      case 'eraser':
        this.gesture = { kind: 'erase', id: e.pointerId, lx: pp.x, ly: pp.y, before: this.snap(), changed: false };
        this.clearSelection();
        this.eraseSegment(pp.x, pp.y, pp.x, pp.y);
        break;
      case 'lasso': {
        // grab a handle or the current selection, pick an item, or start a new lasso
        if (this.grabSelection(e.pointerId, pp, touch)) break;
        const hit = this.hitItem(pp.x, pp.y);
        if (hit && isVerse(hit)) {
          // verse blocks move only by their dots handle: a tap selects, a drag draws a lasso
          this.clearSelection();
          this.gesture = { kind: 'lasso', id: e.pointerId, poly: [pp.x, pp.y], item: hit.id };
          break;
        }
        if (hit) {
          this.selectWith(new Set(), new Set([hit.id]));
          this.gesture = { kind: 'move', id: e.pointerId, sx: pp.x, sy: pp.y, dx: 0, dy: 0, moved: false };
          this.staticDirty = true;
          break;
        }
        this.clearSelection();
        this.gesture = { kind: 'lasso', id: e.pointerId, poly: [pp.x, pp.y] };
        break;
      }
      case 'pan':
        this.gesture = { kind: 'pan', id: e.pointerId, sx: p.x, sy: p.y, vx: this.view.x, vy: this.view.y };
        break;
    }
    this.liveDirty = true;
    this.schedule();
  }

  private onMove(e: PointerEvent) {
    this.markInput(e);
    if (e.pointerType === 'pen') this.penNear = performance.now();
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, this.local(e));
      if (this.pinch && this.touches.size >= 2) {
        const [a, b] = [...this.touches.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const cx = (a.x + b.x) / 2,
          cy = (a.y + b.y) / 2;
        const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (this.pinch.zoom * dist) / Math.max(1, this.pinch.dist)));
        this.setView({ zoom: z, x: this.pinch.px - cx / z, y: this.pinch.py - cy / z });
        return;
      }
    }
    const g = this.gesture;
    const p = this.local(e);
    if (!g || g.id !== e.pointerId) {
      // hover feedback for the eraser
      if (this.tool.kind === 'eraser' || (e.pointerType === 'pen' && (e.buttons & 32) !== 0)) {
        this.hover = p;
        this.liveDirty = true;
        this.schedule();
      } else if (this.hover) {
        this.hover = null;
        this.liveDirty = true;
        this.schedule();
      }
      return;
    }
    switch (g.kind) {
      case 'draw':
        this.addSamples(g, e);
        if (g.dirty) {
          this.drawLiveStroke(g);
          g.dirty = false;
        }
        this.inkTrail(g, e);
        return;
      case 'shape': {
        const q = this.screenToPage(p.x, p.y);
        g.x1 = q.x;
        g.y1 = q.y;
        if (e.shiftKey) this.constrainShape(g);
        this.liveDirty = true;
        break;
      }
      case 'erase': {
        const q = this.screenToPage(p.x, p.y);
        this.eraseSegment(g.lx, g.ly, q.x, q.y);
        g.lx = q.x;
        g.ly = q.y;
        this.hover = p;
        this.liveDirty = true;
        break;
      }
      case 'lasso': {
        const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
        for (const ce of evs.length ? evs : [e]) {
          const q = this.screenToPage(...xy(this.local(ce)));
          g.poly.push(q.x, q.y);
        }
        this.liveDirty = true;
        break;
      }
      case 'move': {
        const q = this.screenToPage(p.x, p.y);
        g.dx = q.x - g.sx;
        g.dy = q.y - g.sy;
        if (Math.hypot(g.dx, g.dy) * this.view.zoom > 3) g.moved = true;
        this.moveItemsDom(g.dx, g.dy, 1);
        this.liveDirty = true;
        this.emitSelection();
        break;
      }
      case 'width': {
        const q = this.screenToPage(p.x, p.y);
        g.w = Math.max(140, Math.min(2000, g.w0 + (q.x - g.sx)));
        const el = this.world.querySelector<HTMLElement>(`[data-item="${CSS.escape(g.item)}"]`);
        if (el) el.style.width = `${g.w}px`;
        break;
      }
      case 'scale': {
        const q = this.screenToPage(p.x, p.y);
        const w0 = Math.max(1, g.bx - g.ax),
          h0 = Math.max(1, g.by - g.ay);
        g.f = Math.max(0.1, Math.min(10, Math.max((q.x - g.ax) / w0, (q.y - g.ay) / h0)));
        this.moveItemsDom(0, 0, g.f, g.ax, g.ay);
        this.liveDirty = true;
        this.emitSelection();
        break;
      }
      case 'pan':
        if (!g.moved && Math.hypot(p.x - g.sx, p.y - g.sy) > 8) {
          g.moved = true;
          clearTimeout(this.holdTimer);
        }
        if (g.moved || !g.touch) this.setView({ ...this.view, x: g.vx - (p.x - g.sx) / this.view.zoom, y: g.vy - (p.y - g.sy) / this.view.zoom });
        return;
    }
    this.schedule();
  }

  private onUp(e: PointerEvent, cancelled = false) {
    const pt = this.pendingText;
    if (pt && pt.id === e.pointerId) {
      this.pendingText = null;
      const p = this.local(e);
      if (!cancelled && Math.hypot(p.x - pt.sx, p.y - pt.sy) < 14) {
        // tapping the margin of an existing box edits it, otherwise a new box starts here
        const hit = this.hitItem(pt.x, pt.y);
        if (hit && hit.type === 'text') this.cb.focusText(hit.id, true);
        else this.insertText(pt.x, pt.y);
      }
      return;
    }
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId);
      if (this.touches.size < 2) this.pinch = null;
      if (this.touches.size === 1 && !this.gesture) {
        // continue panning with the remaining finger
        const [[id, p]] = [...this.touches.entries()];
        this.gesture = { kind: 'pan', id, sx: p.x, sy: p.y, vx: this.view.x, vy: this.view.y };
      }
    }
    const g = this.gesture;
    if (!g || g.id !== e.pointerId) return;
    this.gesture = null;
    if (g.kind === 'pan') clearTimeout(this.holdTimer);
    // a quick finger tap: select the block or picture under the finger (its toolbar appears),
    // or put away the current selection when tapping empty paper
    if (g.kind === 'pan' && g.touch && !g.moved && !cancelled && performance.now() - (g.t0 ?? 0) < 500) {
      const p = this.local(e);
      const pp = this.screenToPage(p.x, p.y);
      if (this.endPlacing(pp)) return;
      const hit = this.hitItem(pp.x, pp.y);
      if (hit) this.selectWith(new Set(), new Set([hit.id]));
      else this.clearSelection();
      return;
    }
    if (cancelled && g.kind === 'draw') {
      this.liveDirty = true;
      this.schedule();
      return;
    }
    switch (g.kind) {
      case 'draw':
        this.finishStroke(g);
        break;
      case 'shape':
        this.finishShape(g);
        break;
      case 'erase':
        if (g.changed) this.commit(g.before, this.snap());
        this.hover = e.pointerType === 'mouse' ? this.local(e) : null;
        break;
      case 'lasso':
        this.finishLasso(g.poly, g.item);
        break;
      case 'move':
        // the block stays selected afterwards, so its toolbar (copy, cut, delete, open in Bible …) can be used
        if (g.moved) this.transformSelection(g.dx, g.dy, 1, 0, 0);
        else {
          this.moveItemsDom(0, 0, 1);
          this.staticDirty = true;
        }
        break;
      case 'width': {
        const it = this.items.find((i) => i.id === g.item);
        if (it && Math.abs(g.w - it.w) > 0.5) {
          this.commit(this.snap(), { strokes: this.strokes, items: this.items.map((i) => (i.id === g.item ? { ...i, w: g.w } : i)) });
        }
        break;
      }
      case 'scale':
        this.transformSelection(0, 0, g.f, g.ax, g.ay);
        break;
    }
    this.liveDirty = true;
    this.schedule();
  }

  private onWheel(e: WheelEvent) {
    if ((e.target as HTMLElement).closest('.no-ink')) return;
    e.preventDefault();
    const p = this.local(e);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.h : 1;
    if (e.ctrlKey || e.metaKey) {
      const f = Math.exp((-e.deltaY * unit) / 400);
      this.zoomAt(this.view.zoom * f, p.x, p.y);
    } else if (e.shiftKey && !e.deltaX) {
      this.scrollBy(e.deltaY * unit, 0);
    } else {
      this.scrollBy(e.deltaX * unit, e.deltaY * unit);
    }
  }

  private onDblClick(e: MouseEvent) {
    if (this.tool.kind !== 'lasso') return;
    const p = this.local(e);
    const pp = this.screenToPage(p.x, p.y);
    const hit = this.hitItem(pp.x, pp.y);
    if (hit?.type === 'text') this.cb.focusText(hit.id, true);
  }

  // ------------------------------------------------------------------ drawing

  private onRaw(e: PointerEvent) {
    const g = this.gesture;
    if (g?.kind !== 'draw' || g.id !== e.pointerId) return;
    if (e.pointerType === 'pen') this.penNear = performance.now();
    // Samples are collected as they arrive. When Windows draws the newest ink at the pen tip
    // (delegated ink trail), the app only needs to draw once per frame – much lighter on battery.
    if (this.addSamples(g, e) && !this.inkPresenter) {
      this.drawLiveStroke(g);
      g.dirty = false;
    }
  }

  /** add the new pen samples of an event; true if the stroke changed */
  private addSamples(g: Extract<Gesture, { kind: 'draw' }>, e: PointerEvent): boolean {
    this.lastInput = performance.now();
    const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    let changed = false;
    for (const ce of evs.length ? evs : [e]) {
      if (ce.timeStamp <= g.lastT) continue; // already taken from a raw update
      g.lastT = ce.timeStamp;
      const l = this.local(ce);
      const [fx, fy, fp] = g.filter.next(l.x, l.y, g.pressure ? ce.pressure || 0.5 : 0.5, ce.timeStamp);
      const q = this.screenToPage(fx, fy);
      const raw = this.screenToPage(l.x, l.y);
      g.tail = [raw.x, raw.y, fp];
      changed = true;
      g.dirty = true;
      // points closer than this make the outline lumpy (and the file bigger) without adding detail
      const n = g.pts.length;
      const dx = q.x - g.pts[n - 3],
        dy = q.y - g.pts[n - 2];
      const min = Math.max(0.8 / this.view.zoom, g.width * 0.2);
      if (dx * dx + dy * dy < min * min) continue;
      g.pts.push(q.x, q.y, fp);
    }
    return changed;
  }

  /** hand the newest pen position to Windows, which draws the last bit of ink with minimal delay */
  private inkTrail(g: Extract<Gesture, { kind: 'draw' }>, e: PointerEvent) {
    if (!this.inkPresenter || !e.isTrusted || g.style === 'highlighter') return;
    try {
      const p = g.tail?.[2] ?? 0.5;
      const radiusFactor = g.style === 'fountain' ? 0.5 - 0.6 * (0.5 - p) : g.style === 'pencil' ? 0.5 - 0.12 * (0.5 - p) : 0.5 - 0.25 * (0.5 - p);
      this.inkPresenter.updateInkTrailStartPoint(e, {
        color: displayColor(g.color, this.pageColor),
        diameter: Math.max(1, g.width * 2 * radiusFactor * this.view.zoom),
      });
    } catch {
      /* not supported here – the app's own rendering is used */
    }
  }

  /** points of the stroke in progress, ending exactly at the pen */
  private livePoints(g: Extract<Gesture, { kind: 'draw' }>): number[] {
    const t = g.tail;
    if (!t) return g.pts;
    const n = g.pts.length;
    if (Math.abs(t[0] - g.pts[n - 3]) < 0.05 && Math.abs(t[1] - g.pts[n - 2]) < 0.05) return g.pts;
    return g.pts.concat(t);
  }

  /**
   * Draw the stroke in progress immediately (no waiting for the next frame), clearing only
   * the area it covers. It is drawn exactly as the finished stroke will be, so nothing
   * changes when the pen is lifted.
   */
  private drawLiveStroke(g: Extract<Gesture, { kind: 'draw' }>) {
    const ctx = this.lctx;
    const z = this.view.zoom * this.dpr;
    const pad = (g.width * 2 + 4) * z;
    const pts = this.livePoints(g);
    const n = pts.length;
    let box = g.box;
    for (let i = box ? Math.min(g.boxN, n - 3) : 0; i < n; i += 3) {
      const x = (pts[i] - this.view.x) * z,
        y = (pts[i + 1] - this.view.y) * z;
      box = box
        ? { x0: Math.min(box.x0, x - pad), y0: Math.min(box.y0, y - pad), x1: Math.max(box.x1, x + pad), y1: Math.max(box.y1, y + pad) }
        : { x0: x - pad, y0: y - pad, x1: x + pad, y1: y + pad };
    }
    g.box = box;
    g.boxN = Math.max(0, n - 3); // the tail point is re-checked next time
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (box) ctx.clearRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    this.prepare(ctx);
    this.liveHasContent = true;
    const path = buildPath({ style: g.style, width: g.width, shape: false, pressure: true, pts });
    drawPath(ctx, path, { style: g.style, width: g.width, shape: false, color: g.color, alpha: g.alpha }, this.pageColor);
  }

  /** true while the user is writing or has just been – autosave waits for a pause */
  get busy() {
    return !!this.gesture || performance.now() - this.lastInput < 1200;
  }

  private finishStroke(g: Extract<Gesture, { kind: 'draw' }>) {
    let pts = this.livePoints(g);
    if (pts.length === 3) pts = [pts[0], pts[1], pts[2], pts[0] + 0.2, pts[1] + 0.2, pts[2]]; // a dot
    const s = makeStroke({
      style: g.style,
      color: g.color,
      width: g.width,
      shape: false,
      // the stored values are the (filtered) pen pressure, or a constant 0.5 for mouse/finger
      pressure: true,
      pts: new Float32Array(pts),
      ...(g.alpha !== undefined ? { alpha: g.alpha } : {}),
    });
    // swap the live stroke for the committed one in the same frame (no flicker)
    this.lctx.setTransform(1, 0, 0, 1, 0, 0);
    if (g.box) this.lctx.clearRect(g.box.x0, g.box.y0, g.box.x1 - g.box.x0, g.box.y1 - g.box.y0);
    const before = this.snap();
    const strokes = [...this.strokes, s];
    // draw just the new stroke (no full redraw); highlighters have their own layer under the ink
    const quick = !this.staticDirty;
    this.undoStack.push({ before, after: { strokes, items: this.items } });
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
    this.strokes = strokes;
    if (quick) {
      const hl = s.style === 'highlighter';
      const ctx = hl ? this.hctx : this.sctx;
      this.prepareStatic(ctx);
      drawStroke(ctx, s, this.pageColor);
      if (hl) this.hlCanvas.style.display = '';
    } else this.staticDirty = true;
    this.liveCanvas.style.mixBlendMode = '';
    this.changed();
  }

  private constrainShape(g: Extract<Gesture, { kind: 'shape' }>) {
    const dx = g.x1 - g.x0,
      dy = g.y1 - g.y0;
    if (this.tool.shape === 'line' || this.tool.shape === 'arrow') {
      const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      const d = Math.hypot(dx, dy);
      g.x1 = g.x0 + Math.cos(a) * d;
      g.y1 = g.y0 + Math.sin(a) * d;
    } else {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      g.x1 = g.x0 + Math.sign(dx || 1) * d;
      g.y1 = g.y0 + Math.sign(dy || 1) * d;
    }
  }

  private shapePoints(kind: ShapeKind, x0: number, y0: number, x1: number, y1: number): number[][] {
    switch (kind) {
      case 'line':
        return [[x0, y0, x1, y1]];
      case 'arrow': {
        const a = Math.atan2(y1 - y0, x1 - x0);
        const len = Math.min(28, Math.hypot(x1 - x0, y1 - y0) * 0.35) + this.tool.pen.width * 1.5;
        const l = [x1 - len * Math.cos(a - 0.45), y1 - len * Math.sin(a - 0.45)];
        const r = [x1 - len * Math.cos(a + 0.45), y1 - len * Math.sin(a + 0.45)];
        return [
          [x0, y0, x1, y1],
          [l[0], l[1], x1, y1, r[0], r[1]],
        ];
      }
      case 'rect':
        return [[x0, y0, x1, y0, x1, y1, x0, y1, x0, y0]];
      case 'triangle':
        return [[(x0 + x1) / 2, y0, x1, y1, x0, y1, (x0 + x1) / 2, y0]];
      case 'ellipse': {
        const cx = (x0 + x1) / 2,
          cy = (y0 + y1) / 2,
          rx = Math.abs(x1 - x0) / 2,
          ry = Math.abs(y1 - y0) / 2;
        const n = Math.max(24, Math.min(120, Math.round((rx + ry) / 3)));
        const pts: number[] = [];
        for (let i = 0; i <= n; i++) {
          const t = (i / n) * Math.PI * 2;
          pts.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t));
        }
        return [pts];
      }
    }
  }

  private shapeStrokes(g: Extract<Gesture, { kind: 'shape' }>): Stroke[] {
    const pen = this.tool.pen;
    return this.shapePoints(this.tool.shape, g.x0, g.y0, g.x1, g.y1).map((poly) => {
      const pts: number[] = [];
      for (let i = 0; i < poly.length; i += 2) pts.push(poly[i], poly[i + 1], 0.5);
      return makeStroke({ style: pen.style === 'highlighter' ? 'highlighter' : 'ballpoint', color: pen.color, width: pen.width, shape: true, pressure: false, pts: new Float32Array(densify(pts, 4)) });
    });
  }

  private finishShape(g: Extract<Gesture, { kind: 'shape' }>) {
    if (Math.hypot(g.x1 - g.x0, g.y1 - g.y0) * this.view.zoom < 4) return;
    const added = this.shapeStrokes(g);
    this.commit(this.snap(), { strokes: [...this.strokes, ...added], items: this.items });
  }

  // ------------------------------------------------------------------ eraser

  private eraseSegment(ax: number, ay: number, bx: number, by: number) {
    const g = this.gesture as Extract<Gesture, { kind: 'erase' }>;
    const r = this.tool.eraserSize / 2 / this.view.zoom;
    const box: BBox = { x0: Math.min(ax, bx) - r, y0: Math.min(ay, by) - r, x1: Math.max(ax, bx) + r, y1: Math.max(ay, by) + r };
    let changed = false;
    const next: Stroke[] = [];
    for (const s of this.strokes) {
      if (!intersects(s.bbox, box)) {
        next.push(s);
        continue;
      }
      const rr = (r + s.width / 2) ** 2;
      const p = s.pts;
      if (this.tool.eraserMode === 'stroke') {
        let hit = false;
        for (let i = 0; i < p.length && !hit; i += 3) {
          if (i + 3 < p.length) hit = segSegDistSq(p[i], p[i + 1], p[i + 3], p[i + 4], ax, ay, bx, by) <= rr;
          else hit = distSqToSegment(p[i], p[i + 1], ax, ay, bx, by) <= rr;
        }
        if (hit) changed = true;
        else next.push(s);
      } else {
        // point eraser: cut the stroke where the eraser passes
        const pieces: number[][] = [];
        let cur: number[] = [];
        let cut = false;
        for (let i = 0; i < p.length; i += 3) {
          const inside = distSqToSegment(p[i], p[i + 1], ax, ay, bx, by) <= rr;
          if (inside) {
            cut = true;
            if (cur.length >= 6) pieces.push(cur);
            cur = [];
          } else cur.push(p[i], p[i + 1], p[i + 2]);
        }
        if (!cut) {
          next.push(s);
          continue;
        }
        if (cur.length >= 6) pieces.push(cur);
        changed = true;
        for (const piece of pieces) next.push(makeStroke({ ...s, id: undefined, pts: new Float32Array(piece) }));
      }
    }
    if (changed) {
      this.strokes = next;
      g.changed = true;
      this.staticDirty = true;
      this.schedule();
    }
  }

  // ------------------------------------------------------------------ selection

  private hitItem(x: number, y: number): Item | null {
    for (let i = this.items.length - 1; i >= 0; i--) {
      if (contains(itemBBox(this.items[i]), x, y, 2 / this.view.zoom)) return this.items[i];
    }
    return null;
  }

  private finishLasso(poly: number[], tapItem?: string) {
    if (poly.length < 6 && tapItem) return this.selectWith(new Set(), new Set([tapItem]));
    if (poly.length < 6) {
      // a tap: select the stroke under the pen, if any
      const [x, y] = poly;
      const r = 6 / this.view.zoom;
      for (let i = this.strokes.length - 1; i >= 0; i--) {
        const s = this.strokes[i];
        if (!contains(s.bbox, x, y, r)) continue;
        for (let k = 0; k + 3 < s.pts.length; k += 3) {
          if (distSqToSegment(x, y, s.pts[k], s.pts[k + 1], s.pts[k + 3], s.pts[k + 4]) <= (r + s.width / 2) ** 2) {
            this.selectWith(new Set([s.id]), new Set());
            return;
          }
        }
      }
      this.clearSelection();
      return;
    }
    const lb = computeBBox(new Float32Array(poly.flatMap((v, i) => (i % 2 ? [v, 0] : [v]))));
    const strokes = new Set<number>();
    for (const s of this.strokes) {
      if (!intersects(s.bbox, lb)) continue;
      let inside = 0,
        total = 0;
      const step = Math.max(3, Math.floor(s.pts.length / 3 / 24) * 3);
      for (let i = 0; i < s.pts.length; i += step) {
        total++;
        if (pointInPolygon(s.pts[i], s.pts[i + 1], poly)) inside++;
      }
      if (total && inside / total >= 0.6) strokes.add(s.id);
    }
    const items = new Set<string>();
    for (const it of this.items) {
      const b = itemBBox(it);
      if (pointInPolygon((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, poly)) items.add(it.id);
    }
    if (strokes.size || items.size) this.selectWith(strokes, items);
    else this.clearSelection();
  }

  private selectWith(strokes: Set<number>, items: Set<string>) {
    let bbox: BBox | null = null;
    for (const s of this.strokes) if (strokes.has(s.id)) bbox = union(bbox, s.bbox);
    for (const it of this.items) if (items.has(it.id)) bbox = union(bbox, itemBBox(it));
    if (!bbox) return this.clearSelection();
    this.sel = { strokes, items, bbox };
    this.liveDirty = true;
    this.schedule();
    this.emitSelection();
  }

  /**
   * Start dragging a text box / verse block by its handle – works with every tool,
   * so a verse can be moved without switching to the lasso. A tap just selects it.
   */
  beginItemDrag(e: PointerEvent, itemId: string, mode: 'move' | 'width') {
    const it = this.items.find((i) => i.id === itemId);
    if (!it) return;
    // the pen writes over blocks and pictures; it moves or resizes them only with the lasso
    // (lasso tool or the pen's side button). The event goes on to the page, which draws ink.
    if (e.pointerType === 'pen' && this.effectiveTool(e) !== 'lasso') return;
    this.markInput(e);
    this.lastPointerType = e.pointerType;
    if (e.pointerType === 'touch') {
      // (the page's own handler may already have seen this finger and started panning)
      const others = [...this.touches.keys()].some((id) => id !== e.pointerId);
      const palm = (this.gesture?.kind === 'draw' && !this.gesture.touch) || performance.now() - this.penNear < 600;
      // a second finger zooms; the resting palm while writing is ignored
      if (others || this.pinch || palm) return;
      this.touches.set(e.pointerId, this.local(e));
      clearTimeout(this.holdTimer);
    }
    e.preventDefault();
    e.stopPropagation();
    if (this.textEditBefore?.id === itemId) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      this.commitTextEdit();
    }
    const p = this.local(e);
    const pp = this.screenToPage(p.x, p.y);
    this.capture(e.pointerId);
    if (mode === 'width') {
      this.gesture = { kind: 'width', id: e.pointerId, item: itemId, sx: pp.x, w0: it.w, w: it.w };
      return;
    }
    this.selectWith(new Set(), new Set([itemId]));
    this.gesture = {
      kind: 'move',
      id: e.pointerId,
      sx: pp.x,
      sy: pp.y,
      dx: 0,
      dy: 0,
      moved: false,
    };
    this.staticDirty = true;
    this.schedule();
  }

  /**
   * Start moving the selection, or resizing it by its corner handle, if the point is on it.
   * Fingers get a larger handle.
   */
  private grabSelection(id: number, pp: { x: number; y: number }, touch: boolean): boolean {
    if (!this.sel) return false;
    const b = this.sel.bbox;
    const hs = (touch ? HANDLE_TOUCH : HANDLE) / this.view.zoom;
    if (Math.abs(pp.x - b.x1) < hs && Math.abs(pp.y - b.y1) < hs) {
      this.gesture = { kind: 'scale', id, ax: b.x0, ay: b.y0, bx: b.x1, by: b.y1, f: 1 };
    } else if (contains(b, pp.x, pp.y, 4 / this.view.zoom) && !this.onlyVerses()) {
      // (verse blocks move only by their dots handle, so writing or scrolling over them is safe)
      this.gesture = { kind: 'move', id, sx: pp.x, sy: pp.y, dx: 0, dy: 0, moved: false };
      this.staticDirty = true;
    } else return false;
    this.liveDirty = true;
    this.schedule();
    return true;
  }

  private onlyVerses() {
    const sel = this.sel;
    if (!sel || sel.strokes.size) return false;
    return this.items.every((it) => !sel.items.has(it.id) || isVerse(it));
  }

  /** open, shrink to a few lines, or close (only the reference shows) a verse block */
  /** The next tap on the page (pen, mouse or finger) chooses a spot; `done(null)` if cancelled. */
  choosePlace(done: (p: { x: number; y: number } | null) => void) {
    this.cancelPlacing();
    this.commitTextEdit();
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.clearSelection();
    this.placing = done;
    this.viewport.dataset.placing = '';
  }

  /** false if nothing was waiting for a tap */
  cancelPlacing(): boolean {
    return this.endPlacing(null);
  }

  get isPlacing() {
    return !!this.placing;
  }

  private endPlacing(p: { x: number; y: number } | null): boolean {
    const done = this.placing;
    if (!done) return false;
    this.placing = null;
    delete this.viewport.dataset.placing;
    done(p);
    return true;
  }

  /** where a block of width `w` goes when (x, y) was tapped: right there, but kept on screen */
  fitInView(x: number, y: number, w: number) {
    const v = this.visible();
    const m = 8 / this.view.zoom;
    return { x: Math.max(v.x0 + m, Math.min(x, v.x1 - w - m)), y };
  }

  /** A verse block now shows another translation (or other text) of its passage. Undoable. */
  setVerse(id: string, verse: NonNullable<TextItem['verse']>, html: string) {
    const it = this.items.find((i) => i.id === id);
    if (!it || it.type !== 'text' || !it.verse) return;
    this.syncTextFromDom();
    const items = this.items.map((i) => (i.id === id && i.type === 'text' ? { ...i, verse, html } : i));
    this.commit(this.snap(), { strokes: this.strokes, items });
    if (this.sel?.items.has(id)) this.selectWith(this.sel.strokes, this.sel.items);
  }

  setFold(id: string, fold: 'short' | 'closed' | undefined) {
    const it = this.items.find((i) => i.id === id);
    if (!it || it.type !== 'text' || it.fold === fold) return;
    this.syncTextFromDom();
    const items = this.items.map((i) => {
      if (i.id !== id || i.type !== 'text') return i;
      const { fold: _old, ...rest } = i;
      void _old;
      return fold ? { ...rest, fold } : rest;
    });
    this.commit(this.snap(), { strokes: this.strokes, items });
    if (this.sel?.items.has(id)) this.selectWith(this.sel.strokes, this.sel.items);
  }

  /** verse blocks: one verse per line, or the verses running on as a paragraph */
  setVerseLines(id: string, lines: boolean) {
    const it = this.items.find((i) => i.id === id);
    if (!it || it.type !== 'text' || !it.verse || !!it.lines === lines) return;
    this.syncTextFromDom();
    const items = this.items.map((i) => {
      if (i.id !== id || i.type !== 'text') return i;
      const { lines: _old, ...rest } = i;
      void _old;
      return lines ? { ...rest, lines: true as const } : rest;
    });
    this.commit(this.snap(), { strokes: this.strokes, items });
    if (this.sel?.items.has(id)) this.selectWith(this.sel.strokes, this.sel.items);
  }

  /** drop the gesture in progress and put everything back where it was */
  private abortGesture() {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    if (g.kind === 'move' || g.kind === 'scale') {
      this.moveItemsDom(0, 0, 1);
      this.staticDirty = true;
      this.emitSelection();
    } else if (g.kind === 'width') {
      const el = this.world.querySelector<HTMLElement>(`[data-item="${CSS.escape(g.item)}"]`);
      if (el) el.style.width = `${g.w0}px`;
    }
    this.liveDirty = true;
    this.schedule();
  }

  private longPress(pointerId: number, at: { x: number; y: number }) {
    const g = this.gesture;
    if (g?.kind !== 'pan' || g.id !== pointerId || g.moved || this.placing) return;
    this.gesture = null;
    this.openContextMenu(at);
  }

  /** at a screen point: select the item there, or offer the Paste menu on empty paper */
  private openContextMenu(at: { x: number; y: number }) {
    const pp = this.screenToPage(at.x, at.y);
    const hit = this.hitItem(pp.x, pp.y);
    if (hit) {
      this.selectWith(new Set(), new Set([hit.id]));
      return;
    }
    this.clearSelection();
    this.lastTap = pp;
    this.cb.onContextMenu?.({ left: at.x, top: at.y, x: pp.x, y: pp.y });
  }

  /** select everything (Ctrl+A) */
  selectAll() {
    this.selectWith(new Set(this.strokes.map((s) => s.id)), new Set(this.items.map((i) => i.id)));
  }

  clearSelection() {
    if (!this.sel) return;
    this.sel = null;
    this.liveDirty = this.staticDirty = true;
    this.schedule();
    this.cb.onSelection(null);
  }

  get hasSelection() {
    return !!this.sel;
  }

  private emitSelection() {
    if (!this.sel) return;
    let b = this.sel.bbox;
    const g = this.gesture;
    if (g?.kind === 'move') b = { x0: b.x0 + g.dx, y0: b.y0 + g.dy, x1: b.x1 + g.dx, y1: b.y1 + g.dy };
    if (g?.kind === 'scale') b = { x0: g.ax, y0: g.ay, x1: g.ax + (b.x1 - g.ax) * g.f, y1: g.ay + (b.y1 - g.ay) * g.f };
    const a = this.pageToScreen(b.x0, b.y0);
    const c = this.pageToScreen(b.x1, b.y1);
    const only = this.sel.items.size === 1 && this.sel.strokes.size === 0 ? this.items.find((i) => this.sel!.items.has(i.id)) : undefined;
    this.cb.onSelection({
      rect: { left: a.x, top: a.y, width: c.x - a.x, height: c.y - a.y },
      strokes: this.sel.strokes.size,
      items: this.sel.items.size,
      textItem: only?.type === 'text' ? only : undefined,
    });
  }

  /** live-preview moving/scaling DOM items during a drag */
  private moveItemsDom(dx: number, dy: number, f: number, ox = 0, oy = 0) {
    if (!this.sel) return;
    for (const id of this.sel.items) {
      const el = this.world.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`);
      const it = this.items.find((i) => i.id === id);
      if (!el || !it) continue;
      if (f === 1) {
        el.style.left = `${it.x + dx}px`;
        el.style.top = `${it.y + dy}px`;
        el.style.width = `${it.w}px`;
        if (it.type === 'image') el.style.height = `${it.h}px`;
      } else {
        el.style.left = `${ox + (it.x - ox) * f}px`;
        el.style.top = `${oy + (it.y - oy) * f}px`;
        el.style.width = `${it.w * f}px`;
        if (it.type === 'image') el.style.height = `${it.h * f}px`;
      }
    }
  }

  private transformPts(pts: Float32Array, dx: number, dy: number, f: number, ox: number, oy: number) {
    const out = new Float32Array(pts.length);
    for (let i = 0; i < pts.length; i += 3) {
      out[i] = ox + (pts[i] - ox) * f + dx;
      out[i + 1] = oy + (pts[i + 1] - oy) * f + dy;
      out[i + 2] = pts[i + 2];
    }
    return out;
  }

  private transformSelection(dx: number, dy: number, f: number, ox: number, oy: number) {
    if (!this.sel) return;
    const sel = this.sel;
    const before = this.snap();
    const strokes = this.strokes.map((s) =>
      sel.strokes.has(s.id)
        ? makeStroke({ ...s, id: s.id, width: s.shape ? s.width * f : s.width * Math.sqrt(f), pts: this.transformPts(s.pts, dx, dy, f, ox, oy) })
        : s,
    );
    const items = this.items.map((it) =>
      sel.items.has(it.id)
        ? {
            ...it,
            x: ox + (it.x - ox) * f + dx,
            y: oy + (it.y - oy) * f + dy,
            w: Math.max(40, it.w * f),
            h: it.type === 'image' ? (it.h * Math.max(40, it.w * f)) / it.w : it.h,
          }
        : it,
    );
    this.commit(before, { strokes, items });
    this.selectWith(sel.strokes, sel.items);
  }

  deleteSelection() {
    if (!this.sel) return;
    const sel = this.sel;
    this.sel = null;
    this.commit(this.snap(), {
      strokes: this.strokes.filter((s) => !sel.strokes.has(s.id)),
      items: this.items.filter((i) => !sel.items.has(i.id)),
    });
    this.cb.onSelection(null);
  }

  copySelection(cut = false) {
    if (!this.sel) return false;
    const sel = this.sel;
    this.syncTextFromDom();
    clipboard = {
      strokes: this.strokes.filter((s) => sel.strokes.has(s.id)),
      items: this.items.filter((i) => sel.items.has(i.id)).map((i) => ({ ...i })),
    };
    if (cut) this.deleteSelection();
    return true;
  }

  get canPaste() {
    return !!clipboard;
  }

  /** paste the internal clipboard (next to the original, or with its top-left at `at`) */
  paste(at?: { x: number; y: number }) {
    if (!clipboard) return false;
    let dx = 24 / this.view.zoom,
      dy = dx;
    if (at) {
      let b: BBox | null = null;
      for (const s of clipboard.strokes) b = union(b, s.bbox);
      for (const i of clipboard.items) b = union(b, itemBBox(i));
      if (b) {
        dx = at.x - b.x0;
        dy = at.y - b.y0;
      }
    }
    const strokes = clipboard.strokes.map((s) => makeStroke({ ...s, id: undefined, pts: this.transformPts(s.pts, dx, dy, 1, 0, 0) }));
    const items = clipboard.items.map((i) => ({ ...i, id: newId(), x: i.x + dx, y: i.y + dy }));
    this.commit(this.snap(), { strokes: [...this.strokes, ...strokes], items: [...this.items, ...items] });
    this.selectWith(new Set(strokes.map((s) => s.id)), new Set(items.map((i) => i.id)));
    clipboard = { strokes, items };
    return true;
  }

  clipboardAssets(): string[] {
    return (clipboard?.items ?? []).filter((i) => i.type === 'image').map((i) => (i as { asset: string }).asset);
  }

  recolorSelection(color: string) {
    if (!this.sel || !this.sel.strokes.size) return;
    const sel = this.sel;
    this.commit(this.snap(), {
      strokes: this.strokes.map((s) => (sel.strokes.has(s.id) ? makeStroke({ ...s, id: s.id, color }) : s)),
      items: this.items,
    });
    this.selectWith(sel.strokes, sel.items);
  }

  // ------------------------------------------------------------------ items

  /** where new content goes: the last place the user touched, if visible */
  private insertionPoint(w: number): { x: number; y: number } {
    const z = this.view.zoom;
    const vis: BBox = { x0: this.view.x, y0: this.view.y, x1: this.view.x + this.w / z, y1: this.view.y + this.h / z };
    // stack consecutive inserts below each other
    if (this.lastInsert && performance.now() - this.lastInsert.at < 10 * 60_000) {
      const prev = this.items.find((i) => i.id === this.lastInsert!.id);
      if (prev) {
        // the DOM knows the real height of a freshly inserted text box
        const el = this.world.querySelector<HTMLElement>(`[data-item="${CSS.escape(prev.id)}"]`);
        const h = el ? Math.max(prev.h, el.offsetHeight) : prev.h;
        if (contains(vis, prev.x, prev.y + h)) return { x: prev.x, y: prev.y + h + 16 };
      }
    }
    let p = this.lastTap && contains(vis, this.lastTap.x, this.lastTap.y) ? { ...this.lastTap } : { x: vis.x0 + 40 / z, y: vis.y0 + 40 / z };
    // avoid covering other boxes
    for (let guard = 0; guard < 50; guard++) {
      const box: BBox = { x0: p.x, y0: p.y, x1: p.x + w, y1: p.y + 60 };
      const hit = this.items.find((i) => intersects(itemBBox(i), box));
      if (!hit) break;
      p = { x: p.x, y: hit.y + hit.h + 16 };
    }
    return p;
  }

  private reveal(x: number, y: number, w: number, h: number) {
    const z = this.view.zoom;
    const top = this.view.y,
      bottom = this.view.y + this.h / z;
    if (y < top || y + Math.min(h, this.h / z / 2) > bottom) {
      this.setView({ ...this.view, y: Math.max(-40, y - 60 / z) });
    }
    const left = this.view.x,
      right = this.view.x + this.w / z;
    if (x < left || x + Math.min(w, this.w / z) > right) this.setView({ ...this.view, x: Math.max(-40, x - 40 / z) });
  }

  insertText(x?: number, y?: number, html = '', verse?: TextItem['verse'], width?: number, lines = false): TextItem {
    this.commitTextEdit();
    const w = width ?? (verse ? 440 : 360);
    const p = x !== undefined && y !== undefined ? { x, y: y - 12 } : this.insertionPoint(w);
    const item: TextItem = { id: newId('t'), type: 'text', x: p.x, y: p.y, w, h: verse ? 80 : 28, html, verse };
    if (verse && lines) item.lines = true;
    this.commit(this.snap(), { strokes: this.strokes, items: [...this.items, item] });
    this.lastInsert = { id: item.id, at: performance.now() };
    this.reveal(item.x, item.y, item.w, item.h);
    if (!verse) this.cb.focusText(item.id, true);
    return item;
  }

  /** typing on the keyboard while no text box is focused starts a new box (like OneNote) */
  startTyping(text: string) {
    const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const p = this.lastTap && contains(this.visible(), this.lastTap.x, this.lastTap.y) ? this.lastTap : undefined;
    this.insertText(p?.x, p ? p.y + 12 : undefined, esc);
    this.lastTap = null;
  }

  insertImage(asset: string, w: number, h: number, x?: number, y?: number) {
    const max = 520;
    const scale = Math.min(1, max / w);
    const iw = w * scale,
      ih = h * scale;
    const p = x !== undefined && y !== undefined ? { x: x - iw / 2, y: y - ih / 2 } : this.insertionPoint(iw);
    const item: Item = { id: newId('m'), type: 'image', x: p.x, y: p.y, w: iw, h: ih, asset };
    this.commit(this.snap(), { strokes: this.strokes, items: [...this.items, item] });
    this.lastInsert = { id: item.id, at: performance.now() };
    this.reveal(item.x, item.y, iw, ih);
    if (this.tool.kind === 'lasso') this.selectWith(new Set(), new Set([item.id]));
  }

  addAsset(a: { id: string; mime: string; data: Uint8Array }) {
    this.doc.assets.set(a.id, a);
  }

  get assets() {
    return this.doc.assets;
  }

  /** DOM reports the rendered height of a text box (not an undoable change) */
  setItemHeight(id: string, h: number) {
    const it = this.items.find((i) => i.id === id);
    if (it && Math.abs(it.h - h) > 0.5) {
      it.h = h;
      if (this.sel?.items.has(id)) this.selectWith(this.sel.strokes, this.sel.items);
    }
  }

  /** a text box gained focus: remember its state for one undo step */
  beginTextEdit(id: string) {
    if (this.textEditBefore?.id === id) return;
    this.commitTextEdit();
    const before = this.snap();
    // give the edited box a fresh object so history snapshots stay untouched while typing
    this.items = this.items.map((i) => (i.id === id ? { ...i } : i));
    this.textEditBefore = { id, before };
  }

  /** text typed into a box (no history entry yet) */
  textInput(id: string, html: string) {
    const it = this.items.find((i) => i.id === id);
    if (it && it.type === 'text') {
      it.html = html;
      this.doc.modified = Date.now();
      this.cb.onChange();
    }
  }

  /** a text box lost focus: one undo step for the whole edit; drop empty boxes */
  commitTextEdit() {
    const t = this.textEditBefore;
    if (!t) return;
    this.syncTextFromDom();
    this.textEditBefore = null;
    const it = this.items.find((i) => i.id === t.id) as TextItem | undefined;
    const old = t.before.items.find((i) => i.id === t.id) as TextItem | undefined;
    if (it && !it.verse && isBlankHtml(it.html)) {
      this.items = this.items.filter((i) => i.id !== t.id);
      // a box that was created and left empty leaves no trace in the history
      const top = this.undoStack[this.undoStack.length - 1];
      if (top && !top.before.items.some((i) => i.id === t.id) && top.after.items.some((i) => i.id === t.id)) {
        this.undoStack.pop();
        this.restore(top.before);
        this.changed();
        return;
      }
      this.commit(t.before, this.snap());
      this.cb.onItems(this.items);
      return;
    }
    if (it && old && it.html !== old.html) {
      this.undoStack.push({ before: t.before, after: this.snap() });
      this.redoStack = [];
      this.changed();
    }
  }

  /** copy the text box being edited from the DOM into the model */
  private syncTextFromDom() {
    const id = this.textEditBefore?.id;
    if (!id) return;
    const it = this.items.find((i) => i.id === id);
    const body = this.world.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"] .body`);
    if (it && it.type === 'text' && body && body.innerHTML !== it.html) it.html = body.innerHTML;
  }

  deleteItem(id: string) {
    this.commitTextEdit();
    this.commit(this.snap(), { strokes: this.strokes, items: this.items.filter((i) => i.id !== id) });
    if (this.sel?.items.has(id)) this.clearSelection();
  }

  openVerseOfSelection() {
    const it = this.sel && this.items.find((i) => this.sel!.items.has(i.id) && i.type === 'text' && i.verse);
    if (it && it.type === 'text') this.cb.openVerse?.(it);
  }

  /** drop position (client coords) -> page coords */
  clientToPage(clientX: number, clientY: number) {
    const p = this.local({ clientX, clientY });
    return this.screenToPage(p.x, p.y);
  }

  // ------------------------------------------------------------------ rendering

  private schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.staticDirty) this.renderStatic();
      if (this.liveDirty) this.renderLive();
    });
  }

  private prepare(ctx: CanvasRenderingContext2D) {
    const z = this.view.zoom * this.dpr;
    ctx.setTransform(z, 0, 0, z, -this.view.x * z, -this.view.y * z);
  }

  /** transform for the static layer: the view it was rendered for, plus the margin */
  private prepareStatic(ctx: CanvasRenderingContext2D) {
    const rv = this.rv;
    const z = rv.zoom * this.dpr;
    const m = this.margin * this.dpr;
    ctx.setTransform(z, 0, 0, z, -rv.x * z + m, -rv.y * z + m);
  }

  private visible(): BBox {
    const z = this.view.zoom;
    return { x0: this.view.x, y0: this.view.y, x1: this.view.x + this.w / z, y1: this.view.y + this.h / z };
  }

  private hiddenForDrag(): Set<number> | null {
    const g = this.gesture;
    if (this.sel && (g?.kind === 'move' || g?.kind === 'scale')) return this.sel.strokes;
    return null;
  }

  private renderStatic() {
    this.staticDirty = false;
    clearTimeout(this.settleTimer);
    this.world.style.willChange = '';
    this.rv = { ...this.view };
    this.staticCanvas.style.transform = '';
    this.hlCanvas.style.transform = '';
    const ctx = this.sctx;
    const hctx = this.hctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.staticCanvas.width, this.staticCanvas.height);
    hctx.setTransform(1, 0, 0, 1, 0, 0);
    hctx.clearRect(0, 0, this.hlCanvas.width, this.hlCanvas.height);
    if (!this.doc) return;
    this.prepareStatic(ctx);
    this.prepareStatic(hctx);
    const v = this.visible();
    const mz = this.margin / this.view.zoom;
    const vis: BBox = { x0: v.x0 - mz, y0: v.y0 - mz, x1: v.x1 + mz, y1: v.y1 + mz };
    const hidden = this.hiddenForDrag();
    const page = this.pageColor;
    let hl = false;
    for (const s of this.strokes) {
      if (!intersects(s.bbox, vis) || hidden?.has(s.id)) continue;
      if (s.style === 'highlighter') {
        drawStroke(hctx, s, page);
        hl = true;
      } else drawStroke(ctx, s, page);
    }
    // an empty blended layer still costs the graphics chip work, so hide it when unused
    this.hlCanvas.style.display = hl ? '' : 'none';
  }

  private renderLive() {
    this.liveDirty = false;
    const g0 = this.gesture;
    if (g0?.kind !== 'draw' && this.liveCanvas.style.mixBlendMode) this.liveCanvas.style.mixBlendMode = '';
    const needed =
      !!this.doc &&
      (!!this.sel || (!!g0 && g0.kind !== 'pan') || (!!this.hover && this.tool.kind === 'eraser'));
    // nothing on the live layer before or now: skip clearing a full-screen canvas every frame
    if (!needed && !this.liveHasContent) return;
    this.liveHasContent = needed;
    const ctx = this.lctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);
    if (!this.doc) return;
    this.prepare(ctx);
    const z = this.view.zoom;
    const g = this.gesture;
    const page = this.pageColor;
    if (g?.kind === 'draw') {
      g.box = null;
      this.drawLiveStroke(g);
      this.prepare(ctx);
    } else if (g?.kind === 'shape') {
      for (const s of this.shapeStrokes(g)) drawStroke(ctx, s, page);
    } else if (g?.kind === 'lasso') {
      ctx.beginPath();
      for (let i = 0; i < g.poly.length; i += 2) ctx.lineTo(g.poly[i], g.poly[i + 1]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(59,91,219,0.06)';
      ctx.fill();
      ctx.setLineDash([6 / z, 5 / z]);
      ctx.lineWidth = 1.5 / z;
      ctx.strokeStyle = '#3b5bdb';
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (this.sel) {
      let { x0, y0, x1, y1 } = this.sel.bbox;
      if (g?.kind === 'move' || g?.kind === 'scale') {
        const dx = g.kind === 'move' ? g.dx : 0,
          dy = g.kind === 'move' ? g.dy : 0;
        const f = g.kind === 'scale' ? g.f : 1;
        const ox = g.kind === 'scale' ? g.ax : 0,
          oy = g.kind === 'scale' ? g.ay : 0;
        ctx.save();
        ctx.translate(dx, dy);
        ctx.translate(ox, oy);
        ctx.scale(f, f);
        ctx.translate(-ox, -oy);
        for (const s of this.strokes) if (this.sel.strokes.has(s.id)) drawStroke(ctx, s, page);
        ctx.restore();
        x0 = ox + (x0 - ox) * f + dx;
        y0 = oy + (y0 - oy) * f + dy;
        x1 = ox + (x1 - ox) * f + dx;
        y1 = oy + (y1 - oy) * f + dy;
      }
      const pad = 4 / z;
      ctx.setLineDash([5 / z, 4 / z]);
      ctx.lineWidth = 1.25 / z;
      ctx.strokeStyle = '#3b5bdb';
      ctx.strokeRect(x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad);
      ctx.setLineDash([]);
      // resize handle: a round knob, easy to see and to grab with a finger
      ctx.beginPath();
      ctx.arc(x1, y1, 9 / z, 0, Math.PI * 2);
      ctx.fillStyle = '#3b5bdb';
      ctx.fill();
      ctx.lineWidth = 2.5 / z;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    if (this.hover && (this.tool.kind === 'eraser' || g?.kind === 'erase')) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.beginPath();
      ctx.arc(this.hover.x, this.hover.y, this.tool.eraserSize / 2, 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(120,120,120,0.9)';
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fill();
      ctx.stroke();
    }
  }

  /** redraw everything (e.g. after the page colour changed) */
  invalidate() {
    this.staticDirty = this.liveDirty = true;
    this.schedule();
  }
}

function xy(p: { x: number; y: number }): [number, number] {
  return [p.x, p.y];
}

function isEditable(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
}

export function isBlankHtml(html: string) {
  return html.replace(/<br\s*\/?>|&nbsp;|<\/?(div|p|span|b|i|u|strong|em)[^>]*>/gi, '').trim() === '';
}
