// Book names (English + German), abbreviations, USFM codes and reference parsing.
// Books are numbered 1..66 in the Protestant canon order, as in MySword.

export type BookLang = 'en' | 'de';

interface BookDef {
  en: string;
  enShort: string;
  de: string;
  deShort: string;
  usfm: string;
  chapters: number;
  aliases?: string[];
}

const B: BookDef[] = [
  { en: 'Genesis', enShort: 'Gen', de: '1. Mose', deShort: '1Mo', usfm: 'GEN', chapters: 50, aliases: ['gn', 'ge', 'genesis', '1mose', '1mos'] },
  { en: 'Exodus', enShort: 'Exod', de: '2. Mose', deShort: '2Mo', usfm: 'EXO', chapters: 40, aliases: ['ex', 'exo', '2mose', '2mos'] },
  { en: 'Leviticus', enShort: 'Lev', de: '3. Mose', deShort: '3Mo', usfm: 'LEV', chapters: 27, aliases: ['lv', 'levitikus', '3mose', '3mos'] },
  { en: 'Numbers', enShort: 'Num', de: '4. Mose', deShort: '4Mo', usfm: 'NUM', chapters: 36, aliases: ['nm', 'nb', 'numeri', '4mose', '4mos'] },
  { en: 'Deuteronomy', enShort: 'Deut', de: '5. Mose', deShort: '5Mo', usfm: 'DEU', chapters: 34, aliases: ['dt', 'deu', 'deuteronomium', '5mose', '5mos'] },
  { en: 'Joshua', enShort: 'Josh', de: 'Josua', deShort: 'Jos', usfm: 'JOS', chapters: 24, aliases: ['jos', 'jsh'] },
  { en: 'Judges', enShort: 'Judg', de: 'Richter', deShort: 'Ri', usfm: 'JDG', chapters: 21, aliases: ['jdg', 'jg', 'jdgs'] },
  { en: 'Ruth', enShort: 'Ruth', de: 'Rut', deShort: 'Rut', usfm: 'RUT', chapters: 4, aliases: ['rt', 'rth', 'ruth'] },
  { en: '1 Samuel', enShort: '1Sam', de: '1. Samuel', deShort: '1Sam', usfm: '1SA', chapters: 31, aliases: ['1sa', '1sm', '1s'] },
  { en: '2 Samuel', enShort: '2Sam', de: '2. Samuel', deShort: '2Sam', usfm: '2SA', chapters: 24, aliases: ['2sa', '2sm', '2s'] },
  { en: '1 Kings', enShort: '1Kgs', de: '1. Könige', deShort: '1Kön', usfm: '1KI', chapters: 22, aliases: ['1ki', '1kg', '1kin', '1koenige', '1kon'] },
  { en: '2 Kings', enShort: '2Kgs', de: '2. Könige', deShort: '2Kön', usfm: '2KI', chapters: 25, aliases: ['2ki', '2kg', '2kin', '2koenige', '2kon'] },
  { en: '1 Chronicles', enShort: '1Chr', de: '1. Chronik', deShort: '1Chr', usfm: '1CH', chapters: 29, aliases: ['1ch', '1chron'] },
  { en: '2 Chronicles', enShort: '2Chr', de: '2. Chronik', deShort: '2Chr', usfm: '2CH', chapters: 36, aliases: ['2ch', '2chron'] },
  { en: 'Ezra', enShort: 'Ezra', de: 'Esra', deShort: 'Esr', usfm: 'EZR', chapters: 10, aliases: ['ezr'] },
  { en: 'Nehemiah', enShort: 'Neh', de: 'Nehemia', deShort: 'Neh', usfm: 'NEH', chapters: 13, aliases: ['ne'] },
  { en: 'Esther', enShort: 'Esth', de: 'Ester', deShort: 'Est', usfm: 'EST', chapters: 10, aliases: ['es', 'est', 'esther'] },
  { en: 'Job', enShort: 'Job', de: 'Hiob', deShort: 'Hi', usfm: 'JOB', chapters: 42, aliases: ['jb', 'ijob'] },
  { en: 'Psalms', enShort: 'Ps', de: 'Psalm', deShort: 'Ps', usfm: 'PSA', chapters: 150, aliases: ['psa', 'psalm', 'pss', 'psalmen', 'pslm'] },
  { en: 'Proverbs', enShort: 'Prov', de: 'Sprüche', deShort: 'Spr', usfm: 'PRO', chapters: 31, aliases: ['pr', 'prv', 'pro', 'sprueche', 'sprichwörter'] },
  { en: 'Ecclesiastes', enShort: 'Eccl', de: 'Prediger', deShort: 'Pred', usfm: 'ECC', chapters: 12, aliases: ['ec', 'ecc', 'qoh', 'kohelet', 'koh'] },
  { en: 'Song of Solomon', enShort: 'Song', de: 'Hoheslied', deShort: 'Hld', usfm: 'SNG', chapters: 8, aliases: ['sng', 'sos', 'song of songs', 'canticles', 'cant', 'hohelied'] },
  { en: 'Isaiah', enShort: 'Isa', de: 'Jesaja', deShort: 'Jes', usfm: 'ISA', chapters: 66, aliases: ['is'] },
  { en: 'Jeremiah', enShort: 'Jer', de: 'Jeremia', deShort: 'Jer', usfm: 'JER', chapters: 52, aliases: ['je', 'jr'] },
  { en: 'Lamentations', enShort: 'Lam', de: 'Klagelieder', deShort: 'Klgl', usfm: 'LAM', chapters: 5, aliases: ['la', 'kla'] },
  { en: 'Ezekiel', enShort: 'Ezek', de: 'Hesekiel', deShort: 'Hes', usfm: 'EZK', chapters: 48, aliases: ['eze', 'ezk', 'ez', 'ezechiel'] },
  { en: 'Daniel', enShort: 'Dan', de: 'Daniel', deShort: 'Dan', usfm: 'DAN', chapters: 12, aliases: ['da', 'dn'] },
  { en: 'Hosea', enShort: 'Hos', de: 'Hosea', deShort: 'Hos', usfm: 'HOS', chapters: 14, aliases: ['ho'] },
  { en: 'Joel', enShort: 'Joel', de: 'Joel', deShort: 'Joel', usfm: 'JOL', chapters: 3, aliases: ['jl', 'jol'] },
  { en: 'Amos', enShort: 'Amos', de: 'Amos', deShort: 'Am', usfm: 'AMO', chapters: 9, aliases: ['am', 'amo'] },
  { en: 'Obadiah', enShort: 'Obad', de: 'Obadja', deShort: 'Obd', usfm: 'OBA', chapters: 1, aliases: ['ob', 'oba', 'obd'] },
  { en: 'Jonah', enShort: 'Jonah', de: 'Jona', deShort: 'Jona', usfm: 'JON', chapters: 4, aliases: ['jnh', 'jon', 'jona'] },
  { en: 'Micah', enShort: 'Mic', de: 'Micha', deShort: 'Mi', usfm: 'MIC', chapters: 7, aliases: ['mi', 'mc'] },
  { en: 'Nahum', enShort: 'Nah', de: 'Nahum', deShort: 'Nah', usfm: 'NAM', chapters: 3, aliases: ['na', 'nam'] },
  { en: 'Habakkuk', enShort: 'Hab', de: 'Habakuk', deShort: 'Hab', usfm: 'HAB', chapters: 3, aliases: ['hb'] },
  { en: 'Zephaniah', enShort: 'Zeph', de: 'Zefanja', deShort: 'Zef', usfm: 'ZEP', chapters: 3, aliases: ['zep', 'zp', 'zephanja'] },
  { en: 'Haggai', enShort: 'Hag', de: 'Haggai', deShort: 'Hag', usfm: 'HAG', chapters: 2, aliases: ['hg'] },
  { en: 'Zechariah', enShort: 'Zech', de: 'Sacharja', deShort: 'Sach', usfm: 'ZEC', chapters: 14, aliases: ['zec', 'zc'] },
  { en: 'Malachi', enShort: 'Mal', de: 'Maleachi', deShort: 'Mal', usfm: 'MAL', chapters: 4, aliases: ['ml'] },
  { en: 'Matthew', enShort: 'Matt', de: 'Matthäus', deShort: 'Mt', usfm: 'MAT', chapters: 28, aliases: ['mt', 'mat', 'matthaeus'] },
  { en: 'Mark', enShort: 'Mark', de: 'Markus', deShort: 'Mk', usfm: 'MRK', chapters: 16, aliases: ['mk', 'mrk', 'mr', 'mar'] },
  { en: 'Luke', enShort: 'Luke', de: 'Lukas', deShort: 'Lk', usfm: 'LUK', chapters: 24, aliases: ['lk', 'luk', 'lu'] },
  { en: 'John', enShort: 'John', de: 'Johannes', deShort: 'Joh', usfm: 'JHN', chapters: 21, aliases: ['jn', 'jhn', 'joh'] },
  { en: 'Acts', enShort: 'Acts', de: 'Apostelgeschichte', deShort: 'Apg', usfm: 'ACT', chapters: 28, aliases: ['ac', 'act', 'apg'] },
  { en: 'Romans', enShort: 'Rom', de: 'Römer', deShort: 'Röm', usfm: 'ROM', chapters: 16, aliases: ['ro', 'rm', 'roemer'] },
  { en: '1 Corinthians', enShort: '1Cor', de: '1. Korinther', deShort: '1Kor', usfm: '1CO', chapters: 16, aliases: ['1co'] },
  { en: '2 Corinthians', enShort: '2Cor', de: '2. Korinther', deShort: '2Kor', usfm: '2CO', chapters: 13, aliases: ['2co'] },
  { en: 'Galatians', enShort: 'Gal', de: 'Galater', deShort: 'Gal', usfm: 'GAL', chapters: 6, aliases: ['ga'] },
  { en: 'Ephesians', enShort: 'Eph', de: 'Epheser', deShort: 'Eph', usfm: 'EPH', chapters: 6, aliases: ['ep'] },
  { en: 'Philippians', enShort: 'Phil', de: 'Philipper', deShort: 'Phil', usfm: 'PHP', chapters: 4, aliases: ['php', 'phi', 'pp'] },
  { en: 'Colossians', enShort: 'Col', de: 'Kolosser', deShort: 'Kol', usfm: 'COL', chapters: 4, aliases: ['co'] },
  { en: '1 Thessalonians', enShort: '1Thess', de: '1. Thessalonicher', deShort: '1Thess', usfm: '1TH', chapters: 5, aliases: ['1th', '1thes', '1ts'] },
  { en: '2 Thessalonians', enShort: '2Thess', de: '2. Thessalonicher', deShort: '2Thess', usfm: '2TH', chapters: 3, aliases: ['2th', '2thes', '2ts'] },
  { en: '1 Timothy', enShort: '1Tim', de: '1. Timotheus', deShort: '1Tim', usfm: '1TI', chapters: 6, aliases: ['1ti', '1tm'] },
  { en: '2 Timothy', enShort: '2Tim', de: '2. Timotheus', deShort: '2Tim', usfm: '2TI', chapters: 4, aliases: ['2ti', '2tm'] },
  { en: 'Titus', enShort: 'Titus', de: 'Titus', deShort: 'Tit', usfm: 'TIT', chapters: 3, aliases: ['ti', 'tt', 'tit'] },
  { en: 'Philemon', enShort: 'Phlm', de: 'Philemon', deShort: 'Phlm', usfm: 'PHM', chapters: 1, aliases: ['phm', 'phlm', 'phile', 'philem'] },
  { en: 'Hebrews', enShort: 'Heb', de: 'Hebräer', deShort: 'Hebr', usfm: 'HEB', chapters: 13, aliases: ['he', 'hebraeer'] },
  { en: 'James', enShort: 'Jas', de: 'Jakobus', deShort: 'Jak', usfm: 'JAS', chapters: 5, aliases: ['jas', 'jm', 'jam'] },
  { en: '1 Peter', enShort: '1Pet', de: '1. Petrus', deShort: '1Petr', usfm: '1PE', chapters: 5, aliases: ['1pe', '1pt', '1p'] },
  { en: '2 Peter', enShort: '2Pet', de: '2. Petrus', deShort: '2Petr', usfm: '2PE', chapters: 3, aliases: ['2pe', '2pt', '2p'] },
  { en: '1 John', enShort: '1John', de: '1. Johannes', deShort: '1Joh', usfm: '1JN', chapters: 5, aliases: ['1jn', '1jo', '1jhn'] },
  { en: '2 John', enShort: '2John', de: '2. Johannes', deShort: '2Joh', usfm: '2JN', chapters: 1, aliases: ['2jn', '2jo', '2jhn'] },
  { en: '3 John', enShort: '3John', de: '3. Johannes', deShort: '3Joh', usfm: '3JN', chapters: 1, aliases: ['3jn', '3jo', '3jhn'] },
  { en: 'Jude', enShort: 'Jude', de: 'Judas', deShort: 'Jud', usfm: 'JUD', chapters: 1, aliases: ['jud', 'jd'] },
  { en: 'Revelation', enShort: 'Rev', de: 'Offenbarung', deShort: 'Offb', usfm: 'REV', chapters: 22, aliases: ['re', 'rv', 'revelations', 'apocalypse', 'apk', 'off'] },
];

