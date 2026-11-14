// Installed modules and the MySword download catalogue.

import { api, errorText } from '../backend';
import { app, toast } from '../state.svelte';
import type { ModuleKind } from '../types';
import { clearChapterCache } from './source';

export async function loadModules() {
  try {
    app.modules = await api.modules();
  } catch (e) {
    toast(`Could not read Bible modules: ${errorText(e)}`, 'error');
  } finally {
    app.modulesLoaded = true;
    clearChapterCache();
  }
}

export interface CatalogEntry {
  file: string;
  url: string;
  title: string;
  abbr: string;
  size: string;
  date: string;
  language: string;
  kind: ModuleKind;
}

const PAGES: { kind: ModuleKind; url: string }[] = [
  { kind: 'bible', url: 'https://mysword.info/download-mysword/bibles' },
  { kind: 'dictionary', url: 'https://mysword.info/download-mysword/dictionaries' },
  { kind: 'commentary', url: 'https://mysword.info/download-mysword/commentaries' },
];

const DOWNLOAD = 'https://mysword-bible.info/download/getfile.php?file=';

/** Suggested modules (file names as published by MySword). */
export const RECOMMENDED: { file: string; title: string; abbr: string; kind: ModuleKind; why: string }[] = [
  { file: 'kjv.bbl.mybible.gz', title: "King James Version with Strong's numbers", abbr: 'KJV+', kind: 'bible', why: 'Tap words for Strong’s; enables the concordance' },
  { file: 'net.bbl.mybible.gz', title: 'New English Translation (NET)', abbr: 'NET', kind: 'bible', why: 'Modern English, free edition without notes' },
  { file: 'GermanNeUE.bbl.mybible.gz', title: 'Neue evangelistische Übersetzung (NeÜ bibel.heute)', abbr: 'NeÜ', kind: 'bible', why: 'Heutiges Deutsch' },
  { file: 'gersch.bbl.mybible.gz', title: 'Schlachter Bibel (1951)', abbr: 'SCH51', kind: 'bible', why: 'Already included – MySword edition' },
  { file: 'gerelb.bbl.mybible.gz', title: 'Elberfelder 1905', abbr: 'ELB1905', kind: 'bible', why: 'Wörtliche deutsche Übersetzung' },
  { file: 'gerlut.bbl.mybible.gz', title: 'Luther 1912', abbr: 'LUT1912', kind: 'bible', why: 'Klassische Lutherbibel' },
  { file: 'strong.dct.mybible.gz', title: "Strong's with BDB / Thayer lexicon and verse references", abbr: 'Strong', kind: 'dictionary', why: 'Richer than the built-in Strong’s' },
  { file: 'webster.dct.mybible.gz', title: "Webster's 1828 Dictionary", abbr: 'Webster', kind: 'dictionary', why: 'Old English words in the KJV' },
  { file: 'eastons.dct.mybible.gz', title: "Easton's Bible Dictionary", abbr: 'Easton', kind: 'dictionary', why: 'People, places and topics' },
  { file: 'tsk.cmt.mybible.gz', title: 'Treasury of Scripture Knowledge', abbr: 'TSK', kind: 'commentary', why: 'Cross references for every verse' },
];

export function moduleIdOf(file: string) {
  return file.replace(/\.(gz|zip)$/i, '');
}

export function recommendedUrl(file: string) {
  return DOWNLOAD + encodeURIComponent(file);
}

export function parseCatalog(html: string, kind: ModuleKind): CatalogEntry[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out: CatalogEntry[] = [];
  const seen = new Set<string>();
  let language = '';
  for (const el of doc.querySelectorAll('h3, h2, a[href*="getfile.php"]')) {
    if (el.tagName !== 'A') {
      const m = /Language:\s*(.+?)\s*(\(\d+\))?\s*$/i.exec(el.textContent ?? '');
      if (m) language = m[1].trim();
      continue;
    }
    const href = el.getAttribute('href') ?? '';
    let file = '';
    try {
      file = new URL(href, 'https://mysword.info/').searchParams.get('file') ?? '';
    } catch {
      continue;
    }
    if (!/\.(bbl|dct|cmt)\.mybible(\.gz|\.zip)?$/i.test(file) || seen.has(file)) continue;
    seen.add(file);
    const tr = el.closest('tr');
    const cells = tr ? [...tr.querySelectorAll('td')] : [];
    const abbr = (el.parentElement?.querySelector('strong')?.textContent ?? '').replace(/[[\]]/g, '').trim();
    out.push({
      file,
      url: DOWNLOAD + encodeURIComponent(file),
      title: (el.textContent ?? file).trim(),
      abbr,
      size: cells[3]?.textContent?.trim() ?? '',
      date: cells[4]?.textContent?.trim() ?? '',
      language,
      kind,
    });
  }
  return out;
}

export async function fetchCatalog(): Promise<CatalogEntry[]> {
  const all: CatalogEntry[] = [];
  for (const p of PAGES) {
    const html = await api.onlineGet('mysword', p.url);
    all.push(...parseCatalog(html, p.kind));
  }
  return all;
}
