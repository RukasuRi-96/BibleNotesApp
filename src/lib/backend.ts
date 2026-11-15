// Talks to the Rust core. Inside the desktop app this goes through Tauri's IPC;
// in a normal browser (development / automated tests) it goes to the dev server
// (crates/devserver) over HTTP. Both run the exact same Rust code.

import type {
  FileStat,
  BookChapters,
  CommentaryEntry,
  DictEntry,
  DictHit,
  LibraryListing,
  ModuleInfo,
  SearchQuery,
  SearchResult,
  Settings,
  Verse,
} from './types';

interface Transport {
  call<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  readNote(path: string): Promise<Uint8Array>;
  writeNote(path: string, bytes: Uint8Array): Promise<FileStat>;
  importModule(name: string, bytes: Uint8Array): Promise<ModuleInfo[]>;
  openFolder(which: 'modules' | 'notes'): Promise<void>;
  pickFolder(): Promise<string | null>;
  /** start watching the notes folder for changes made by a sync service */
  watchNotes(): Promise<void>;
  onNotesChanged(cb: () => void): Promise<() => void>;
  /** ask where to save and write the file; false if the user cancelled */
  saveExport(defaultName: string, bytes: Uint8Array, kind: 'pdf' | 'png'): Promise<boolean>;
}

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

class TauriTransport implements Transport {
  private invokeP = import('@tauri-apps/api/core').then((m) => m.invoke);
  async call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    const invoke = await this.invokeP;
    return invoke<T>('api', { cmd, args });
  }
  async readNote(path: string): Promise<Uint8Array> {
    const invoke = await this.invokeP;
    const buf = await invoke<ArrayBuffer>('note_read', { path });
    return new Uint8Array(buf);
  }
  async writeNote(path: string, bytes: Uint8Array): Promise<FileStat> {
    const invoke = await this.invokeP;
    return invoke<FileStat>('note_write', bytes, { headers: { 'x-path': encodeURIComponent(path) } });
  }
  async watchNotes() {
    const invoke = await this.invokeP;
    await invoke('watch_notes');
  }
  async onNotesChanged(cb: () => void) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen('notes-changed', () => cb());
  }
  async importModule(name: string, bytes: Uint8Array): Promise<ModuleInfo[]> {
    const invoke = await this.invokeP;
    return invoke<ModuleInfo[]>('module_import', bytes, { headers: { 'x-name': encodeURIComponent(name) } });
  }
  async openFolder(which: 'modules' | 'notes') {
    const invoke = await this.invokeP;
    await invoke('open_folder', { which });
  }
  async pickFolder(): Promise<string | null> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const r = await open({ directory: true, multiple: false });
    return typeof r === 'string' ? r : null;
  }
  async saveExport(defaultName: string, bytes: Uint8Array, kind: 'pdf' | 'png') {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const path = await save({
      defaultPath: defaultName,
      filters: [kind === 'pdf' ? { name: 'PDF document', extensions: ['pdf'] } : { name: 'PNG picture', extensions: ['png'] }],
    });
    if (!path) return false;
    const invoke = await this.invokeP;
    await invoke('export_save', bytes, { headers: { 'x-path': encodeURIComponent(path) } });
    return true;
  }
}

