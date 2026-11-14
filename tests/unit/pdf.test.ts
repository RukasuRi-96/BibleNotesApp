import { describe, expect, it } from 'vitest';
import { buildPdf } from '../../src/lib/notes/export';

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

describe('PDF writer', () => {
  it('writes a valid structure with correct cross-reference offsets', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
    const pdf = buildPdf(
      [
        {
          wPt: 595.28,
          hPt: 1200,
          images: [
            { jpeg: fakeJpeg, wPx: 10, hPx: 10, x: 0, y: 600, w: 595.28, h: 600 },
            { jpeg: fakeJpeg, wPx: 10, hPx: 10, x: 0, y: 0, w: 595.28, h: 600 },
          ],
        },
        { wPt: 595.28, hPt: 300, images: [{ jpeg: fakeJpeg, wPx: 10, hPx: 5, x: 0, y: 0, w: 595.28, h: 300 }] },
      ],
      'Sunday (John 3)',
    );
    const s = latin1(pdf);
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('/Count 2');
    expect(s).toContain('/Title (Sunday \\(John 3\\))');
    // every xref entry must point at "<n> 0 obj"
    const startxref = parseInt(/startxref\n(\d+)/.exec(s)![1], 10);
    expect(s.slice(startxref, startxref + 4)).toBe('xref');
    const entries = s.slice(startxref).split('\n').slice(3).filter((l) => / 00000 n $/.test(l));
    expect(entries.length).toBe(10); // catalog, pages, info + 2×(page, content) + 3 images
    entries.forEach((line, i) => {
      const off = parseInt(line.slice(0, 10), 10);
      expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
    });
    // stream lengths match
    for (const m of s.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
      const start = m.index! + m[0].length;
      expect(s.slice(start + parseInt(m[1], 10), start + parseInt(m[1], 10) + 10)).toBe('\nendstream');
    }
  });
});
