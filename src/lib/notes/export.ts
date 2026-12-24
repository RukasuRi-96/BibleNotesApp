// Exporting a note so it can go into OneNote (or anywhere else):
//   * as a picture on the clipboard  -> in OneNote just press Ctrl+V
//   * as a PDF                       -> in OneNote: Insert → File Printout (you can write on it)
//   * as a PNG picture file
// The note is rendered exactly as it looks: paper, pictures, typed text, verse blocks and ink.

import { itemBBox, intersects, union } from '../ink/geometry';
import type { BBox, NoteDoc, PageColor } from '../ink/model';
import { drawStroke, highlightBlend, isDarkPage, PAGE_COLORS } from '../ink/render';

export interface ExportOptions {
  /** print on white paper even if the note uses dark/black paper */
  whitePaper: boolean;
}

const PAD = 32;

/** the area of the page that has content */
export function contentBounds(doc: NoteDoc): BBox {
  let b: BBox | null = null;
  for (const s of doc.strokes) b = union(b, s.bbox);
  for (const it of doc.items) b = union(b, itemBBox(it));
  if (!b) return { x0: 0, y0: 0, x1: 800, y1: 400 };
  // keep the page's left/top edge when content starts near it, like a sheet of paper
  const x0 = Math.min(0, b.x0 - PAD);
  const y0 = Math.min(0, b.y0 - PAD);
  return { x0, y0, x1: Math.max(b.x1 + PAD, x0 + 600), y1: b.y1 + PAD };
}

const TEXT_CSS = `
*{box-sizing:border-box}
.it{position:absolute;font:16px/1.45 'Segoe UI Variable Text','Segoe UI',system-ui,-apple-system,Arial,sans-serif;color:#1d1d1f;overflow-wrap:break-word}
.body{padding:2px 4px;min-height:1.45em}
.body p{margin:0 0 .4em}.body p:last-child{margin-bottom:0}
.verse{border-left:3px solid #3b5bdb;background:rgba(59,91,219,.06);border-radius:0 6px 6px 0;padding:4px 6px 6px 8px;font-family:Cambria,Georgia,'Noto Serif',serif}
.verse sup{color:#3b5bdb;font-weight:600;font-size:.7em;margin-right:2px}
.lines .body sup:not(:first-child)::before{content:"\\A";white-space:pre}
.verse .body p.gap{opacity:.7;font-weight:700;letter-spacing:.3em;line-height:1.1;margin:0 0 .4em}
.vref{font:600 13px 'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;color:#3b5bdb;padding:3px 4px 4px 16px}
.vref span{margin-left:6px;font-weight:500;opacity:.75;font-size:11px;letter-spacing:.04em}
.short .body{max-height:calc(3*1.45em + 4px);overflow:hidden;-webkit-mask-image:linear-gradient(to bottom,#000 50%,transparent);mask-image:linear-gradient(to bottom,#000 50%,transparent)}
.closed{padding-bottom:0}
.dark .it{filter:invert(1) hue-rotate(180deg)}
`;

/** Typed text and verse blocks, drawn through an SVG foreignObject (keeps all formatting). */
async function textLayer(doc: NoteDoc, region: BBox, wPx: number, hPx: number, dark: boolean): Promise<HTMLImageElement | null> {
  const items = doc.items.filter((i) => i.type === 'text' && intersects(itemBBox(i), region));
  if (!items.length) return null;
  const w = region.x1 - region.x0;
  const h = region.y1 - region.y0;
  const root = document.createElement('div');
  root.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  root.className = dark ? 'dark' : '';
  root.setAttribute('style', `position:relative;width:${w}px;height:${h}px`);
  const style = document.createElement('style');
  style.textContent = TEXT_CSS;
  root.appendChild(style);
  for (const it of items) {
    if (it.type !== 'text') continue;
    const box = document.createElement('div');
    box.className = it.verse ? `it verse${it.fold ? ' ' + it.fold : ''}${it.lines ? ' lines' : ''}` : 'it';
    box.setAttribute('style', `left:${it.x - region.x0}px;top:${it.y - region.y0}px;width:${it.w}px`);
    if (it.verse) {
      const ref = document.createElement('div');
      ref.className = 'vref';
      ref.textContent = it.verse.ref;
      const ver = document.createElement('span');
      ver.textContent = it.verse.version;
      ref.appendChild(ver);
      box.appendChild(ref);
    }
    if (it.fold !== 'closed') {
      const body = document.createElement('div');
      body.className = 'body';
      body.innerHTML = it.html;
      box.appendChild(body);
    }
    root.appendChild(box);
  }
  const xhtml = new XMLSerializer().serializeToString(root);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${wPx}" height="${hPx}" viewBox="0 0 ${w} ${h}">` +
    `<foreignObject x="0" y="0" width="${w}" height="${h}">${xhtml}</foreignObject></svg>`;
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  return img;
}