class HttpTransport implements Transport {
  private async check(r: Response) {
    if (!r.ok) {
      let msg = `${r.status} ${r.statusText}`;
      try {
        const j = await r.json();
        if (j?.error) msg = j.error;
      } catch {
        /* ignore */
      }
      throw msg;
    }
    return r;
  }
  async call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    const r = await this.check(await fetch(`/api/call/${cmd}`, { method: 'POST', body: JSON.stringify(args) }));
    return (await r.json()) as T;
  }
  async readNote(path: string) {
    const r = await this.check(await fetch(`/api/note?path=${encodeURIComponent(path)}`));
    return new Uint8Array(await r.arrayBuffer());
  }
  async writeNote(path: string, bytes: Uint8Array) {
    const r = await this.check(await fetch(`/api/note?path=${encodeURIComponent(path)}`, { method: 'PUT', body: bytes as BodyInit }));
    return (await r.json()) as FileStat;
  }
  async watchNotes() {
    /* the browser version checks for changes when the window gets focus */
  }
  async onNotesChanged() {
    return () => {};
  }
  async importModule(name: string, bytes: Uint8Array) {
    const r = await this.check(await fetch(`/api/module?name=${encodeURIComponent(name)}`, { method: 'PUT', body: bytes as BodyInit }));
    return (await r.json()) as ModuleInfo[];
  }
  async openFolder() {
    /* not available in the browser */
  }
  async pickFolder() {
    return prompt('Folder path for your notes:');
  }
  async saveExport(defaultName: string, bytes: Uint8Array, kind: 'pdf' | 'png') {
    // browser: a normal download
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: kind === 'pdf' ? 'application/pdf' : 'image/png' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  }
}

const t: Transport = isTauri ? new TauriTransport() : new HttpTransport();

export const api = {
  // modules
  modules: () => t.call<ModuleInfo[]>('modules_list'),
  modulesDir: () => t.call<string>('modules_dir'),
  moduleAbout: (id: string) => t.call<string>('module_about', { id }),
  moduleDelete: (id: string) => t.call<null>('module_delete', { id }),
  moduleDownload: (url: string, fileName: string) => t.call<ModuleInfo[]>('module_download', { url, fileName }),
  moduleImport: (name: string, bytes: Uint8Array) => t.importModule(name, bytes),
  books: (id: string) => t.call<BookChapters[]>('bible_books', { id }),
  chapter: (id: string, book: number, chapter: number) => t.call<Verse[]>('bible_chapter', { id, book, chapter }),
  search: (id: string, query: SearchQuery) => t.call<SearchResult>('bible_search', { id, query }),
  dictLookup: (id: string, word: string) => t.call<DictEntry | null>('dict_lookup', { id, word }),
  dictWords: (id: string, prefix: string, limit = 200) => t.call<string[]>('dict_words', { id, prefix, limit }),
  dictSearch: (id: string, text: string, limit = 100) => t.call<DictHit[]>('dict_search', { id, text, limit }),
  commentary: (id: string, book: number, chapter: number) =>
    t.call<CommentaryEntry[]>('commentary_chapter', { id, book, chapter }),
  // notes
  notes: () => t.call<LibraryListing>('notes_list'),
  noteRead: (path: string) => t.readNote(path),
  noteWrite: (path: string, bytes: Uint8Array) => t.writeNote(path, bytes),
  noteMkdir: (path: string) => t.call<null>('note_mkdir', { path }),
  noteRename: (from: string, to: string) => t.call<null>('note_rename', { from, to }),
  noteDelete: (path: string) => t.call<null>('note_delete', { path }),
  noteUniquePath: (folder: string, title: string) => t.call<string>('note_unique_path', { folder, title }),
  noteExists: (path: string) => t.call<boolean>('note_exists', { path }),
  noteStat: (path: string) => t.call<FileStat | null>('note_stat', { path }),
  watchNotes: () => t.watchNotes(),
  onNotesChanged: (cb: () => void) => t.onNotesChanged(cb),
  // settings & misc
  settings: () => t.call<Settings>('settings_get'),
  saveSettings: (settings: Settings) => t.call<null>('settings_set', { settings }),
  onlineGet: (service: 'esv' | 'youversion' | 'mysword' | 'netbible', url: string) =>
    t.call<string>('online_get', { service, url }),
  openFolder: (which: 'modules' | 'notes') => t.openFolder(which),
  saveExport: (name: string, bytes: Uint8Array, kind: 'pdf' | 'png') => t.saveExport(name, bytes, kind),
  pickFolder: () => t.pickFolder(),
};

export function errorText(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}
