// The .bnote file format – small, robust, easy to sync.
//
// A .bnote file is a ZIP archive:
//   note.json   – title, dates, page style, text/image/verse items, view state
//   ink.bin     – all pen strokes in a compact binary encoding (see below)
//   assets/…    – attached pictures (already compressed WebP/JPEG/PNG, stored as-is)
//
// ink.bin layout ("BNI1"):
//   magic "BNI1", varint strokeCount, then per stroke:
//     u8 style (0 ballpoint, 1 fountain, 2 pencil, 3 highlighter)
//     u8 flags (bit0 uniform-width shape, bit1 real pen pressure, bit2 own opacity)
//     u8 r, u8 g, u8 b
//     if bit2: u8 opacity (0..255)
//     varint width×10
//     varint pointCount
//     pointCount × (zigzag-varint Δx, zigzag-varint Δy)  – coordinates in 1/10 px, delta-coded
//     if bit1: pointCount × u8 pressure (0..255)
// Delta + varint coding stores a typical pen point in ~2–3 bytes before ZIP
// compression, so a full page of handwriting is usually well under 100 KB.

import { strToU8, strFromU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { computeBBox, nextStrokeId, type Asset, type Item, type NoteDoc, type PenStyle, type Stroke } from '../ink/model';

const STYLES: PenStyle[] = ['ballpoint', 'fountain', 'pencil', 'highlighter'];
const FORMAT = 'biblenotes-note';
const VERSION = 1;

class Writer {
  buf = new Uint8Array(1 << 16);
  len = 0;
  ensure(n: number) {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + n) size *= 2;
    const b = new Uint8Array(size);
    b.set(this.buf.subarray(0, this.len));
    this.buf = b;
  }
  u8(v: number) {
    this.ensure(1);
    this.buf[this.len++] = v & 255;
  }
  varint(v: number) {
    // unsigned, up to 2^53
    this.ensure(10);
    while (v >= 128) {
      this.buf[this.len++] = (v % 128) | 128;
      v = Math.floor(v / 128);
    }
    this.buf[this.len++] = v;
  }
  zigzag(v: number) {
    this.varint(v >= 0 ? v * 2 : -v * 2 - 1);
  }
  bytes() {
    return this.buf.slice(0, this.len);
  }
}

class Reader {
  pos = 0;
  constructor(private b: Uint8Array) {}
  u8() {
    if (this.pos >= this.b.length) throw new Error('ink.bin truncated');
    return this.b[this.pos++];
  }
  varint() {
    let v = 0,
      mul = 1,
      byte: number;
    do {
      byte = this.u8();
      v += (byte & 127) * mul;
      mul *= 128;
    } while (byte & 128);
    return v;
  }
  zigzag() {
    const v = this.varint();
    return v % 2 === 0 ? v / 2 : -(v + 1) / 2;
  }
}

export function encodeInk(strokes: Stroke[]): Uint8Array {
  const w = new Writer();
  for (const c of 'BNI1') w.u8(c.charCodeAt(0));
  w.varint(strokes.length);
  for (const s of strokes) {
    w.u8(Math.max(0, STYLES.indexOf(s.style)));
    const hasAlpha = typeof s.alpha === 'number';
    w.u8((s.shape ? 1 : 0) | (s.pressure ? 2 : 0) | (hasAlpha ? 4 : 0));
    const rgb = parseInt(s.color.slice(1, 7), 16) || 0;
    w.u8(rgb >> 16);
    w.u8(rgb >> 8);
    w.u8(rgb);
    if (hasAlpha) w.u8(Math.round(Math.min(1, Math.max(0, s.alpha!)) * 255));
    w.varint(Math.round(s.width * 10));
    const n = s.pts.length / 3;
    w.varint(n);
    let px = 0,
      py = 0;
    for (let i = 0; i < s.pts.length; i += 3) {
      const x = Math.round(s.pts[i] * 10);
      const y = Math.round(s.pts[i + 1] * 10);
      w.zigzag(x - px);
      w.zigzag(y - py);
      px = x;
      py = y;
    }
    if (s.pressure) for (let i = 2; i < s.pts.length; i += 3) w.u8(Math.round(Math.min(1, Math.max(0, s.pts[i])) * 255));
  }
  return w.bytes();
}

