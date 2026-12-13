<script lang="ts">
  import { onMount } from 'svelte';
  import Toolbar from './lib/components/Toolbar.svelte';
  import AppBar from './lib/components/AppBar.svelte';
  import { Download, X, ZoomIn, ZoomOut } from '@lucide/svelte';
  import NoteView from './lib/components/NoteView.svelte';
  import Sidebar from './lib/components/Sidebar.svelte';
  import BiblePanel from './lib/components/BiblePanel.svelte';
  import ModulesDialog from './lib/components/ModulesDialog.svelte';
  import SettingsDialog from './lib/components/SettingsDialog.svelte';
  import { app, bibleBridge, prefs, toast, toasts } from './lib/state.svelte';
  import { api, errorText, isTauri } from './lib/backend';
  import { copyNoteAsPicture, notePdf, notePng } from './lib/notes/export';
  import type { InkEngine, ToolState } from './lib/ink/engine';
  import type { PageBackground, PageColor, ViewState } from './lib/ink/model';
  import { checkForOutsideChanges, current, flushSave, markViewDirty, newNote, restoreSession, sanitizeTitle } from './lib/notes/session.svelte';
  import { loadModules } from './lib/bible/modules';
  import { setEsvAvailable } from './lib/bible/source';
  import { restartAndInstall, startUpdater, updater } from './lib/updater.svelte';

  let engine = $state<InkEngine | null>(null);
  let noteView: NoteView;
  let zoom = $state(1);
  let canUndo = $state(false);
  let canRedo = $state(false);
  let textFocused = $state(false);
  let pageBackground: PageBackground = $state('ruled');
  let pageColor: PageColor = $state('white');
  let imageInput: HTMLInputElement;
  let portrait = $state(false);

  const tool: ToolState = $derived({
    kind: prefs.tool,
    pen: prefs.pens[prefs.activePen] ?? prefs.pens[0],
    highlighter: prefs.highlighters[prefs.activeHighlighter] ?? prefs.highlighters[0],
    shape: prefs.shape,
    eraserMode: prefs.eraserMode,
    eraserSize: prefs.eraserSize,
    fingerDraws: prefs.fingerDraws,
    barrelButton: prefs.barrelButton,
    smoothing: prefs.inkSmoothing,
  });

  // theme
  $effect(() => {
    const t = prefs.theme;
    const apply = () => {
      const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    };
    apply();
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  });

  $effect(() => {
    const title = current.title ? `${current.title} – Bible Notes` : 'Bible Notes';
    document.title = title;
    if (isTauri) import('@tauri-apps/api/window').then((m) => m.getCurrentWindow().setTitle(title)).catch(() => {});
  });

  function updateLayout() {
    portrait = window.innerWidth < 1000 && window.innerHeight > window.innerWidth;
  }

  onMount(() => {
    updateLayout();
    window.addEventListener('resize', updateLayout);
    startUpdater();
    void (async () => {
      await loadModules();
      try {
        const s = await api.settings();
        setEsvAvailable(!!s.esvApiKey.trim());
      } catch {
        /* ignore */
      }
    })();
    // notes changed by a sync service (Nextcloud, OneDrive, …): refresh the list / the open note
    let checkTimer = 0;
    const scheduleCheck = () => {
      clearTimeout(checkTimer);
      checkTimer = window.setTimeout(() => void checkForOutsideChanges(), 700);
    };
    void api.watchNotes().catch(() => {});
    let unlistenNotes: (() => void) | undefined;
    void api.onNotesChanged(scheduleCheck).then((u) => (unlistenNotes = u));
    window.addEventListener('focus', scheduleCheck);
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushSave();
      else scheduleCheck();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', () => void flushSave());
    let unlisten: (() => void) | undefined;
    if (isTauri) {
      import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
        const win = getCurrentWindow();
        unlisten = await win.onCloseRequested(async (e) => {
          e.preventDefault();
          try {
            await flushSave();
          } finally {
            await win.destroy();
          }
        });
      });
    }
    return () => {
      window.removeEventListener('focus', scheduleCheck);
      unlistenNotes?.();
      window.removeEventListener('resize', updateLayout);
      document.removeEventListener('visibilitychange', onHide);
      unlisten?.();
    };
  });

  async function onEngineReady(e: InkEngine) {
    engine = e;
    await restoreSession();
    syncPageStyle();
  }

  function syncPageStyle() {
    const d = engine?.snapshotDoc();
    if (d) {
      pageBackground = d.background;
      pageColor = d.pageColor;
    }
  }

  // new note loaded -> reset picture URLs and page style
  let lastPath: string | null = null;
  $effect(() => {
    const p = current.path;
    if (p !== lastPath) {
      lastPath = p;
      noteView?.resetAssets();
      syncPageStyle();
    }
  });

  function onZoom(f: number | 'reset') {
    if (!engine) return;
    if (f === 'reset') engine.zoomAt(1);
    else engine.zoomBy(f);
  }

  async function exportNote(kind: 'copy' | 'pdf' | 'png', whitePaper: boolean) {
    if (!engine) return;
    const doc = engine.snapshotDoc();
    doc.title = current.title;
    const name = sanitizeTitle(current.title) || 'Bible Notes';
    try {
      if (kind === 'copy') {
        await copyNoteAsPicture(doc, { whitePaper });
        toast('Copied. In OneNote, click where it should go and press Ctrl+V.', 'info', 6000);
      } else if (kind === 'pdf') {
        const bytes = await notePdf(doc, { whitePaper });
        if (await api.saveExport(`${name}.pdf`, bytes, 'pdf')) toast('PDF saved. In OneNote: Insert → File Printout.', 'info', 6000);
      } else {
        const blob = await notePng(doc, { whitePaper });
        if (await api.saveExport(`${name}.png`, new Uint8Array(await blob.arrayBuffer()), 'png')) toast('Picture saved.');
      }
    } catch (e) {
      toast(`Export failed: ${errorText(e)}`, 'error', 7000);
    }
  }

  function setPageStyle(bg: PageBackground, color: PageColor) {
    engine?.setPageStyle(bg, color);
    pageBackground = bg;
    pageColor = color;
  }

  function isEditing(t: EventTarget | null) {
    const el = t as HTMLElement | null;
    return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
  }

  function onKey(e: KeyboardEvent) {
    const ctrl = e.ctrlKey || e.metaKey;
    const editing = isEditing(e.target);
    if (ctrl && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void flushSave();
      return;
    }
    if (ctrl && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      void newNote();
      return;
    }
    if (ctrl && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      onZoom(1.2);
      return;
    }
    if (ctrl && e.key === '-') {
      e.preventDefault();
      onZoom(1 / 1.2);
      return;
    }
    if (ctrl && e.key === '0') {
      e.preventDefault();
      onZoom('reset');
      return;
    }
    if (editing || !engine) return;
    if (ctrl && e.key === 'Home') {
      e.preventDefault();
      engine.scrollToTop();
      return;
    }
    const k = e.key.toLowerCase();
    if (ctrl && k === 'z' && !e.shiftKey) {
      e.preventDefault();
      engine.undo();
    } else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) {
      e.preventDefault();
      engine.redo();
    } else if (ctrl && k === 'c') {
      if (engine.hasSelection) {
        e.preventDefault();
        noteView.copySelection(false);
      } else if (!getSelection()?.toString() && bibleBridge.copySelectedVerses?.()) {
        // verses selected in the Bible panel are copied as text
        e.preventDefault();
      }
    } else if (ctrl && k === 'x') {
      if (engine.hasSelection) {
        e.preventDefault();
        noteView.copySelection(true);
      }
    } else if (ctrl && k === 'a') {
      e.preventDefault();
      prefs.tool = 'lasso';
      engine.selectAll();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && engine.hasSelection) {
      e.preventDefault();
      engine.deleteSelection();
    } else if (e.key === 'Escape') {
      if (!engine.cancelPlacing()) engine.clearSelection();
    } else if (!ctrl && !e.altKey && e.key.length === 1 && !app.showModules && !app.showSettings) {
      // typing anywhere on the page starts a text box
      e.preventDefault();
      engine.startTyping(e.key);
    }
  }

  // splitter between note and Bible
  function startSplit(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const right = prefs.biblePosition === 'right';
      if (portrait) {
        const h = right ? window.innerHeight - ev.clientY : ev.clientY;
        prefs.bibleWidth = Math.min(window.innerHeight * 0.75, Math.max(220, h));
      } else {
        const w = right ? window.innerWidth - ev.clientX : ev.clientX;
        prefs.bibleWidth = Math.min(window.innerWidth * 0.7, Math.max(300, w));
      }
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  }