export const BOOK_COUNT = 66;

export function bookName(book: number, lang: BookLang = 'en'): string {
  const b = B[book - 1];
  if (!b) return `Book ${book}`;
  return lang === 'de' ? b.de : b.en;
}

export function bookShort(book: number, lang: BookLang = 'en'): string {
  const b = B[book - 1];
  if (!b) return `B${book}`;
  return lang === 'de' ? b.deShort : b.enShort;
}

export function bookUsfm(book: number): string {
  return B[book - 1]?.usfm ?? '';
}

export function defaultChapterCount(book: number): number {
  return B[book - 1]?.chapters ?? 1;
}

export function isNewTestament(book: number) {
  return book >= 40;
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFC')
    .replace(/\./g, ' ')
    .replace(/^\s*(iii|ii|i)\s+(?=[a-zäöü])/, (m) => ({ i: '1', ii: '2', iii: '3' })[m.trim()] ?? m)
    .replace(/^\s*(first|erste[rs]?)\s+/, '1')
    .replace(/^\s*(second|zweite[rs]?)\s+/, '2')
    .replace(/^\s*(third|dritte[rs]?)\s+/, '3')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^([1-5]) (?=\S)/, '$1');
}

const ALIASES: [string, number][] = (() => {
  const out: [string, number][] = [];
  B.forEach((b, i) => {
    const n = i + 1;
    for (const a of [b.en, b.enShort, b.de, b.deShort, b.usfm, ...(b.aliases ?? [])]) {
      out.push([norm(a), n]);
      out.push([norm(a).replace(/ /g, ''), n]);
    }
  });
  return out;
})();

