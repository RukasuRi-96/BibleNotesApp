// App-wide reactive state and persisted preferences.

import type { ShapeKind, ToolKind } from './ink/engine';
import type { PageBackground, PageColor, PenStyle, TextItem, VerseMeta } from './ink/model';
import type { BookLang } from './bible/books';
import type { ModuleInfo } from './types';

export interface PenPreset {
  style: PenStyle;
  color: string;
  width: number;
  /** highlighters: how strong the colour is (0.1 – 0.8) */
  opacity?: number;
}

export type PaneType = 'bible' | 'dictionary' | 'search' | 'commentary';

export interface PaneState {
  id: string;
  type: PaneType;
  /** module id (or online source id) */
  source: string;
  /** dictionary word / search text */
  query?: string;
}

export interface OnlineVersion {
  id: string; // "online:yv:123"
  abbreviation: string;
  title: string;
  language: string;
}

export interface Prefs {
  theme: 'system' | 'light' | 'dark';
  /** the pop-out list of earlier notes */
  sidebarOpen: boolean;
  prefsVersion: number;
  bibleOpen: boolean;
  /** which side of the window the Bible is on */
  biblePosition: 'left' | 'right';
  bibleWidth: number;
  pens: PenPreset[];
  activePen: number;
  highlighters: PenPreset[];
  activeHighlighter: number;
  tool: ToolKind;
  shape: ShapeKind;
  eraserMode: 'stroke' | 'point';
  eraserSize: number;
  fingerDraws: boolean;
  barrelButton: 'lasso' | 'eraser' | 'none';
  inkSmoothing: 0 | 1 | 2;
  defaultBackground: PageBackground;
  defaultPageColor: PageColor;
  bible: {
    book: number;
    chapter: number;
    panes: PaneState[];
    layout: 'columns' | 'rows';
    fontSize: number;
    strongs: boolean;
    redLetter: boolean;
    notes: boolean;
    paragraphs: boolean;
    bookLang: BookLang;
    linked: boolean;
  };
  onlineVersions: OnlineVersion[];
  lastNote: string | null;
  currentFolder: string;
  hideModuleTip: boolean;
  /** download new versions in the background and install them when the app closes */
  autoUpdate: boolean;
  /** new verse blocks in notes show one verse per line */
  verseLines: boolean;
  /** versions shown when comparing a verse; null = every installed Bible */
  compareVersions: string[] | null;
}

const DEFAULTS: Prefs = {
  theme: 'system',
  sidebarOpen: false,
  prefsVersion: 2,
  bibleOpen: true,
  biblePosition: 'left',
  bibleWidth: 520,
  pens: [
    { style: 'ballpoint', color: '#1b1b1b', width: 2.2 },
    { style: 'ballpoint', color: '#1f4fd1', width: 2.2 },
    { style: 'fountain', color: '#c62828', width: 3 },
    { style: 'ballpoint', color: '#2e7d32', width: 2.2 },
    { style: 'pencil', color: '#5d5d5d', width: 1.8 },
  ],
  activePen: 0,
  highlighters: [
    { style: 'highlighter', color: '#ffe11a', width: 18, opacity: 0.4 },
    { style: 'highlighter', color: '#7cf26a', width: 18, opacity: 0.4 },
    { style: 'highlighter', color: '#ff8ad8', width: 18, opacity: 0.4 },
    { style: 'highlighter', color: '#62d5ff', width: 18, opacity: 0.4 },
  ],
  activeHighlighter: 0,
  tool: 'pen',
  shape: 'line',
  eraserMode: 'stroke',
  eraserSize: 24,
  fingerDraws: false,
  barrelButton: 'lasso',
  inkSmoothing: 1,
  defaultBackground: 'ruled',
  defaultPageColor: 'white',
  bible: {
    book: 43,
    chapter: 1,
    panes: [
      { id: 'p1', type: 'bible', source: 'kjv.bbl.mybible' },
      { id: 'p2', type: 'bible', source: 'gersch.bbl.mybible' },
    ],
    layout: 'columns',
    fontSize: 17,
    strongs: false,
    redLetter: true,
    notes: true,
    paragraphs: false,
    bookLang: 'en',
    linked: true,
  },
  onlineVersions: [],
  lastNote: null,
  currentFolder: '',
  hideModuleTip: false,
  autoUpdate: true,
  verseLines: false,
  compareVersions: null,
};

const KEY = 'biblenotes.prefs.v1';

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULTS);
    const p = JSON.parse(raw);
    const merged: Prefs = { ...structuredClone(DEFAULTS), ...p, bible: { ...DEFAULTS.bible, ...(p.bible ?? {}) } };
    if ((p.prefsVersion ?? 1) < 2) {
      // v2: the notes list is a pop-out that starts hidden
      merged.sidebarOpen = false;
      merged.prefsVersion = 2;
    }
    delete (merged as unknown as Record<string, unknown>).notesOpen;
    // highlighters saved before the strength setting existed
    merged.highlighters = merged.highlighters.map((h) => ({ ...h, opacity: h.opacity ?? 0.4 }));
    return merged;
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export const prefs: Prefs = $state(load());

let saveTimer = 0;
$effect.root(() => {
  $effect(() => {
    const json = JSON.stringify(prefs);
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      try {
        localStorage.setItem(KEY, json);
      } catch {
        /* storage unavailable */
      }
    }, 300);
  });
});

// ------------------------------------------------------------------ runtime state

export const app = $state({
  modules: [] as ModuleInfo[],
  modulesLoaded: false,
  showModules: false,
  showSettings: false,
  saveState: 'saved' as 'saved' | 'dirty' | 'saving' | 'error',
  saveError: '',
});

// ------------------------------------------------------------------ toasts

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

export const toasts: Toast[] = $state([]);
let toastId = 1;

export function toast(text: string, kind: Toast['kind'] = 'info', ms = 3500) {
  const id = toastId++;
  toasts.push({ id, text, kind });
  setTimeout(() => {
    const i = toasts.findIndex((t) => t.id === id);
    if (i >= 0) toasts.splice(i, 1);
  }, ms);
}

// ------------------------------------------------------------------ cross-component bridges

/** Implemented by the note view; used by the Bible panel. */
export const notesBridge: {
  /** let the user tap where the verse blocks go (stacked); false if they cancelled */
  placeVerses?: (blocks: { meta: VerseMeta; html: string }[]) => Promise<boolean>;
  insertPlainText?: (text: string) => void;
} = {};

/** Implemented by the Bible panel; used by notes and search results. */
export const bibleBridge: {
  goto?: (book: number, chapter: number, verse?: number, source?: string) => void;
  lookup?: (word: string) => void;
  openVerseItem?: (item: TextItem) => void;
  /** copy the verses selected in the Bible panel; false if none are selected */
  copySelectedVerses?: () => boolean;
} = {};