</script>

<svelte:window onkeydown={onKey} />

<div class="app" class:portrait class:bible-right={prefs.biblePosition === 'right'}>
  {#if prefs.bibleOpen}
    <div class="biblewrap" style={portrait ? `height:${Math.min(prefs.bibleWidth, 700)}px` : `width:${prefs.bibleWidth}px`}>
      <BiblePanel />
    </div>
    <div class="splitter" role="separator" aria-orientation={portrait ? 'horizontal' : 'vertical'} onpointerdown={startSplit}></div>
  {/if}
  <div class="notescol">
    {#if prefs.sidebarOpen}
      <!-- the list of earlier notes pops out over the page and closes again when you pick one or start writing -->
      <div class="drawer">
        <Sidebar />
      </div>
    {/if}
    <main class="notes">
      <AppBar
        {canUndo}
        {canRedo}
        {pageBackground}
        {pageColor}
        onUndo={() => engine?.undo()}
        onRedo={() => engine?.redo()}
        onPageStyle={setPageStyle}
        onExport={exportNote}
      />
      <Toolbar {textFocused} {pageColor} onInsertImage={() => imageInput.click()} />
      <div class="canvaswrap">
        <NoteView
          bind:this={noteView}
          {tool}
          onView={(v: ViewState, byUser: boolean) => {
            zoom = v.zoom;
            if (engine && byUser) markViewDirty();
          }}
          onHistory={(u, r) => {
            canUndo = u;
            canRedo = r;
          }}
          onReady={onEngineReady}
          onTextFocus={(f) => (textFocused = f)}
        />
        <div class="zoombox no-ink">
          <button title="Zoom out (Ctrl+−)" onclick={() => onZoom(1 / 1.2)}><ZoomOut size={18} /></button>
          <button class="pct" title="Reset zoom (Ctrl+0)" onclick={() => onZoom('reset')}>{Math.round(zoom * 100)}%</button>
          <button title="Zoom in (Ctrl++)" onclick={() => onZoom(1.2)}><ZoomIn size={18} /></button>
        </div>
        {#if updater.available && !updater.dismissed && (updater.ready || !prefs.autoUpdate || updater.downloading)}
          <div class="updatebox no-ink" role="status">
            <Download size={16} />
            <span>
              {#if updater.downloading}
                Downloading Bible Notes {updater.available.version}…
              {:else if updater.ready}
                Bible Notes {updater.ready} is ready{prefs.autoUpdate ? ' – it is installed when you close the app' : ''}.
              {:else}
                Bible Notes {updater.available.version} is available.
              {/if}
            </span>
            {#if !updater.downloading}
              <button class="go" onclick={() => void restartAndInstall()}>{updater.ready ? 'Restart now' : 'Update now'}</button>
            {/if}
            <button class="x" title="Later" aria-label="Later" onclick={() => (updater.dismissed = true)}><X size={16} /></button>
          </div>
        {/if}
      </div>
    </main>
  </div>
</div>

<input
  bind:this={imageInput}
  type="file"
  accept="image/*"
  multiple
  hidden
  onchange={(e) => {
    const f = (e.currentTarget as HTMLInputElement).files;
    if (f?.length) noteView.addImages([...f]);
    (e.currentTarget as HTMLInputElement).value = '';
  }}
/>

{#if app.showModules}<ModulesDialog />{/if}
{#if app.showSettings}<SettingsDialog />{/if}

<div class="toasts" aria-live="polite">
  {#each toasts as t (t.id)}
    <div class="toast" class:error={t.kind === 'error'}>{t.text}</div>
  {/each}
</div>



<style>
  .app {
    display: flex;
    height: 100vh;
    width: 100vw;
    overflow: hidden;
  }
  .app.bible-right {
    flex-direction: row-reverse;
  }
  .app.portrait {
    flex-direction: column;
  }
  .app.portrait.bible-right {
    flex-direction: column-reverse;
  }
  .notescol {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
  }
  .notescol {
    position: relative;
  }
  .drawer {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    z-index: 50;
    display: flex;
    box-shadow: 8px 0 24px rgba(0, 0, 0, 0.18);
  }
  .notes {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .canvaswrap {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .zoombox {
    position: absolute;
    right: 14px;
    bottom: 14px;
    display: flex;
    align-items: center;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 999px;
    box-shadow: var(--shadow);
    padding: 2px;
    opacity: 0.92;
  }
  .zoombox button {
    height: 36px;
    min-width: 36px;
    border: 0;
    border-radius: 999px;
    background: none;
    color: var(--text);
    display: grid;
    place-items: center;
  }
  .zoombox button:hover {
    background: var(--hover);
  }
  .zoombox .pct {
    min-width: 54px;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  .updatebox {
    position: absolute;
    left: 14px;
    bottom: 14px;
    max-width: calc(100% - 200px);
    display: flex;
    align-items: center;
    gap: 8px;
    background: var(--panel);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
    padding: 4px 4px 4px 12px;
    font-size: 13px;
  }
  .updatebox .go {
    height: 32px;
    border: 0;
    border-radius: 8px;
    background: var(--accent);
    color: #fff;
    padding: 0 12px;
    font: inherit;
    white-space: nowrap;
  }
  .updatebox .x {
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--muted);
    display: grid;
    place-items: center;
  }
  .updatebox .x:hover {
    background: var(--hover);
  }
  .splitter {
    flex: none;
    width: 6px;
    cursor: col-resize;
    background: var(--border);
    touch-action: none;
  }
  .splitter:hover {
    background: var(--accent);
  }
  .portrait .splitter {
    width: auto;
    height: 8px;
    cursor: row-resize;
  }
  .biblewrap {
    flex: none;
    display: flex;
    min-width: 0;
    min-height: 0;
  }
  .biblewrap > :global(*) {
    flex: 1;
  }
  .toasts {
    position: fixed;
    bottom: 18px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 200;
    pointer-events: none;
  }
  .toast {
    background: var(--toast);
    color: #fff;
    padding: 10px 16px;
    border-radius: 10px;
    font-size: 14px;
    box-shadow: var(--shadow);
    max-width: 80vw;
  }
  .toast.error {
    background: var(--danger);
  }
</style>
