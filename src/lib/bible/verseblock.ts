// The text of selected verses, for verse blocks in a note and for copying.
// Verses that are not next to each other (e.g. 3 and 20) are separated by "....." so the
// gap in the passage is visible.

import type { VerseMeta } from '../ink/model';
import type { Verse } from '../types';
import { formatVerseList, verseRanges, type BookLang } from './books';
import { escapeHtml, plainVerse, type VerseRule } from './markup';

/** what is shown between verses that are not next to each other */
export const VERSE_GAP = '.....';

export interface Version {
  /** module / source id */
  id: string;
  abbreviation: string;
  rules?: VerseRule[];
}

/** the chosen verses, in runs of neighbouring verse numbers (each run without the verses this version lacks) */
export function verseGroups(verses: number[], data: Verse[]): Verse[][] {
  return verseRanges(verses)
    .map(([a, b]) => data.filter((d) => d.v >= a && d.v <= b).sort((x, y) => x.v - y.v))
    .filter((g) => g.length > 0);
}

/** A verse block for a note: reference information, its HTML and plain text. */
export function verseBlock(
  version: Version,
  book: number,
  chapter: number,
  verses: number[],
  data: Verse[],
  lang: BookLang,
): { meta: VerseMeta; html: string; text: string } {
  const rules = version.rules ?? [];
  const groups = verseGroups(verses, data);
  const html = groups
    .map((g) => '<p>' + g.map((d) => `<sup>${d.v}</sup>${escapeHtml(plainVerse(d.t, rules))}`).join(' ') + '</p>')
    .join(`<p class="gap">${VERSE_GAP}</p>`);
  const text = groups.map((g) => g.map((d) => `${d.v} ${plainVerse(d.t, rules)}`).join(' ')).join(`\n${VERSE_GAP}\n`);
  const meta: VerseMeta = {
    ref: formatVerseList(book, chapter, verses, lang),
    version: version.abbreviation,
    source: version.id,
    book,
    chapter,
    verses: [...verses].sort((a, b) => a - b),
  };
  return { meta, html: html || '<p></p>', text };
}

/** "John 3:16–17 (KJV)" and the verse text, for the clipboard. A single verse has no number. */
export function verseCopy(
  version: Version,
  book: number,
  chapter: number,
  verses: number[],
  data: Verse[],
  lang: BookLang,
): { plain: string; html: string } {
  const rules = version.rules ?? [];
  const groups = verseGroups(verses, data);
  const ref = `${formatVerseList(book, chapter, verses, lang)} (${version.abbreviation})`;
  const one = groups.length === 1 && groups[0].length === 1;
  const plain = groups
    .map((g) => g.map((d) => (one ? '' : `${d.v} `) + plainVerse(d.t, rules)).join(' '))
    .join(`\n${VERSE_GAP}\n`);
  const html =
    `<p><b>${escapeHtml(ref)}</b><br>` +
    groups
      .map((g) => g.map((d) => (one ? '' : `<sup>${d.v}</sup>`) + escapeHtml(plainVerse(d.t, rules))).join(' '))
      .join(`<br>${VERSE_GAP}<br>`) +
    '</p>';
  return { plain: `${ref}\n${plain}`, html };
}