function drawLines(ctx: CanvasRenderingContext2D, doc: NoteDoc, region: BBox, page: PageColor) {
  if (doc.background === 'plain') return;
  const dark = isDarkPage(page);
  const color = dark ? 'rgba(150,175,220,0.2)' : 'rgba(80,130,200,0.22)';
  const step = doc.background === 'dots' ? 24 : 32;
  ctx.save();
  ctx.fillStyle = color;
  const x0 = Math.floor(region.x0 / step) * step;
  const y0 = Math.floor(region.y0 / step) * step;
  if (doc.background === 'dots') {
    for (let y = y0; y < region.y1; y += step) for (let x = x0; x < region.x1; x += step) ctx.fillRect(x, y, 1.6, 1.6);
  } else {
    for (let y = y0 + step - 1; y < region.y1; y += step) ctx.fillRect(region.x0, y, region.x1 - region.x0, 1);
    if (doc.background === 'grid') for (let x = x0 + step - 1; x < region.x1; x += step) ctx.fillRect(x, region.y0, 1, region.y1 - region.y0);
  }
  ctx.restore();
}

/** Render a region of the note (page units) at `scale` pixels per unit. */
export async function renderRegion(doc: NoteDoc, region: BBox, scale: number, opts: ExportOptions): Promise<HTMLCanvasElement> {
  const wPx = Math.max(1, Math.round((region.x1 - region.x0) * scale));
  const hPx = Math.max(1, Math.round((region.y1 - region.y0) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = wPx;
  canvas.height = hPx;
  const ctx = canvas.getContext('2d')!;
  const page: PageColor = opts.whitePaper ? 'white' : doc.pageColor;
  ctx.fillStyle = PAGE_COLORS[page];
  ctx.fillRect(0, 0, wPx, hPx);
  const toPage = () => ctx.setTransform(scale, 0, 0, scale, -region.x0 * scale, -region.y0 * scale);
  toPage();
  drawLines(ctx, doc, region, page);

  // pictures
  for (const it of doc.items) {
    if (it.type !== 'image' || !intersects(itemBBox(it), region)) continue;
    const a = doc.assets.get(it.asset);
    if (!a) continue;
    try {
      const bmp = await createImageBitmap(new Blob([a.data as BlobPart], { type: a.mime }));
      ctx.drawImage(bmp, it.x, it.y, it.w, it.h);
      bmp.close();
    } catch {
      /* unreadable picture – skip */
    }
  }

  // typed text and verse blocks
  const text = await textLayer(doc, region, wPx, hPx, isDarkPage(page));
  if (text) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(text, 0, 0, wPx, hPx);
    toPage();
  }

  // ink on top (highlighters underneath the pen ink)
  // like on screen, highlighters are blended with the paper, so the words under them stay readable
  ctx.globalCompositeOperation = highlightBlend(page);
  for (const s of doc.strokes) if (s.style === 'highlighter' && intersects(s.bbox, region)) drawStroke(ctx, s, page);
  ctx.globalCompositeOperation = 'source-over';
  for (const s of doc.strokes) if (s.style !== 'highlighter' && intersects(s.bbox, region)) drawStroke(ctx, s, page);
  return canvas;
}

function canvasBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), type, quality));
}

/** The whole note as one PNG (limited to ~40 megapixels). */
export async function notePng(doc: NoteDoc, opts: ExportOptions): Promise<Blob> {
  const b = contentBounds(doc);
  const w = b.x1 - b.x0,
    h = b.y1 - b.y0;
  const scale = Math.max(0.5, Math.min(2, Math.sqrt(40e6 / (w * h)), 30000 / h));
  const c = await renderRegion(doc, b, scale, opts);
  return canvasBlob(c, 'image/png');
}

// ------------------------------------------------------------------ PDF

