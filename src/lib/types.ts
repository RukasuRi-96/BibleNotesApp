// Types shared with the Rust core (see crates/core/src).

export type ModuleKind = 'bible' | 'dictionary' | 'commentary';

export interface ModuleInfo {
  id: string;
  kind: ModuleKind;
  title: string;
  abbreviation: string;
  description: string;
  language: string;
  rtl: boolean;
  strong: boolean;
  size: number;
  bundled: boolean;
  readable: boolean;
  verseRules: string | null;
  version: string;
}

export interface Verse {
  v: number;
  /** MySword-tagged scripture text (or plain text for online sources) */
  t: string;
}

export interface BookChapters {
  book: number;
  chapters: number;
}

export interface CommentaryEntry {
  fromVerse: number;
  toVerse: number;
  data: string;
}

export interface DictEntry {
  word: string;
  data: string;
}

export interface DictHit {
  word: string;
  snippet: string;
}

export interface SearchQuery {
  text: string;
  mode?: 'all' | 'any' | 'phrase';
  bookFrom?: number;
  bookTo?: number;
  limit?: number;
}

export interface SearchHit {
  b: number;
  c: number;
  v: number;
  t: string;
}

export interface SearchResult {
  total: number;
  hits: SearchHit[];
  byBook: [number, number][];
  words: string[];
  strongs: string[];
}

export interface LibraryEntry {
  path: string;
  name: string;
  isDir: boolean;
  modified: number;
  size: number;
  /** when the note was first made */
  created?: number;
  /** the note's date (the date in its title, otherwise when it was made); the list is sorted by it */
  date?: number;
}

export interface LibraryListing {
  root: string;
  entries: LibraryEntry[];
}

export interface Settings {
  notesRoot: string;
  esvApiKey: string;
  youversionAppKey: string;
}

/** last-modified time (ms) and size of a note file */
export interface FileStat {
  modified: number;
  size: number;
}
