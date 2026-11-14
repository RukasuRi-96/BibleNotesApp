<script lang="ts">
  import { FolderOpen, Undo2, Redo2, BookOpen, Settings, Library, FileText, Share, ClipboardCopy, FileDown, ImageDown } from '@lucide/svelte';
  import { app, prefs } from '../state.svelte';
  import { current, renameCurrent } from '../notes/session.svelte';
  import type { PageBackground, PageColor } from '../ink/model';

  interface Props {
    canUndo: boolean;
    canRedo: boolean;
    pageBackground: PageBackground;
    pageColor: PageColor;
    onUndo: () => void;
    onRedo: () => void;
    onPageStyle: (bg: PageBackground, color: PageColor) => void;
    onExport: (kind: 'copy' | 'pdf' | 'png', whitePaper: boolean) => Promise<void>;
  }
  let { canUndo, canRedo, pageBackground, pageColor, onUndo, onRedo, onPageStyle, onExport }: Props = $props();
  let exportMenu = $state(false);
  let whitePaper = $state(true);
  let exporting = $state(false);
  const darkPaper = $derived(pageColor === 'dark' || pageColor === 'black');

  async function runExport(kind: 'copy' | 'pdf' | 'png') {
    exporting = true;
    try {
      await onExport(kind, darkPaper && whitePaper);
      exportMenu = false;
    } finally {
      exporting = false;
    }
  }

  let titleValue = $state('');
  let pageMenu = $state(false);

  $effect(() => {
    titleValue = current.title;
  });

  function commitTitle() {
    const t = titleValue.trim();
    if (t && t !== current.title) void renameCurrent(t);
    else titleValue = current.title;
  }

  const created = $derived(
    current.created ? new Date(current.created).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '',
  );

  function onWindowDown(e: PointerEvent) {
    if (pageMenu && !(e.target as HTMLElement).closest('.pagemenu, [data-pagemenu]')) pageMenu = false;
    if (exportMenu && !(e.target as HTMLElement).closest('.exportmenu, [data-exportmenu]')) exportMenu = false;
  }
</script>

<svelte:window onpointerdown={onWindowDown} />

