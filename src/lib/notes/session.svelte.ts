// The open note, autosave, and the notes library listing.

import { api, errorText } from '../backend';
import type { InkEngine } from '../ink/engine';
import { newDoc } from '../ink/model';
import { app, prefs, toast } from '../state.svelte';
import type { LibraryEntry } from '../types';
import { decodeNote, encodeNote } from './format';

export const library = $state({ root: '', entries: [] as LibraryEntry[], loaded: false });
export const current = $state({ path: null as string | null, title: '', created: 0 });

let engine: InkEngine | null = null;
let timer = 0;
let viewDirty = false;
let viewTimer = 0;
let saving: Promise<void> | null = null;
let again = false;

const AUTOSAVE_MS = 1500;

export function registerEngine(e: InkEngine | null) {
  engine = e;
}

export async function refreshLibrary() {
  try {
    const l = await api.notes();
    library.root = l.root;
    library.entries = l.entries;
    library.loaded = true;
  } catch (e) {
    toast(`Could not list notes: ${errorText(e)}`, 'error');
  }
}

export function folderOf(path: string) {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

export function sanitizeTitle(s: string) {
  return s
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 120);
}

export function defaultTitle(d = new Date()) {
  return d.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

// ------------------------------------------------------------------ saving

export function markDirty() {
  if (!current.path) return;
  app.saveState = 'dirty';
  clearTimeout(timer);
  timer = window.setTimeout(saveWhenIdle, AUTOSAVE_MS);
}

/** autosave never interrupts writing: it waits until the pen has rested for a moment */
function saveWhenIdle() {
  if (engine?.busy) {
    timer = window.setTimeout(saveWhenIdle, 700);
    return;
  }
  void save();
}

/** scroll position / zoom changed: remembered quietly, saved a little later or on close */
export function markViewDirty() {
  if (!current.path) return;
  viewDirty = true;
  clearTimeout(viewTimer);
  viewTimer = window.setTimeout(() => {
    if (viewDirty && app.saveState === 'saved') saveWhenIdle();
  }, 5000);
}

async function save(): Promise<void> {
  if (!engine || !current.path) return;
  viewDirty = false;
  if (saving) {
    again = true;
    return saving;
  }
  clearTimeout(timer);
  const path = current.path;
  const doc = engine.snapshotDoc();
  doc.title = current.title;
  app.saveState = 'saving';
  saving = (async () => {
    try {
      await api.noteWrite(path, encodeNote(doc));
      app.saveState = 'saved';
      app.saveError = '';
      const e = library.entries.find((x) => x.path === path);
      if (e) e.modified = Date.now();
    } catch (err) {
      app.saveState = 'error';
      app.saveError = errorText(err);
      toast(`Saving failed: ${app.saveError}`, 'error', 6000);
    }
  })();
  await saving;
  saving = null;
  if (again) {
    again = false;
    await save();
  }
}

/** save now if anything is pending (before switching notes / closing the app) */
export async function flushSave() {
  clearTimeout(timer);
  if (saving) await saving;
  if (app.saveState === 'dirty' || app.saveState === 'error' || viewDirty) await save();
}

// ------------------------------------------------------------------ opening / creating

export async function openNote(path: string) {
  if (!engine) return;
  await flushSave();
  try {
    const bytes = await api.noteRead(path);
    const doc = decodeNote(bytes);
    const stem = path.split('/').pop()!.replace(/\.bnote$/i, '');
    current.path = path;
    current.title = doc.title || stem;
    current.created = doc.created;
    engine.load(doc);
    prefs.lastNote = path;
    prefs.currentFolder = folderOf(path);
    app.saveState = 'saved';
  } catch (e) {
    toast(`Could not open "${path}": ${errorText(e)}`, 'error', 6000);
  }
}

export async function newNote(folder = prefs.currentFolder, title = defaultTitle()) {
  if (!engine) return;
  await flushSave();
  try {
    const path = await api.noteUniquePath(folder, sanitizeTitle(title) || 'Untitled');
    const stem = path.split('/').pop()!.replace(/\.bnote$/i, '');
    const doc = newDoc(stem, prefs.defaultBackground, prefs.defaultPageColor);
    await api.noteWrite(path, encodeNote(doc));
    await refreshLibrary();
    await openNote(path);
  } catch (e) {
    toast(`Could not create a note: ${errorText(e)}`, 'error');
  }
}

/** open the last note, or the most recent one, or start a new one */
export async function restoreSession() {
  await refreshLibrary();
  const notes = library.entries.filter((e) => !e.isDir);
  if (prefs.lastNote && notes.some((n) => n.path === prefs.lastNote)) return openNote(prefs.lastNote);
  const recent = [...notes].sort((a, b) => b.modified - a.modified)[0];
  if (recent) return openNote(recent.path);
  return newNote('');
}

// ------------------------------------------------------------------ library operations

export async function renameCurrent(title: string) {
  const clean = sanitizeTitle(title);
  if (!current.path || !clean) return;
  const folder = folderOf(current.path);
  const target = `${folder ? folder + '/' : ''}${clean}.bnote`;
  current.title = title.trim();
  if (target === current.path) {
    markDirty();
    return;
  }
  await flushSave();
  try {
    // (a change in letter case only is a plain rename – Windows file names ignore case)
    const caseOnly = target.toLowerCase() === current.path.toLowerCase();
    const free = !caseOnly && (await api.noteExists(target)) ? await api.noteUniquePath(folder, clean) : target;
    if (free === current.path) return;
    await api.noteRename(current.path, free);
    current.path = free;
    prefs.lastNote = free;
    markDirty();
    await refreshLibrary();
  } catch (e) {
    toast(`Could not rename: ${errorText(e)}`, 'error');
    markDirty();
  }
}

export async function renamePath(from: string, newName: string, isDir: boolean) {
  const clean = sanitizeTitle(newName);
  if (!clean) return;
  const folder = folderOf(from);
  const to = `${folder ? folder + '/' : ''}${clean}${isDir ? '' : '.bnote'}`;
  if (to === from) return;
  if (current.path && (current.path === from || current.path.startsWith(from + '/'))) await flushSave();
  try {
    await api.noteRename(from, to);
    if (current.path === from) {
      current.path = to;
      current.title = clean;
      prefs.lastNote = to;
      markDirty();
    } else if (current.path?.startsWith(from + '/')) {
      current.path = to + current.path.slice(from.length);
      prefs.lastNote = current.path;
    }
    await refreshLibrary();
  } catch (e) {
    toast(`Could not rename: ${errorText(e)}`, 'error');
  }
}

export async function deletePath(path: string) {
  const isCurrent = current.path === path || !!current.path?.startsWith(path + '/');
  if (isCurrent) {
    clearTimeout(timer);
    if (saving) await saving;
    app.saveState = 'saved';
  }
  try {
    await api.noteDelete(path);
    await refreshLibrary();
    if (isCurrent) {
      current.path = null;
      const next = library.entries.filter((e) => !e.isDir).sort((a, b) => b.modified - a.modified)[0];
      if (next) await openNote(next.path);
      else await newNote('');
    }
    toast('Moved to the “.trash” folder inside your notes folder.');
  } catch (e) {
    toast(`Could not delete: ${errorText(e)}`, 'error');
  }
}

export async function createFolder(parent: string, name: string) {
  const clean = sanitizeTitle(name);
  if (!clean) return;
  try {
    await api.noteMkdir(`${parent ? parent + '/' : ''}${clean}`);
    await refreshLibrary();
  } catch (e) {
    toast(`Could not create folder: ${errorText(e)}`, 'error');
  }
}
