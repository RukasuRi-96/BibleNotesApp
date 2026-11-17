import { describe, expect, it } from 'vitest';
import { decodeInk, decodeNote, encodeInk, encodeNote } from '../../src/lib/notes/format';
import { makeStroke, newDoc } from '../../src/lib/ink/model';

function handwriting(n: number, seed = 1) {
  // pseudo-random wobbly stroke like real pen input
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const pts: number[] = [];
  let x = 100 + rnd() * 600,
    y = 100 + rnd() * 900;
  for (let i = 0; i < n; i++) {
    x += (rnd() - 0.3) * 3;
    y += (rnd() - 0.5) * 3;
    pts.push(x, y, 0.3 + rnd() * 0.5);
  }
  return new Float32Array(pts);
}

describe('ink encoding', () => {
  it('round-trips strokes with 0.1px precision', () => {
    const strokes = [
      makeStroke({ style: 'fountain', color: '#1a2b3c', width: 2.5, shape: false, pressure: true, pts: handwriting(50) }),
      makeStroke({ style: 'highlighter', color: '#ffeb3b', width: 16, shape: true, pressure: false, pts: new Float32Array([-5, -7, 0.5, 300.04, 20.06, 0.5]) }),
    ];
    const back = decodeInk(encodeInk(strokes));
    expect(back).toHaveLength(2);
    expect(back[0].style).toBe('fountain');
    expect(back[0].color).toBe('#1a2b3c');
    expect(back[0].width).toBe(2.5);
    expect(back[0].pressure).toBe(true);
    for (let i = 0; i < strokes[0].pts.length; i++) {
      expect(Math.abs(back[0].pts[i] - strokes[0].pts[i])).toBeLessThan(i % 3 === 2 ? 0.003 : 0.051);
    }
    expect(back[1].shape).toBe(true);
    expect(back[1].pts[0]).toBeCloseTo(-5, 5);
    expect(back[1].pts[3]).toBeCloseTo(300, 1);
  });

  it('keeps the strength of a highlighter stroke', () => {
    const pts = new Float32Array([10, 10, 0.5, 80, 12, 0.5]);
    const strokes = [
      makeStroke({ style: 'highlighter', color: '#ffe11a', width: 18, shape: false, pressure: true, pts, alpha: 0.25 }),
      makeStroke({ style: 'highlighter', color: '#ffe11a', width: 18, shape: false, pressure: true, pts }),
      makeStroke({ style: 'ballpoint', color: '#000000', width: 2, shape: false, pressure: true, pts }),
    ];
    const back = decodeInk(encodeInk(strokes));
    expect(back[0].alpha).toBeCloseTo(0.25, 2);
    expect(back[1].alpha).toBeUndefined();
    expect(back[2].alpha).toBeUndefined();
    expect(back[2].pts[3]).toBeCloseTo(80, 1);
  });

  it('is compact: a page of handwriting is small', () => {
    const doc = newDoc('Size test');
    for (let i = 0; i < 600; i++) {
      doc.strokes.push(makeStroke({ style: 'ballpoint', color: '#000000', width: 2, shape: false, pressure: true, pts: handwriting(60, i + 7) }));
    }
    const bytes = encodeNote(doc);
    // 600 strokes x 60 points = 36 000 points
    expect(bytes.length).toBeLessThan(160_000);
  });
});

describe('note container', () => {
  it('round-trips a note with text, verse and image', () => {
    const doc = newDoc('Sunday Service');
    doc.background = 'grid';
    doc.view = { x: 10, y: 200, zoom: 1.25 };
    doc.items.push({ id: 't1', type: 'text', x: 40, y: 60, w: 400, h: 50, html: '<b>Grace</b> alone' });
    doc.items.push({
      id: 'v1',
      type: 'text',
      x: 40,
      y: 140,
      w: 420,
      h: 80,
      html: '<sup>16</sup> For God so loved the world',
      verse: { ref: 'John 3:16', version: 'KJV', source: 'kjv.bbl.mybible', book: 43, chapter: 3, verses: [16] },
    });
    doc.assets.set('a1', { id: 'a1', mime: 'image/webp', data: new Uint8Array([1, 2, 3, 4]) });
    doc.assets.set('unused', { id: 'unused', mime: 'image/png', data: new Uint8Array([9]) });
    doc.items.push({ id: 'img', type: 'image', x: 0, y: 300, w: 200, h: 100, asset: 'a1' });
    doc.strokes.push(makeStroke({ style: 'ballpoint', color: '#0000ff', width: 2, shape: false, pressure: false, pts: handwriting(10) }));

    const back = decodeNote(encodeNote(doc));
    expect(back.title).toBe('Sunday Service');
    expect(back.background).toBe('grid');
    expect(back.view.zoom).toBe(1.25);
    expect(back.items).toHaveLength(3);
    expect(back.items[1]).toMatchObject({ verse: { ref: 'John 3:16', book: 43 } });
    expect([...back.assets.keys()]).toEqual(['a1']); // unused pictures are not saved
    expect(Array.from(back.assets.get('a1')!.data)).toEqual([1, 2, 3, 4]);
    expect(back.strokes).toHaveLength(1);
    expect(back.strokes[0].pressure).toBe(false);
  });

  it('rejects other files', () => {
    expect(() => decodeNote(new Uint8Array([1, 2, 3]))).toThrow();
  });
});