interface PdfImage {
  jpeg: Uint8Array;
  wPx: number;
  hPx: number;
  /** placement on the page in points (origin bottom-left) */
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PdfPage {
  wPt: number;
  hPt: number;
  images: PdfImage[];
}

/** Minimal PDF writer: pages made of JPEG images. */
export function buildPdf(pages: PdfPage[], title: string): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (b: Uint8Array | string) => {
    const u = typeof b === 'string' ? enc.encode(b) : b;
    chunks.push(u);
    len += u.length;
  };
  // object numbering: 1 catalog, 2 pages, 3 info, then per page: page, content, images…
  let next = 4;
  const plan = pages.map((p) => {
    const page = next++;
    const content = next++;
    const imgs = p.images.map(() => next++);
    return { p, page, content, imgs };
  });
  const obj = (n: number, body: () => void) => {
    offsets[n] = len;
    push(`${n} 0 obj\n`);
    body();
    push('\nendobj\n');
  };
  const pdfString = (s: string) =>
    '(' +
    [...s]
      .map((ch) => (ch.charCodeAt(0) > 126 ? '?' : ch))
      .join('')
      .replace(/[\\()]/g, (m) => '\\' + m) +
    ')';

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Count ${plan.length} /Kids [${plan.map((x) => `${x.page} 0 R`).join(' ')}] >>`));
  obj(3, () => push(`<< /Title ${pdfString(title)} /Producer (Bible Notes) >>`));
  for (const { p, page, content, imgs } of plan) {
    const xobj = imgs.map((n, i) => `/Im${i} ${n} 0 R`).join(' ');
    obj(page, () =>
      push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.wPt.toFixed(2)} ${p.hPt.toFixed(2)}] /Resources << /XObject << ${xobj} >> >> /Contents ${content} 0 R >>`,
      ),
    );
    const ops = p.images
      .map((im, i) => `q ${im.w.toFixed(3)} 0 0 ${im.h.toFixed(3)} ${im.x.toFixed(3)} ${im.y.toFixed(3)} cm /Im${i} Do Q`)
      .join('\n');
    obj(content, () => {
      push(`<< /Length ${enc.encode(ops).length} >>\nstream\n`);
      push(ops);
      push('\nendstream');
    });
    p.images.forEach((im, i) =>
      obj(imgs[i], () => {
        push(
          `<< /Type /XObject /Subtype /Image /Width ${im.wPx} /Height ${im.hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.jpeg.length} >>\nstream\n`,
        );
        push(im.jpeg);
        push('\nendstream');
      }),
    );
  }
  const xref = len;
  push(`xref\n0 ${next}\n0000000000 65535 f \n`);
  for (let n = 1; n < next; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${next} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/**
 * The note as a PDF that is one page wide (A4 width) and as long as the note –
 * so OneNote shows it as one continuous printout. Very long notes are split
 * into several pages (PDF pages are limited to 200 inches).
 */
export async function notePdf(doc: NoteDoc, opts: ExportOptions): Promise<Uint8Array> {
  const b = contentBounds(doc);
  const widthUnits = b.x1 - b.x0;
  const PAGE_W = 595.28; // A4 width in points
  const ptPerUnit = PAGE_W / widthUnits;
  const MAX_PAGE_PT = 14000;
  const pageUnits = MAX_PAGE_PT / ptPerUnit;
  const scale = Math.max(1, Math.min(3, 1700 / widthUnits)); // ≈ 200 dpi on A4
  const STRIP = Math.max(200, Math.floor(1800 / scale)); // strip height in page units
  const pages: PdfPage[] = [];
  for (let py = b.y0; py < b.y1; py += pageUnits) {
    const pEnd = Math.min(b.y1, py + pageUnits);
    const hPt = (pEnd - py) * ptPerUnit;
    const page: PdfPage = { wPt: PAGE_W, hPt, images: [] };
    for (let sy = py; sy < pEnd; sy += STRIP) {
      const sEnd = Math.min(pEnd, sy + STRIP);
      const c = await renderRegion(doc, { x0: b.x0, y0: sy, x1: b.x1, y1: sEnd }, scale, opts);
      const jpeg = new Uint8Array(await (await canvasBlob(c, 'image/jpeg', 0.9)).arrayBuffer());
      const hStrip = (sEnd - sy) * ptPerUnit;
      page.images.push({ jpeg, wPx: c.width, hPx: c.height, x: 0, y: hPt - (sy - py) * ptPerUnit - hStrip, w: PAGE_W, h: hStrip });
      c.width = c.height = 0; // free memory early
    }
    pages.push(page);
  }
  return buildPdf(pages, doc.title || 'Bible Notes');
}

/** Copy the note as a picture – paste it into OneNote with Ctrl+V. */
export async function copyNoteAsPicture(doc: NoteDoc, opts: ExportOptions): Promise<void> {
  // passing a promise keeps the click's permission while the picture is rendered
  const blob = notePng(doc, opts);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}