export function decodeInk(bytes: Uint8Array): Stroke[] {
  const r = new Reader(bytes);
  const magic = String.fromCharCode(r.u8(), r.u8(), r.u8(), r.u8());
  if (magic !== 'BNI1') throw new Error('Unknown ink format');
  const count = r.varint();
  const out: Stroke[] = [];
  for (let k = 0; k < count; k++) {
    const style = STYLES[r.u8()] ?? 'ballpoint';
    const flags = r.u8();
    const rgb = (r.u8() << 16) | (r.u8() << 8) | r.u8();
    const alpha = flags & 4 ? r.u8() / 255 : undefined;
    const width = r.varint() / 10;
    const n = r.varint();
    const pts = new Float32Array(n * 3);
    let x = 0,
      y = 0;
    for (let i = 0; i < n; i++) {
      x += r.zigzag();
      y += r.zigzag();
      pts[i * 3] = x / 10;
      pts[i * 3 + 1] = y / 10;
      pts[i * 3 + 2] = 0.5;
    }
    const pressure = (flags & 2) !== 0;
    if (pressure) for (let i = 0; i < n; i++) pts[i * 3 + 2] = r.u8() / 255;
    out.push({
      id: nextStrokeId(),
      style,
      color: '#' + rgb.toString(16).padStart(6, '0'),
      width,
      shape: (flags & 1) !== 0,
      pressure,
      pts,
      ...(alpha !== undefined ? { alpha } : {}),
      bbox: computeBBox(pts, width),
    });
  }
  return out;
}

interface NoteJson {
  format: string;
  version: number;
  title: string;
  created: number;
  modified: number;
  background: NoteDoc['background'];
  pageColor: NoteDoc['pageColor'];
  view: NoteDoc['view'];
  items: Item[];
  assets: { id: string; mime: string; file: string }[];
}

const EXT: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' };

export function encodeNote(doc: NoteDoc): Uint8Array {
  const used = new Set(doc.items.filter((i) => i.type === 'image').map((i) => (i as { asset: string }).asset));
  const assets = [...doc.assets.values()].filter((a) => used.has(a.id));
  const json: NoteJson = {
    format: FORMAT,
    version: VERSION,
    title: doc.title,
    created: doc.created,
    modified: doc.modified,
    background: doc.background,
    pageColor: doc.pageColor,
    view: { x: round1(doc.view.x), y: round1(doc.view.y), zoom: Math.round(doc.view.zoom * 1000) / 1000 },
    items: doc.items.map((i) => ({ ...i, x: round1(i.x), y: round1(i.y), w: round1(i.w), h: round1(i.h) })),
    assets: assets.map((a) => ({ id: a.id, mime: a.mime, file: `assets/${a.id}.${EXT[a.mime] ?? 'bin'}` })),
  };
  const files: Zippable = {
    'note.json': [strToU8(JSON.stringify(json)), { level: 6 }],
    'ink.bin': [encodeInk(doc.strokes), { level: 6 }],
  };
  for (const a of json.assets) {
    files[a.file] = [doc.assets.get(a.id)!.data, { level: 0 }];
  }
  return zipSync(files, { mtime: new Date(doc.modified) });
}

export function decodeNote(bytes: Uint8Array): NoteDoc {
  const files = unzipSync(bytes);
  const raw = files['note.json'];
  if (!raw) throw new Error('Not a Bible Notes file (note.json missing)');
  const json = JSON.parse(strFromU8(raw)) as NoteJson;
  if (json.format !== FORMAT) throw new Error('Not a Bible Notes file');
  if (json.version > VERSION) throw new Error('This note was saved by a newer version of Bible Notes. Please update the app.');
  const assets = new Map<string, Asset>();
  for (const a of json.assets ?? []) {
    const data = files[a.file];
    if (data) assets.set(a.id, { id: a.id, mime: a.mime, data });
  }
  return {
    title: json.title ?? '',
    created: json.created ?? Date.now(),
    modified: json.modified ?? Date.now(),
    background: json.background ?? 'ruled',
    pageColor: json.pageColor ?? 'white',
    view: json.view ?? { x: 0, y: 0, zoom: 1 },
    items: (json.items ?? []).filter((i) => i && (i.type === 'text' || i.type === 'image')),
    strokes: files['ink.bin'] ? decodeInk(files['ink.bin']) : [],
    assets,
  };
}

function round1(v: number) {
  return Math.round(v * 10) / 10;
}
