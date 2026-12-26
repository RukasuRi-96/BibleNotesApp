<script lang="ts">
  import { FilePlus2, FolderPlus, Folder, FolderOpen, FileText, MoreHorizontal, ChevronRight, ChevronDown, Search, ExternalLink, X, FolderInput, Home } from '@lucide/svelte';
  import { library, current, openNote, newNote, createFolder, renamePath, deletePath, folderOf, movePath } from '../notes/session.svelte';
  import { prefs } from '../state.svelte';
  import { api, isTauri } from '../backend';
  import type { LibraryEntry } from '../types';

  let filter = $state('');
  let collapsed: Record<string, boolean> = $state({});
  let menuFor = $state<string | null>(null);
  let renaming = $state<string | null>(null);
  let renameValue = $state('');
  let newFolderIn = $state<string | null>(null);
  let newFolderName = $state('');
  /** the note or folder whose "Move to" list is open */
  let moving = $state<string | null>(null);
  /** dragging a note or folder onto another folder */
  let dragging = $state<{ path: string; isDir: boolean } | null>(null);
  let dropOn = $state<string | null>(null);

  /** may `item` be moved into `folder`? ('' = the top of My notes) */
  function canMoveInto(item: { path: string; isDir: boolean }, folder: string) {
    if (folderOf(item.path) === folder) return false;
    return !item.isDir || (folder !== item.path && !folder.startsWith(item.path + '/'));
  }

  /** the folders a note or folder can be moved to, with where it is now */
  function moveChoices(e: LibraryEntry) {
    const folders = ['', ...library.entries.filter((x) => x.isDir).map((x) => x.path)];
    return folders
      .filter((f) => !e.isDir || (f !== e.path && !f.startsWith(e.path + '/')))
      .map((f) => ({ path: f, label: f ? f.split('/').pop()! : 'My notes (top level)', depth: f ? depth(f) + 1 : 0, here: folderOf(e.path) === f }));
  }

  async function moveTo(e: LibraryEntry, folder: string) {
    moving = null;
    menuFor = null;
    if (await movePath(e.path, folder, e.isDir)) collapsed[folder] = false;
  }

  function onDragStart(ev: DragEvent, e: LibraryEntry) {
    if (!ev.dataTransfer) return;
    dragging = { path: e.path, isDir: e.isDir };
    ev.dataTransfer.setData('application/x-biblenotes-note', e.path);
    ev.dataTransfer.effectAllowed = 'move';
  }

  /** over a folder: into it; over a note: into that note's folder; over empty space: the top level */
  function dropTarget(ev: DragEvent): string | null {
    if (!dragging) return null;
    const row = (ev.target as HTMLElement).closest<HTMLElement>('.row[data-row]');
    const folder = row ? (row.dataset.dir === '1' ? row.dataset.row! : folderOf(row.dataset.row!)) : '';
    return canMoveInto(dragging, folder) ? folder : null;
  }

  function onDragOver(ev: DragEvent) {
    const t = dropTarget(ev);
    dropOn = t;
    if (t === null) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
  }

  async function onDrop(ev: DragEvent) {
    const t = dropTarget(ev);
    const item = dragging;
    dragging = null;
    dropOn = null;
    if (t === null || !item) return;
    ev.preventDefault();
    if (await movePath(item.path, t, item.isDir)) collapsed[t] = false;
  }

  function depth(path: string) {
    return path.split('/').length - 1;
  }

  function hiddenByCollapse(e: LibraryEntry) {
    const parts = e.path.split('/');
    for (let i = 1; i < parts.length; i++) if (collapsed[parts.slice(0, i).join('/')]) return true;
    return false;
  }

  const rows = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    // search results from all folders: newest date first, like the list itself
    if (q) return library.entries.filter((e) => !e.isDir && e.name.toLowerCase().includes(q)).sort((a, b) => noteDate(b) - noteDate(a));
    return library.entries.filter((e) => !hiddenByCollapse(e));
  });

  /** the date the list is sorted by: the date in the note's title, otherwise when it was made */
  function noteDate(e: LibraryEntry) {
    return e.date ?? e.modified;
  }

  function fmtDay(ms: number) {
    const d = new Date(ms);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return 'Today';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  }

  function lastChanged(ms: number) {
    return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function startRename(e: LibraryEntry) {
    renaming = e.path;
    renameValue = e.name;
    menuFor = null;
  }

  async function finishRename(e: LibraryEntry) {
    const v = renameValue.trim();
    renaming = null;
    if (v && v !== e.name) await renamePath(e.path, v, e.isDir);
  }

  async function remove(e: LibraryEntry) {
    menuFor = null;
    const what = e.isDir ? `the folder “${e.name}” and all notes in it` : `“${e.name}”`;
    if (confirm(`Delete ${what}?\n\nIt is moved to the “.trash” folder inside your notes folder, so you can still get it back.`)) await deletePath(e.path);
  }

  function startNewFolder(parent: string) {
    newFolderIn = parent;
    newFolderName = '';
    menuFor = null;
  }

  async function finishNewFolder() {
    const parent = newFolderIn ?? '';
    newFolderIn = null;
    if (newFolderName.trim()) await createFolder(parent, newFolderName.trim());
  }

  function focusSelect(el: HTMLInputElement) {
    el.focus();
    el.select();
  }

  function close() {
    prefs.sidebarOpen = false;
  }

  async function open(path: string) {
    await openNote(path);
    close();
  }

  async function create(folder: string) {
    await newNote(folder);
    close();
  }

  function onWindowDown(e: PointerEvent) {
    const t = e.target as HTMLElement;
    if (menuFor && !t.closest('.rowmenu, .more')) menuFor = null;
    if (moving && !t.closest('.rowmenu, .more')) moving = null;
    // tapping the page (or starting to write) puts the list away
    if (!t.closest('.sidebar, [data-notes-toggle]')) close();
  }
</script>

<svelte:window onpointerdown={onWindowDown} />

<aside class="sidebar no-ink">
  <header>
    <h2>My notes</h2>
    <button title="New note" onclick={() => create(prefs.currentFolder)}><FilePlus2 size={19} /></button>
    <button title="New folder" onclick={() => startNewFolder('')}><FolderPlus size={19} /></button>
    <button title="Close" onclick={close}><X size={19} /></button>
  </header>
  <label class="search">
    <Search size={15} />
    <input placeholder="Find a note" bind:value={filter} />
  </label>

  <div
    class="list"
    class:droptop={dropOn === ''}
    role="tree"
    tabindex="-1"
    ondragover={onDragOver}
    ondragleave={(ev) => !(ev.currentTarget as HTMLElement).contains(ev.relatedTarget as Node) && (dropOn = null)}
    ondrop={onDrop}
  >
    {#if newFolderIn === ''}
      <div class="row editing">
        <Folder size={16} />
        <input
          use:focusSelect
          placeholder="Folder name"
          bind:value={newFolderName}
          onkeydown={(e) => {
            if (e.key === 'Enter') finishNewFolder();
            if (e.key === 'Escape') newFolderIn = null;
          }}
          onblur={finishNewFolder}
        />
      </div>
    {/if}
    {#each rows as e (e.path)}
      <div
        class="row"
        class:dir={e.isDir}
        class:current={!e.isDir && e.path === current.path}
        class:infolder={!e.isDir && folderOf(e.path) === prefs.currentFolder && prefs.currentFolder !== ''}
        class:droptarget={e.isDir && dropOn === e.path}
        class:dragged={dragging?.path === e.path}
        style="--depth:{filter ? 0 : depth(e.path)}"
        data-row={e.path}
        data-dir={e.isDir ? '1' : '0'}
      >
        {#if renaming === e.path}
          {#if e.isDir}<Folder size={16} />{:else}<FileText size={16} />{/if}
          <input
            use:focusSelect
            bind:value={renameValue}
            onkeydown={(ev) => {
              if (ev.key === 'Enter') finishRename(e);
              if (ev.key === 'Escape') renaming = null;
            }}
            onblur={() => finishRename(e)}
          />
        {:else if e.isDir}
          <button
            class="main"
            draggable="true"
            ondragstart={(ev) => onDragStart(ev, e)}
            ondragend={() => ((dragging = null), (dropOn = null))}
            onclick={() => {
              collapsed[e.path] = !collapsed[e.path];
              prefs.currentFolder = e.path;
            }}
            ondblclick={() => startRename(e)}
          >
            {#if collapsed[e.path]}<ChevronRight size={15} /><Folder size={16} />{:else}<ChevronDown size={15} /><FolderOpen size={16} />{/if}
            <span class="name">{e.name}</span>
          </button>
        {:else}
          <button
            class="main"
            draggable="true"
            ondragstart={(ev) => onDragStart(ev, e)}
            ondragend={() => ((dragging = null), (dropOn = null))}
            onclick={() => open(e.path)}
            ondblclick={() => startRename(e)}
            title={`${e.path}\nLast changed ${lastChanged(e.modified)}\nDrag onto a folder to move it`}
            data-path={e.path}
          >
            <FileText size={16} />
            <span class="name">{e.name}</span>
            <span class="date">{fmtDay(noteDate(e))}</span>
          </button>
        {/if}
        <button class="more" title="More" onclick={() => ((moving = null), (menuFor = menuFor === e.path ? null : e.path))}><MoreHorizontal size={16} /></button>
        {#if moving === e.path}
          <div class="rowmenu moveto" role="menu" aria-label="Move {e.name} to">
            <div class="mhead">Move “{e.name}” to:</div>
            {#each moveChoices(e) as f (f.path)}
              <button role="menuitem" disabled={f.here} style="--d:{f.depth}" onclick={() => moveTo(e, f.path)} data-folder={f.path}>
                {#if f.path}<Folder size={15} />{:else}<Home size={15} />{/if}
                <span>{f.label}</span>
                {#if f.here}<small>here now</small>{/if}
              </button>
            {/each}
          </div>
        {:else if menuFor === e.path}
          <div class="rowmenu">
            {#if e.isDir}
              <button onclick={() => { menuFor = null; create(e.path); }}>New note here</button>
              <button onclick={() => startNewFolder(e.path)}>New folder inside</button>
            {/if}
            <button onclick={() => startRename(e)}>Rename</button>
            <button onclick={() => ((menuFor = null), (moving = e.path))}><span class="mi"><FolderInput size={15} /> Move to…</span></button>
            <button class="danger" onclick={() => remove(e)}>Delete</button>
          </div>
        {/if}
      </div>
      {#if newFolderIn === e.path && e.isDir}
        <div class="row editing" style="--depth:{depth(e.path) + 1}">
          <Folder size={16} />
          <input
            use:focusSelect
            placeholder="Folder name"
            bind:value={newFolderName}
            onkeydown={(ev) => {
              if (ev.key === 'Enter') finishNewFolder();
              if (ev.key === 'Escape') newFolderIn = null;
            }}
            onblur={finishNewFolder}
          />
        </div>
      {/if}
    {:else}
      <p class="empty">{filter ? 'No matching notes.' : 'No notes yet.'}</p>
    {/each}
  </div>

  {#if prefs.currentFolder}
    <button class="folderhint" onclick={() => (prefs.currentFolder = '')}>New notes go into “{prefs.currentFolder}” · use top level</button>
  {/if}
  {#if isTauri}
    <button class="openfolder" onclick={() => api.openFolder('notes')}><ExternalLink size={14} /> Open notes folder</button>
  {/if}
</aside>

<style>
  .sidebar {
    width: 260px;
    flex: none;
    display: flex;
    flex-direction: column;
    background: var(--panel-2);
    border-right: 1px solid var(--border);
    min-height: 0;
  }
  header {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 10px 8px 6px 14px;
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: 15px;
    font-weight: 650;
  }
  header button,
  .more {
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--text);
  }
  header button:hover,
  .more:hover {
    background: var(--hover);
  }
  .search {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 2px 10px 8px;
    padding: 0 10px;
    height: 36px;
    border-radius: 9px;
    background: var(--input);
    color: var(--muted);
  }
  .search input {
    border: 0;
    background: none;
    outline: none;
    flex: 1;
    min-width: 0;
    color: var(--text);
    font: inherit;
  }
  .list {
    flex: 1;
    overflow-y: auto;
    padding: 0 6px 10px;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    padding-left: calc(var(--depth) * 14px);
    border-radius: 8px;
  }
  .row.editing {
    gap: 6px;
    padding: 4px 8px 4px calc(8px + var(--depth) * 14px);
  }
  .row input {
    flex: 1;
    min-width: 0;
    height: 32px;
    border: 1px solid var(--accent);
    border-radius: 6px;
    padding: 0 8px;
    background: var(--input);
    color: var(--text);
    font: inherit;
  }
  .row.current {
    background: var(--active);
  }
  .row:hover:not(.current) {
    background: var(--hover);
  }
  .row .more {
    opacity: 0;
    width: 30px;
    height: 30px;
    flex: none;
  }
  .row:hover .more,
  .row.current .more {
    opacity: 1;
  }
  @media (pointer: coarse) {
    .row .more {
      opacity: 0.7;
    }
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    height: 40px;
    border: 0;
    background: none;
    color: var(--text);
    text-align: left;
    padding: 0 6px 0 8px;
    font: inherit;
  }
  .row.dir .main {
    font-weight: 600;
  }
  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .date {
    font-size: 11.5px;
    color: var(--muted);
    flex: none;
  }
  .rowmenu {
    position: absolute;
    right: 4px;
    top: 38px;
    z-index: 20;
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: var(--shadow);
    padding: 4px;
    min-width: 170px;
  }
  .rowmenu button {
    border: 0;
    background: none;
    color: var(--text);
    text-align: left;
    padding: 9px 12px;
    border-radius: 7px;
    font: inherit;
  }
  .rowmenu button:hover {
    background: var(--hover);
  }
  .mi {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .moveto {
    max-height: min(60vh, 420px);
    overflow-y: auto;
    min-width: 210px;
  }
  .mhead {
    font-size: 12px;
    color: var(--muted);
    padding: 6px 10px 4px;
    max-width: 230px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .moveto button {
    display: flex;
    align-items: center;
    gap: 7px;
    padding-left: calc(10px + var(--d, 0) * 12px);
  }
  .moveto button span {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .moveto button:disabled {
    opacity: 0.5;
  }
  .moveto small {
    font-size: 11px;
    color: var(--muted);
  }
  /* dragging a note onto a folder */
  .row.droptarget {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    box-shadow: inset 0 0 0 1.5px var(--accent);
    border-radius: 8px;
  }
  .row.dragged {
    opacity: 0.45;
  }
  .list.droptop {
    box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent) 45%, transparent);
    border-radius: 8px;
  }
  .danger {
    color: var(--danger) !important;
  }
  .empty {
    color: var(--muted);
    font-size: 13px;
    padding: 12px;
  }
  .folderhint,
  .openfolder {
    display: flex;
    align-items: center;
    gap: 6px;
    border: 0;
    border-top: 1px solid var(--border);
    background: none;
    color: var(--muted);
    font-size: 12px;
    padding: 10px 14px;
    text-align: left;
  }
  .folderhint:hover,
  .openfolder:hover {
    color: var(--text);
  }
</style>
