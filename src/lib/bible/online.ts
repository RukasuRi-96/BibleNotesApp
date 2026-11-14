// Online Bible sources for copyrighted translations that cannot be bundled:
//   * ESV  – Crossway's ESV API (free personal key: https://api.esv.org)
//   * YouVersion Platform – the platform behind bible.com (app key: https://platform.youversion.com);
//     e.g. Hoffnung für alle, if that version is licensed for your key.
// Requests are made by the Rust side (no CORS issues; keys never leave the device).

import { api } from '../backend';
import type { Verse } from '../types';
import { bookName, bookUsfm } from './books';
import { escapeHtml } from './markup';

export interface OnlineSource {
  /** e.g. "online:esv" or "online:yv:73" */
  id: string;
  abbreviation: string;
  title: string;
  language: string;
}

export const ESV_SOURCE: OnlineSource = {
  id: 'online:esv',
  abbreviation: 'ESV',
  title: 'English Standard Version (online, api.esv.org)',
  language: 'en',
};

export function isOnline(id: string) {
  return id.startsWith('online:');
}

// small in-memory cache (session only – the ESV terms limit stored verses)
const cache = new Map<string, Verse[]>();
function remember(key: string, v: Verse[]) {
  cache.set(key, v);
  if (cache.size > 40) cache.delete(cache.keys().next().value as string);
}

export function peekOnlineChapter(id: string, book: number, chapter: number): Verse[] | undefined {
  return cache.get(`${id}|${book}|${chapter}`);
}

export async function onlineChapter(id: string, book: number, chapter: number): Promise<Verse[]> {
  const key = `${id}|${book}|${chapter}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let verses: Verse[];
  if (id === ESV_SOURCE.id) verses = await esvChapter(book, chapter);
  else if (id.startsWith('online:yv:')) verses = await youversionChapter(id.slice('online:yv:'.length), book, chapter);
  else throw new Error(`Unknown online source ${id}`);
  remember(key, verses);
  return verses;
}

// ------------------------------------------------------------------ ESV

export function parseEsvText(passage: string): Verse[] {
  const out: Verse[] = [];
  const parts = passage.split(/\[(\d+)\]/);
  // parts: [before, num, text, num, text, ...]
  for (let i = 1; i < parts.length; i += 2) {
    const v = parseInt(parts[i], 10);
    const t = parts[i + 1].replace(/\s+/g, ' ').replace(/\s*\(ESV\)\s*$/, '').trim();
    if (t) out.push({ v, t: escapeHtml(t) });
  }
  return out;
}

async function esvChapter(book: number, chapter: number): Promise<Verse[]> {
  const params = new URLSearchParams({
    q: `${bookName(book, 'en')} ${chapter}`,
    'include-passage-references': 'false',
    'include-verse-numbers': 'true',
    'include-first-verse-numbers': 'true',
    'include-footnotes': 'false',
    'include-footnote-body': 'false',
    'include-headings': 'false',
    'include-short-copyright': 'false',
    'include-copyright': 'false',
    'include-passage-horizontal-lines': 'false',
    'include-heading-horizontal-lines': 'false',
    'include-selahs': 'true',
    'indent-paragraphs': '0',
    'indent-poetry': 'false',
    'indent-declares': '0',
    'indent-psalm-doxology': '0',
    'line-length': '0',
  });
  const body = await api.onlineGet('esv', `https://api.esv.org/v3/passage/text/?${params}`);
  const json = JSON.parse(body) as { passages?: string[] };
  return parseEsvText((json.passages ?? []).join(' '));
}

// ------------------------------------------------------------------ YouVersion

export interface YvVersion {
  id: number;
  abbreviation: string;
  title: string;
  language_tag: string;
}

export async function youversionVersions(languages: string[]): Promise<YvVersion[]> {
  const out: YvVersion[] = [];
  let token: string | null = null;
  for (let page = 0; page < 20; page++) {
    const p = new URLSearchParams();
    for (const l of languages) p.append('language_ranges[]', l);
    if (token) p.set('page_token', token);
    const body = await api.onlineGet('youversion', `https://api.youversion.com/v1/bibles?${p}`);
    const json = JSON.parse(body) as { data?: YvVersion[]; next_page_token?: string | null };
    out.push(...(json.data ?? []));
    token = json.next_page_token ?? null;
    if (!token) break;
  }
  return out;
}

/**
 * Split YouVersion passage HTML into verses. Verse starts are marked with
 * elements carrying class "yv-v" and attribute v="<number>"; labels (.yv-vlbl),
 * notes (.yv-n) and headings (.yv-h) are skipped.
 */
export function parseYouVersionHtml(html: string): Verse[] {
  const doc = new DOMParser().parseFromString(`<div id="root">${html}</div>`, 'text/html');
  const root = doc.getElementById('root')!;
  const texts = new Map<number, string>();
  let current = 0;
  const skip = (el: Element) =>
    el.classList.contains('yv-vlbl') ||
    el.classList.contains('yv-n') ||
    el.classList.contains('yv-h') ||
    el.classList.contains('label') ||
    el.classList.contains('note') ||
    /^h[1-6]$/i.test(el.tagName);
  const walk = (node: Node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (current > 0) texts.set(current, (texts.get(current) ?? '') + (child.textContent ?? ''));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      if (skip(el)) continue;
      const v = el.getAttribute('v') ?? (el.classList.contains('verse') ? el.getAttribute('data-usfm')?.split('.').pop() : null);
      if (v && /^\d+/.test(v) && (el.classList.contains('yv-v') || el.classList.contains('verse'))) current = parseInt(v, 10);
      if (el.tagName === 'P' || el.tagName === 'DIV') {
        if (current > 0) texts.set(current, (texts.get(current) ?? '') + ' ');
      }
      walk(el);
    }
  };
  walk(root);
  const out: Verse[] = [];
  for (const [v, t] of [...texts.entries()].sort((a, b) => a[0] - b[0])) {
    const clean = t.replace(/\s+/g, ' ').trim();
    if (clean) out.push({ v, t: escapeHtml(clean) });
  }
  if (!out.length) {
    const all = (root.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (all) out.push({ v: 1, t: escapeHtml(all) });
  }
  return out;
}

async function youversionChapter(versionId: string, book: number, chapter: number): Promise<Verse[]> {
  const usfm = `${bookUsfm(book)}.${chapter}`;
  const url = `https://api.youversion.com/v1/bibles/${encodeURIComponent(versionId)}/passages/${usfm}?format=html&include_headings=false&include_notes=false`;
  const body = await api.onlineGet('youversion', url);
  const json = JSON.parse(body) as { content?: string };
  return parseYouVersionHtml(json.content ?? '');
}
