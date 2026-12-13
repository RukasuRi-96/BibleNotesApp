import { describe, expect, it } from 'vitest';
import { VERSE_GAP, verseBlock, verseCopy, verseGroups } from '../../src/lib/bible/verseblock';

const data = Array.from({ length: 25 }, (_, i) => ({ v: i + 1, t: `Text ${i + 1}.` }));
const kjv = { id: 'kjv.bbl.mybible', abbreviation: 'KJV' };

describe('verse blocks', () => {
  it('groups neighbouring verses', () => {
    expect(verseGroups([20, 3, 4], data).map((g) => g.map((d) => d.v))).toEqual([[3, 4], [20]]);
    // a verse a version lacks does not split the passage
    const gappy = data.filter((d) => d.v !== 21);
    expect(verseGroups([20, 21, 22], gappy).map((g) => g.map((d) => d.v))).toEqual([[20, 22]]);
  });

  it('puts "....." between verses that are not next to each other', () => {
    const b = verseBlock(kjv, 43, 3, [20, 3], data, 'en');
    expect(b.html).toBe(`<p><sup>3</sup>Text 3.</p><p class="gap">${VERSE_GAP}</p><p><sup>20</sup>Text 20.</p>`);
    expect(b.text).toBe(`3 Text 3.\n${VERSE_GAP}\n20 Text 20.`);
    expect(b.meta).toEqual({ ref: 'John 3:3,20', version: 'KJV', source: 'kjv.bbl.mybible', book: 43, chapter: 3, verses: [3, 20] });
  });

  it('keeps neighbouring verses in one paragraph', () => {
    const b = verseBlock(kjv, 43, 3, [16, 17], data, 'en');
    expect(b.html).toBe('<p><sup>16</sup>Text 16. <sup>17</sup>Text 17.</p>');
    expect(b.meta.ref).toBe('John 3:16–17');
  });

  it('copies with the gap too', () => {
    const c = verseCopy(kjv, 43, 3, [3, 4, 20], data, 'en');
    expect(c.plain).toBe(`John 3:3–4,20 (KJV)\n3 Text 3. 4 Text 4.\n${VERSE_GAP}\n20 Text 20.`);
    expect(c.html).toContain(`<br>${VERSE_GAP}<br>`);
    expect(verseCopy(kjv, 43, 3, [16], data, 'en').plain).toBe('John 3:16 (KJV)\nText 16.');
  });
});