<div class="appbar no-ink">
  <button
    class="mynotes"
    class:on={prefs.sidebarOpen}
    data-notes-toggle
    title="Show my earlier notes"
    onclick={() => (prefs.sidebarOpen = !prefs.sidebarOpen)}
  >
    <FolderOpen size={19} /> My notes
  </button>
  <div class="titlebox">
    <input
      class="title"
      bind:value={titleValue}
      placeholder="Title"
      aria-label="Note title"
      onblur={commitTitle}
      onkeydown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
    />
    <span class="meta">
      {created}
      · <span class:err={app.saveState === 'error'} title={app.saveError}>
        {app.saveState === 'saving' ? 'Saving…' : app.saveState === 'dirty' ? 'Edited' : app.saveState === 'error' ? 'Not saved!' : 'Saved'}
      </span>
    </span>
  </div>
  <button title="Undo (Ctrl+Z)" disabled={!canUndo} onclick={onUndo}><Undo2 size={20} /></button>
  <button title="Redo (Ctrl+Y)" disabled={!canRedo} onclick={onRedo}><Redo2 size={20} /></button>
  <div class="anchor">
    <button title="Page lines & paper" data-pagemenu onclick={() => (pageMenu = !pageMenu)}><FileText size={20} /></button>
    {#if pageMenu}
      <div class="pagemenu">
        <div class="label">Lines</div>
        <div class="row">
          {#each [['plain', 'Plain'], ['ruled', 'Ruled'], ['grid', 'Grid'], ['dots', 'Dots']] as [id, label] (id)}
            <button class="chip" class:on={pageBackground === id} onclick={() => onPageStyle(id as PageBackground, pageColor)}>{label}</button>
          {/each}
        </div>
        <div class="label">Paper</div>
        <div class="row">
          {#each [['white', 'White'], ['cream', 'Cream'], ['dark', 'Dark grey'], ['black', 'Black']] as [id, label] (id)}
            <button class="chip" class:on={pageColor === id} onclick={() => onPageStyle(pageBackground, id as PageColor)}>{label}</button>
          {/each}
        </div>
        <label class="check">
          <input
            type="checkbox"
            checked={prefs.defaultBackground === pageBackground && prefs.defaultPageColor === pageColor}
            onchange={() => {
              prefs.defaultBackground = pageBackground;
              prefs.defaultPageColor = pageColor;
            }}
          />
          Use for new notes
        </label>
      </div>
    {/if}
  </div>
  <div class="anchor">
    <button title="Export – to OneNote, PDF or picture" data-exportmenu onclick={() => (exportMenu = !exportMenu)}><Share size={20} /></button>
    {#if exportMenu}
      <div class="pagemenu exportmenu">
        <button class="item" disabled={exporting} onclick={() => runExport('copy')}>
          <ClipboardCopy size={18} />
          <span><b>Copy page as picture</b><small>Then in OneNote press Ctrl+V</small></span>
        </button>
        <button class="item" disabled={exporting} onclick={() => runExport('pdf')}>
          <FileDown size={18} />
          <span><b>Save as PDF…</b><small>OneNote: Insert → File Printout – you can write on it</small></span>
        </button>
        <button class="item" disabled={exporting} onclick={() => runExport('png')}>
          <ImageDown size={18} />
          <span><b>Save as picture (PNG)…</b><small>For OneNote, email or printing</small></span>
        </button>
        {#if darkPaper}
          <label class="check"><input type="checkbox" bind:checked={whitePaper} /> Export on white paper</label>
        {/if}
        {#if exporting}<p class="busy">Preparing…</p>{/if}
      </div>
    {/if}
  </div>
  <span class="sep"></span>
  <button title="Bible modules – install & download" onclick={() => (app.showModules = true)}><Library size={20} /></button>
  <button class:on={prefs.bibleOpen} title="Show / hide the Bible" onclick={() => (prefs.bibleOpen = !prefs.bibleOpen)}>
    <BookOpen size={20} />
  </button>
  <button title="Settings" onclick={() => (app.showSettings = true)}><Settings size={20} /></button>
</div>

<style>
  .appbar {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px 8px;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    min-height: 54px;
  }
  button {
    flex: none;
    min-width: 40px;
    height: 40px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 0;
    border-radius: 9px;
    background: none;
    color: var(--text);
  }
  button:hover:not(:disabled) {
    background: var(--hover);
  }
  button:disabled {
    opacity: 0.35;
  }
  button.on {
    background: var(--active);
    color: var(--accent-strong);
  }
  .mynotes {
    gap: 6px;
    padding: 0 10px;
    font-size: 13px;
    font-weight: 600;
  }
  .titlebox {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding: 0 8px;
  }
  .title {
    border: 0;
    background: none;
    color: var(--text);
    font: 600 18px var(--ui-font);
    outline: none;
    padding: 0;
    min-width: 0;
    text-overflow: ellipsis;
  }
  .title:focus {
    box-shadow: 0 2px 0 var(--accent);
  }
  .meta {
    font-size: 11.5px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .err {
    color: var(--danger);
    font-weight: 600;
  }
  .sep {
    flex: none;
    width: 1px;
    height: 26px;
    background: var(--border);
    margin: 0 4px;
  }
  .anchor {
    position: relative;
  }
  .pagemenu {
    position: absolute;
    right: 0;
    top: 46px;
    width: 280px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
    padding: 10px;
    z-index: 60;
  }
  .label {
    font-size: 12px;
    color: var(--muted);
    margin-top: 4px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 4px 0 8px;
  }
  .chip {
    height: 34px;
    padding: 0 10px;
    background: var(--hover);
    font-size: 13px;
    border-radius: 8px;
  }
  .chip.on {
    box-shadow: inset 0 0 0 1.5px var(--accent);
  }
  .exportmenu {
    width: 320px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .exportmenu .item {
    justify-content: flex-start;
    gap: 12px;
    height: auto;
    padding: 9px 10px;
    text-align: left;
  }
  .exportmenu .item span {
    display: flex;
    flex-direction: column;
    font-size: 14px;
  }
  .exportmenu small {
    color: var(--muted);
    font-size: 12px;
  }
  .busy {
    margin: 4px 10px;
    font-size: 12px;
    color: var(--muted);
  }
  .check {
    padding: 6px 10px 2px;
    display: flex;
    gap: 8px;
    align-items: center;
    font-size: 13px;
  }
</style>