/** Resolve a (possibly abbreviated) book name in English or German. */
export function findBook(input: string): number | null {
  const q = norm(input);
  if (!q) return null;
  const q2 = q.replace(/ /g, '');
  for (const [a, n] of ALIASES) if (a === q || a === q2) return n;
  // unique-ish prefix: the first book (in canon order) that has an alias starting with the input
  if (q2.length >= 2 || /^[1-5]/.test(q2)) {
    for (const [a, n] of ALIASES) if (a.replace(/ /g, '').startsWith(q2)) return n;
  }
  return null;
}

export interface Ref {
  book: number;
  chapter: number;
  verse?: number;
  verseTo?: number;
}

/**
 * Parse references like "John 3:16", "jn 3 16", "1 Cor 13", "1. Mose 1,1-3",
 * "Römer 8,28", "Ps 23". Returns null if no book could be recognised.
 */
export function parseRef(input: string): Ref | null {
  const s = input.trim().replace(/[–—]/g, '-');
  const m = /^((?:[1-5]|i{1,3})?\s*\.?\s*[^\d]+?)\s*(\d+)?(?:\s*[:,.\s]\s*(\d+)(?:\s*-\s*(\d+))?)?\s*$/iu.exec(s);
  if (!m) return null;
  const book = findBook(m[1]);
  if (!book) return null;
  const chapter = m[2] ? parseInt(m[2], 10) : 1;
  const ref: Ref = { book, chapter: Math.max(1, chapter) };
  if (m[3]) ref.verse = parseInt(m[3], 10);
  if (m[4]) ref.verseTo = parseInt(m[4], 10);
  // single-chapter books: "Jude 5" means verse 5
  if (defaultChapterCount(book) === 1 && m[2] && !m[3] && chapter > 1) {
    ref.chapter = 1;
    ref.verse = chapter;
  }
  return ref;
}

export function formatRef(r: Ref, lang: BookLang = 'en', short = false): string {
  const name = short ? bookShort(r.book, lang) : bookName(r.book, lang);
  const sep = lang === 'de' ? ',' : ':';
  let s = `${name} ${r.chapter}`;
  if (r.verse) {
    s += `${sep}${r.verse}`;
    if (r.verseTo && r.verseTo !== r.verse) s += `–${r.verseTo}`;
  }
  return s;
}

/** Turn a list of verse numbers into compact ranges: [1,2,3,5] -> "1–3, 5" */
export function verseRanges(verses: number[]): [number, number][] {
  const v = [...new Set(verses)].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const n of v) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
}

export function formatVerseList(book: number, chapter: number, verses: number[], lang: BookLang = 'en'): string {
  const sep = lang === 'de' ? ',' : ':';
  const ranges = verseRanges(verses)
    .map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`))
    .join(lang === 'de' ? '.' : ',');
  return `${bookName(book, lang)} ${chapter}${ranges ? sep + ranges : ''}`;
}
