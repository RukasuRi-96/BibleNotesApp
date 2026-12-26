// The open note, autosave, and the notes library listing.

import { api, errorText } from '../backend';
import type { InkEngine } from '../ink/engine';
import { newDoc } from '../ink/model';
import { app, prefs, toast } from '../state.svelte';
import type { FileStat, LibraryEntry } from '../types';
import type { ViewState } from '../ink/model';
import { decodeNote, encodeNote } from './format';

export const library = $state({ root: '', entries: [] as LibraryEntry[], loaded: false });
export const current = $state({ path: null as string | null, title: '', created: 0 });

let engine: InkEngine | null = null;

/**
 * The version of the open note on disk (modified time + size) as this app last read or wrote it.
 * If the file changes in between, a sync service (e.g. Nextcloud) brought a version from another
 * device – it is then reloaded (no local edits) or kept untouched (local edits are saved as a copy).
 */
let known: { path: string; stat: FileStat | null } | null = null;

function sameStat(a: FileStat | null, b: FileStat | null) {
  return !!a && !!b && a.modified === b.modified && a.size === b.size;
}

function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}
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
      // never overwrite a newer version that a sync service brought in from another device
      if (known?.path === path && known.stat) {
        const onDisk = await api.noteStat(path);
        if (onDisk && !sameStat(onDisk, known.stat)) {
          await saveAsConflictCopy(path, doc);
          return;
        }
      }
      const stat = await api.noteWrite(path, encodeNote(doc));
      if (current.path === path) known = { path, stat };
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

/**
 * The note was changed on another device while it was also edited here: keep both.
 * This device's version becomes "<title> (edited on this device 2026-11-15 10.30)".
 */
async function saveAsConflictCopy(path: string, doc: ReturnType<InkEngine['snapshotDoc']>) {
  const folder = folderOf(path);
  const stem = path.split('/').pop()!.replace(/\.bnote$/i, '');
  const title = `${stem} (edited on this device ${stamp()})`;
  const target = await api.noteUniquePath(folder, sanitizeTitle(title));
  doc.title = target.split('/').pop()!.replace(/\.bnote$/i, '');
  const stat = await api.noteWrite(target, encodeNote(doc));
  if (current.path === path) {
    current.path = target;
    current.title = doc.title;
    prefs.lastNote = target;
  }
  known = { path: target, stat };
  app.saveState = 'saved';
  app.saveError = '';
  toast(
    `"${stem}" was also changed on another device. Both versions are kept – yours is now "${doc.title}".`,
    'info',
    10000,
  );
  await refreshLibrary();
}

/**
 * Called when the notes folder changed on disk (folder watcher) or the app gets focus:
 * refresh the list, and reload the open note if a newer version arrived and nothing
 * was changed here since.
 */
export async function checkForOutsideChanges() {
  await refreshLibrary();
  const path = current.path;
  if (!path || !known || known.path !== path || !engine) return;
  const onDisk = await api.noteStat(path).catch(() => null);
  if (!onDisk || sameStat(onDisk, known.stat)) return;
  // local edits pending (or writing right now): they win – the save keeps both versions
  if (app.saveState !== 'saved' || saving || engine.busy) return;
  const view = engine.viewState;
  await openNote(path, view);
  toast('This note was updated with changes from another device.', 'info', 5000);
}

/** save now if anything is pending (before switching notes / closing the app) */
export async function flushSave() {
  clearTimeout(timer);
  if (saving) await saving;
  if (app.saveState === 'dirty' || app.saveState === 'error' || viewDirty) await save();
}

// ------------------------------------------------------------------ opening / creating

export async function openNote(path: string, keepView?: ViewState) {
  if (!engine) return;
  await flushSave();
  try {
    const stat = await api.noteStat(path).catch(() => null);
    const bytes = await api.noteRead(path);
    const doc = decodeNote(bytes);
    known = { path, stat };
    const stem = path.split('/').pop()!.replace(/\.bnote$/i, '');
    current.path = path;
    current.title = doc.title || stem;
    current.created = doc.created;
    engine.load(doc);
    if (keepView) engine.setViewState(keepView);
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
    known = { path: free, stat: await api.noteStat(free).catch(() => null) };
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
      known = { path: to, stat: await api.noteStat(to).catch(() => null) };
      markDirty();
    } else if (current.path?.startsWith(from + '/')) {
      current.path = to + current.path.slice(from.length);
      prefs.lastNote = current.path;
      known = { path: current.path, stat: await api.noteStat(current.path).catch(() => null) };
    }
    await refreshLibrary();
  } catch (e) {
    toast(`Could not rename: ${errorText(e)}`, 'error');
  }
}

/** the name of a folder for messages ('' is the top of My notes) */
export function folderLabel(folder: string) {
  return folder ? folder.split('/').pop()! : 'My notes';
}

/**
 * Move a note or folder into another folder ('' = the top of My notes). A note whose name is
 * already taken there gets a number ("Title (2)"); the open note keeps working.
 */
export async function movePath(from: string, toFolder: string, isDir: boolean): Promise<boolean> {
  if (folderOf(from) === toFolder) return false;
  if (isDir && (toFolder === from || toFolder.startsWith(from + '/'))) {
    toast('A folder cannot be moved into itself.', 'error');
    return false;
  }
  const name = from.split('/').pop()!;
  let to = `${toFolder ? toFolder + '/' : ''}${name}`;
  const taken = library.entries.some((e) => e.path.toLowerCase() === to.toLowerCase());
  if (taken && isDir) {
    toast(`“${folderLabel(toFolder)}” already has a folder called “${name}”.`, 'error');
    return false;
  }
  if (!isDir && (taken || (await api.noteExists(to).catch(() => false)))) to = await api.noteUniquePath(toFolder, name.replace(/\.bnote$/i, ''));
  const affectsCurrent = !!current.path && (current.path === from || current.path.startsWith(from + '/'));
  if (affectsCurrent) await flushSave();
  try {
    await api.noteRename(from, to);
    if (current.path === from) {
      current.path = to;
      const stem = to.split('/').pop()!.replace(/\.bnote$/i, '');
      if (stem !== name.replace(/\.bnote$/i, '')) {
        current.title = stem;
        markDirty();
      }
    } else if (current.path?.startsWith(from + '/')) {
      current.path = to + current.path.slice(from.length);
    }
    if (affectsCurrent && current.path) {
      prefs.lastNote = current.path;
      known = { path: current.path, stat: await api.noteStat(current.path).catch(() => null) };
    }
    if (prefs.currentFolder === from || prefs.currentFolder.startsWith(from + '/')) prefs.currentFolder = to + prefs.currentFolder.slice(from.length);
    await refreshLibrary();
    toast(`Moved “${name.replace(/\.bnote$/i, '')}” to “${folderLabel(toFolder)}”.`);
    return true;
  } catch (e) {
    toast(`Could not move: ${errorText(e)}`, 'error');
    return false;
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
    toast('Deleted. A copy is kept in “Deleted notes” on this device (Settings shows where).');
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
