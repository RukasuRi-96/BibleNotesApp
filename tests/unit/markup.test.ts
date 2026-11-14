import { describe, expect, it } from 'vitest';
import { compileVerseRules, parseModuleLink, plainVerse, renderVerse } from '../../src/lib/bible/markup';

const on = { strongs: true, redLetter: true, notes: true };
const off = { strongs: false, redLetter: false, notes: false };

describe('MySword markup', () => {
  // real samples taken from MySword modules
  const kjv316 =
    '<FR>For<WG1063> God<WG2316> so<WG3779> loved<WG25> the world<WG2889>, that<WG5620> he gave<WG1325><Fr>';
  const net11 = '<TS>The Creation of the World<Ts> In the beginning God created the heavens and the earth.<CM>';
  const neu = '(3) Viele gibt es: „Selbst Gott rettet ihn nicht mehr!“♪ <RF>♪ steht für <i>Sela</i>.<Rf>';

  it('renders Strong numbers and red letters', () => {
    const r = renderVerse(kjv316, on);
    expect(r.html).toContain('<span class="wj">For<sup class="sn" data-s="G1063">G1063</sup>');
    expect(r.html.endsWith('</span>')).toBe(true);
    expect(renderVerse(kjv316, off).html).toBe('<span>For God so loved the world, that he gave</span>');
  });

  it('extracts headings and paragraph ends', () => {
    const r = renderVerse(net11, on);
    expect(r.headings).toEqual(['The Creation of the World']);
    expect(r.html.trim()).toBe('In the beginning God created the heavens and the earth.');
    expect(r.paragraphEnd).toBe(true);
  });

  it('turns notes into markers', () => {
    const r = renderVerse(neu, on);
    expect(r.html).toContain('class="note"');
    expect(r.html).not.toContain('steht für <i>');
    expect(renderVerse(neu, off).html).not.toContain('note');
  });

  it('drops unknown or dangerous tags', () => {
    const r = renderVerse('a<script>alert(1)</script>b<img src=x onerror=alert(1)>c<span onclick="x" style="color:red">d</span>', on);
    expect(r.html).not.toMatch(/script|img|onclick|onerror/);
    expect(r.html).toContain('<span style="color:red">d</span>');
  });

  it('plain text for copying', () => {
    expect(plainVerse(kjv316)).toBe('For God so loved the world, that he gave');
    expect(plainVerse(net11)).toBe('In the beginning God created the heavens and the earth.');
    expect(plainVerse(neu)).toBe('(3) Viele gibt es: „Selbst Gott rettet ihn nicht mehr!“♪');
    expect(plainVerse('Tom &amp; Jerry')).toBe('Tom & Jerry');
  });

  it('applies MySword verse rules', () => {
    const rules = compileVerseRules("([^=\"\"_])HERR\t$1H<span style='font-size:0.8em'>ERR</span>");
    const r = renderVerse('Der HERR ist mein Hirte', off, rules);
    expect(r.html).toBe('Der H<span style="font-size:0.8em">ERR</span> ist mein Hirte');
    expect(plainVerse('Der HERR ist', rules)).toBe('Der HERR ist');
  });

  it('parses module links', () => {
    expect(parseModuleLink('#sG25')).toEqual({ kind: 'strong', id: 'G25' });
    expect(parseModuleLink('#dG0025')).toEqual({ kind: 'strong', id: 'G25' });
    expect(parseModuleLink('#G26')).toEqual({ kind: 'strong', id: 'G26' });
    expect(parseModuleLink('#b40.24.12')).toEqual({ kind: 'verse', book: 40, chapter: 24, verse: 12 });
    expect(parseModuleLink('#dAaron')).toEqual({ kind: 'dict', word: 'Aaron' });
  });
});
