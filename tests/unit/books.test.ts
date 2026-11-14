import { describe, expect, it } from 'vitest';
import { findBook, formatRef, formatVerseList, parseRef } from '../../src/lib/bible/books';

describe('book lookup', () => {
  it('finds English and German names and abbreviations', () => {
    expect(findBook('John')).toBe(43);
    expect(findBook('jn')).toBe(43);
    expect(findBook('Joh')).toBe(43);
    expect(findBook('Johannes')).toBe(43);
    expect(findBook('1 John')).toBe(62);
    expect(findBook('1Joh')).toBe(62);
    expect(findBook('I John')).toBe(62);
    expect(findBook('1. Mose')).toBe(1);
    expect(findBook('Römer')).toBe(45);
    expect(findBook('roemer')).toBe(45);
    expect(findBook('Song of Songs')).toBe(22);
    expect(findBook('Offb')).toBe(66);
    expect(findBook('ps')).toBe(19);
    expect(findBook('phil')).toBe(50);
    expect(findBook('phlm')).toBe(57);
    expect(findBook('xyz')).toBeNull();
  });
});

describe('reference parsing', () => {
  it('parses common forms', () => {
    expect(parseRef('John 3:16')).toEqual({ book: 43, chapter: 3, verse: 16 });
    expect(parseRef('jn 3 16')).toEqual({ book: 43, chapter: 3, verse: 16 });
    expect(parseRef('1 Cor 13')).toEqual({ book: 46, chapter: 13 });
    expect(parseRef('1. Mose 1,1-3')).toEqual({ book: 1, chapter: 1, verse: 1, verseTo: 3 });
    expect(parseRef('Römer 8,28')).toEqual({ book: 45, chapter: 8, verse: 28 });
    expect(parseRef('Ps 23')).toEqual({ book: 19, chapter: 23 });
    expect(parseRef('Genesis')).toEqual({ book: 1, chapter: 1 });
    expect(parseRef('Jude 5')).toEqual({ book: 65, chapter: 1, verse: 5 });
    expect(parseRef('1john 4:8–10')).toEqual({ book: 62, chapter: 4, verse: 8, verseTo: 10 });
    expect(parseRef('3:16')).toBeNull();
  });

  it('formats references', () => {
    expect(formatRef({ book: 43, chapter: 3, verse: 16, verseTo: 17 })).toBe('John 3:16–17');
    expect(formatRef({ book: 43, chapter: 3, verse: 16 }, 'de')).toBe('Johannes 3,16');
    expect(formatVerseList(43, 3, [16, 17, 18, 20])).toBe('John 3:16–18,20');
  });
});
