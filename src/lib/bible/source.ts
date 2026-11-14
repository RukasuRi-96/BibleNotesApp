// One way to read Bible text, whether it comes from a local MySword module or an online API.

import { api } from '../backend';
import { app, prefs } from '../state.svelte';
import type { BookChapters, ModuleInfo, Verse } from '../types';
import { compileVerseRules, type VerseRule } from './markup';
import { ESV_SOURCE, isOnline, onlineChapter, peekOnlineChapter } from './online';
import { BOOK_COUNT, defaultChapterCount } from './books';

export interface SourceInfo {
  id: string;
  abbreviation: string;
  title: string;
  strong: boolean;
  rtl: boolean;
  online: boolean;
  rules: VerseRule[];
  language: string;
}

let esvKeySet = false;
export function setEsvAvailable(v: boolean) {
  esvKeySet = v;
}

export function bibleSources(): SourceInfo[] {
  const local = app.modules
    .filter((m) => m.kind === 'bible' && m.readable)
    .map((m) => fromModule(m));
  const online: SourceInfo[] = [];
  if (esvKeySet) online.push({ ...ESV_SOURCE, strong: false, rtl: false, online: true, rules: [] });
  for (const v of prefs.onlineVersions) online.push({ ...v, strong: false, rtl: false, online: true, rules: [] });
  return [...local, ...online];
}

function fromModule(m: ModuleInfo): SourceInfo {
  return {
    id: m.id,
    abbreviation: m.abbreviation,
    title: m.title,
    strong: m.strong,
    rtl: m.rtl,
    online: false,
    rules: compileVerseRules(m.verseRules),
    language: m.language,
  };
}

export function sourceInfo(id: string): SourceInfo | null {
  return bibleSources().find((s) => s.id === id) ?? null;
}

export function modulesOfKind(kind: ModuleInfo['kind']) {
  return app.modules.filter((m) => m.kind === kind && m.readable);
}

const chapterCache = new Map<string, Verse[]>();

export async function getChapter(source: string, book: number, chapter: number): Promise<Verse[]> {
  if (isOnline(source)) return onlineChapter(source, book, chapter);
  const key = `${source}|${book}|${chapter}`;
  const hit = chapterCache.get(key);
  if (hit) return hit;
  const verses = await api.chapter(source, book, chapter);
  chapterCache.set(key, verses);
  if (chapterCache.size > 60) chapterCache.delete(chapterCache.keys().next().value as string);
  return verses;
}

/** chapter text if it is already loaded (synchronous, for drag & drop) */
export function peekChapter(source: string, book: number, chapter: number): Verse[] | undefined {
  if (isOnline(source)) return peekOnlineChapter(source, book, chapter);
  return chapterCache.get(`${source}|${book}|${chapter}`);
}

export function clearChapterCache() {
  chapterCache.clear();
  booksCache.clear();
}

const booksCache = new Map<string, BookChapters[]>();

/** books present in a source with their chapter counts */
export async function getBooks(source: string): Promise<BookChapters[]> {
  if (isOnline(source) || !source) {
    return Array.from({ length: BOOK_COUNT }, (_, i) => ({ book: i + 1, chapters: defaultChapterCount(i + 1) }));
  }
  const hit = booksCache.get(source);
  if (hit) return hit;
  try {
    const b = await api.books(source);
    booksCache.set(source, b);
    return b;
  } catch {
    return Array.from({ length: BOOK_COUNT }, (_, i) => ({ book: i + 1, chapters: defaultChapterCount(i + 1) }));
  }
}
