<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { InkEngine, type SelectionInfo, type ToolState } from '../ink/engine';
  import type { Item, TextItem, VerseMeta, ViewState } from '../ink/model';
  import { AssetUrls, prepareImage } from '../notes/images';
  import { markDirty, registerEngine } from '../notes/session.svelte';
  import { bibleBridge, notesBridge, prefs, toast } from '../state.svelte';
  import { errorText } from '../backend';
  import { bibleSources, getChapter, sourceInfo } from '../bible/source';
  import { verseBlock } from '../bible/verseblock';
  import { readClipboard } from '../clipboard';
  import {
    Trash2,
    Copy,
    Scissors,
    BookOpen,
    Type,
    CopyPlus,
    GripVertical,
    ClipboardPaste,
    ChevronDown,
    ChevronRight,
    ChevronsDownUp,
    ChevronsUpDown,
    Check,
    Languages,
    ListOrdered,
  } from '@lucide/svelte';

  interface Props {
    tool: ToolState;
    onView: (v: ViewState, byUser: boolean) => void;
    onHistory: (canUndo: boolean, canRedo: boolean) => void;
    onReady: (e: InkEngine) => void;
    onTextFocus: (focused: boolean) => void;
  }
  let { tool, onView, onHistory, onReady, onTextFocus }: Props = $props();

  let viewport: HTMLDivElement;
  let staticCanvas: HTMLCanvasElement;
  let liveCanvas: HTMLCanvasElement;
  let world: HTMLDivElement;
  let items: Item[] = $state.raw([]);
  let selection = $state<SelectionInfo | null>(null);
  let engine = $state<InkEngine | null>(null);
  let urls = new AssetUrls();
  let urlVersion = $state(0);
  let dropActive = $state(false);
  /** touch-and-hold / right-click menu: screen position and page point */
  let ctxMenu = $state<{ left: number; top: number; x: number; y: number } | null>(null);
  let pasting = $state(false);
  let zoom = $state(1);
  /** "Insert into note": waiting for the tap that chooses where the verses go */
  let placing = $state<{ label: string } | null>(null);
  /** where the verse would go (pen hover / mouse), in viewport pixels */
  let ghost = $state<{ x: number; y: number } | null>(null);
  /** the list of Bible versions for a verse block */
  let verMenu = $state<{ id: string; left: number; top?: number; bottom?: number } | null>(null);
  const VERSE_W = 440;

  const RECOLOR = ['#1b1b1b', '#1f4fd1', '#c62828', '#2e7d32', '#ef6c00', '#6a1b9a'];
  const CLIP_MARK = '⁣bible-notes-clipboard';

  onMount(() => {
    const e = new InkEngine(
      viewport,
      staticCanvas,
      liveCanvas,
      world,
      {
        onChange: () => markDirty(),
        onItems: (it) => {
          items = it;
        },
        onView: (v, byUser) => {
          zoom = v.zoom;
          onView(v, byUser);
        },
        onSelection: (s) => {
          selection = s;
          if (s) ctxMenu = null;
        },
        onContextMenu: (at) => (ctxMenu = at),
        onHistory: (u, r) => onHistory(u, r),
        focusText: (id, atEnd) => void focusText(id, atEnd),
        openVerse: (item) => bibleBridge.openVerseItem?.(item),
      },
      tool,
    );
    engine = e;
    registerEngine(e);
    notesBridge.placeVerses = (blocks) =>
      new Promise<boolean>((resolve) => {
        if (!blocks.length) return resolve(false);
        const versions = blocks.map((b) => b.meta.version).filter(Boolean).join(', ');
        placing = { label: `${blocks[0].meta.ref}${versions ? ` (${versions})` : ''}` };
        ghost = null;
        e.choosePlace(async (pt) => {
          placing = null;
          ghost = null;
          if (!pt) return resolve(false);
          await insertStacked(blocks, pt);
          resolve(true);
        });
      });
    notesBridge.insertPlainText = (text: string) => {
      e.insertText(undefined, undefined, textToHtml(text));
    };
    onReady(e);
    window.addEventListener('paste', onPaste);
  });

  onDestroy(() => {
    window.removeEventListener('paste', onPaste);
    engine?.destroy();
    registerEngine(null);
    urls.clear();
  });

  $effect(() => {
    engine?.setTool($state.snapshot(tool) as ToolState);
  });

  /** verse blocks from the tapped point downwards, one below the other */
  async function insertStacked(blocks: { meta: VerseMeta; html: string }[], pt: { x: number; y: number }) {
    if (!engine) return;
    const p = engine.fitInView(pt.x, pt.y, VERSE_W);
    let y = p.y;
    for (const b of blocks) {
      const it = engine.insertText(p.x, y, b.html, b.meta, VERSE_W, prefs.verseLines);
      // let the block render so the next one goes below its real height
      await tick();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const el = world.querySelector<HTMLElement>(`[data-item="${CSS.escape(it.id)}"]`);
      y = it.y + Math.max(it.h, el?.offsetHeight ?? 0) + 16 + 12;
    }
  }

  export function cancelPlacing() {
    return engine?.cancelPlacing() ?? false;
  }

  function onViewportMove(e: PointerEvent) {
    if (!placing || e.pointerType === 'touch') return;
    const r = viewport.getBoundingClientRect();
    ghost = { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // ---------------------------------------------------------------- Bible version of a verse block
  function openVerMenu(id: string, anchor: HTMLElement) {
    const r = anchor.getBoundingClientRect();
    const v = viewport.getBoundingClientRect();
    const left = Math.min(r.left - v.left, v.width - 300);
    // open upwards when there is little room below
    verMenu = v.bottom - r.bottom < 260 ? { id, left, bottom: v.bottom - r.top + 4 } : { id, left, top: r.bottom - v.top + 4 };
  }

  async function switchVersion(id: string, source: string) {
    verMenu = null;
    const it = items.find((i) => i.id === id);
    if (!engine || !it || it.type !== 'text' || !it.verse || it.verse.source === source) return;
    const v = it.verse;
    const info = sourceInfo(source);
    const name = info?.abbreviation ?? source;
    try {
      const data = await getChapter(source, v.book, v.chapter);
      const b = verseBlock({ id: source, abbreviation: info?.abbreviation ?? '', rules: info?.rules ?? [] }, v.book, v.chapter, v.verses, data, prefs.bible.bookLang);
      if (!b.text.trim()) {
        toast(`${name} does not have ${v.ref}.`, 'error');
        return;
      }
      engine.setVerse(id, b.meta, b.html);
    } catch (err) {
      toast(`Could not load ${name}: ${errorText(err)}`, 'error');
    }
  }

  /** called by App when a different note is loaded */
  export function resetAssets() {
    urls.clear();
    urlVersion++;
  }

  function imageUrl(asset: string) {
    void urlVersion;
    return engine ? urls.get(asset, engine.assets) : '';
  }

  function textToHtml(text: string) {
    const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return esc
      .split(/\r?\n/)
      .map((l) => `<div>${l || '<br>'}</div>`)
      .join('');
  }

  async function focusText(id: string, atEnd = true) {
    await tick();
    const body = world.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"] .body`);
    if (!body) return;
    body.focus({ preventScroll: true });
    placeCaret(body, atEnd);
    // a pen/mouse click that is still being processed can move the focus away again
    requestAnimationFrame(() => {
      if (document.activeElement !== body && body.isConnected) {
        body.focus({ preventScroll: true });
        placeCaret(body, atEnd);
      }
    });
  }

  function placeCaret(body: HTMLElement, atEnd: boolean) {
    if (atEnd) {
      const r = document.createRange();
      r.selectNodeContents(body);
      r.collapse(false);
      const s = getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
    }
  }

  // ---------------------------------------------------------------- text box behaviour (Svelte action)
  function textBody(el: HTMLElement, item: TextItem) {
    let current = item;
    el.innerHTML = item.html;
    const id = () => current.id;
    const ro = new ResizeObserver(() => {
      const box = el.parentElement;
      if (box) engine?.setItemHeight(id(), box.offsetHeight);
    });
    ro.observe(el);
    const onFocus = () => {
      engine?.beginTextEdit(id());
      onTextFocus(true);
    };
    const onInput = () => engine?.textInput(id(), el.innerHTML);
    const onBlur = () => {
      engine?.commitTextEdit();
      onTextFocus(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        el.blur();
      }
    };
    const onPasteText = (e: ClipboardEvent) => {
      // keep notes clean: paste text without foreign formatting
      const text = e.clipboardData?.getData('text/plain');
      if (text !== undefined && !e.clipboardData?.files.length) {
        e.preventDefault();
        e.stopPropagation();
        document.execCommand('insertText', false, text);
      }
    };
    el.addEventListener('focus', onFocus);
    el.addEventListener('input', onInput);
    el.addEventListener('blur', onBlur);
    el.addEventListener('paste', onPasteText);
    el.addEventListener('keydown', onKeyDown);
    return {
      update(next: TextItem) {
        current = next;
        if (document.activeElement !== el && el.innerHTML !== next.html) el.innerHTML = next.html;
      },
      destroy() {
        ro.disconnect();
        el.removeEventListener('focus', onFocus);
        el.removeEventListener('input', onInput);
        el.removeEventListener('blur', onBlur);
        el.removeEventListener('paste', onPasteText);
        el.removeEventListener('keydown', onKeyDown);
      },
    };
  }

  // ---------------------------------------------------------------- pictures, drag & drop, paste
  export async function addImages(files: Iterable<File>, at?: { clientX: number; clientY: number }) {
    if (!engine) return;
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      try {
        const img = await prepareImage(f);
        engine.addAsset({ id: img.id, mime: img.mime, data: img.data });
        const p = at ? engine.clientToPage(at.clientX, at.clientY) : undefined;
        engine.insertImage(img.id, img.width, img.height, p?.x, p?.y);
        if (at) at = { clientX: at.clientX + 24, clientY: at.clientY + 24 };
      } catch (e) {
        toast(`Could not add picture: ${errorText(e)}`, 'error');
      }
    }
  }

  /** Paste at a point on the page: ink copied in this app, or a picture / text from the clipboard */
  async function pasteAt(at: { x: number; y: number }) {
    if (!engine || pasting) return;
    pasting = true;
    try {
      const clip = await readClipboard();
      if (clip.text === CLIP_MARK && engine.canPaste) {
        engine.paste(at);
      } else if (clip.image) {
        const img = await prepareImage(clip.image);
        engine.addAsset({ id: img.id, mime: img.mime, data: img.data });
        const scale = Math.min(1, 520 / img.width);
        engine.insertImage(img.id, img.width, img.height, at.x + (img.width * scale) / 2, at.y + (img.height * scale) / 2);
      } else if (clip.text && clip.text.trim() && clip.text !== CLIP_MARK) {
        engine.insertText(at.x, at.y + 12, textToHtml(clip.text));
      } else if (engine.canPaste) {
        engine.paste(at);
      } else {
        toast('Nothing to paste – copy some text, a picture or ink first.');
      }
    } catch (e) {
      toast(`Could not paste: ${errorText(e)}`, 'error');
    } finally {
      pasting = false;
      ctxMenu = null;
    }
  }

  function onWindowDown(e: PointerEvent) {
    const t = e.target as HTMLElement;
    if (ctxMenu && !t.closest('.ctxmenu')) ctxMenu = null;
    if (verMenu && !t.closest('.vermenu, [data-vermenu]')) verMenu = null;
  }

  function onDragOver(e: DragEvent) {
    const types = e.dataTransfer?.types ?? [];
    if (types.includes('application/x-biblenotes-verse') || types.includes('Files')) {
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
      dropActive = true;
    }
  }

  function onDrop(e: DragEvent) {
    dropActive = false;
    const dt = e.dataTransfer;
    if (!dt || !engine) return;
    const verse = dt.getData('application/x-biblenotes-verse');
    if (verse) {
      e.preventDefault();
      try {
        const { meta, html } = JSON.parse(verse) as { meta: VerseMeta; html: string };
        const p = engine.clientToPage(e.clientX, e.clientY);
        engine.insertText(p.x, p.y, html, meta, undefined, prefs.verseLines);
      } catch {
        /* ignore malformed data */
      }
      return;
    }
    if (dt.files.length) {
      e.preventDefault();
      void addImages(dt.files, { clientX: e.clientX, clientY: e.clientY });
    }
  }

  function onPaste(e: ClipboardEvent) {
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (!engine) return;
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) {
      e.preventDefault();
      void addImages(files);
      return;
    }
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if ((text === '' || text === CLIP_MARK) && engine.canPaste) {
      e.preventDefault();
      engine.paste();
      return;
    }
    if (text.trim()) {
      e.preventDefault();
      engine.insertText(undefined, undefined, textToHtml(text));
    }
  }

  export function copySelection(cut = false) {
    if (engine?.copySelection(cut)) {
      navigator.clipboard?.writeText(CLIP_MARK).catch(() => {});
      return true;
    }
    return false;
  }

  function duplicate() {
    if (engine?.copySelection()) engine.paste();
  }

  function selBarStyle(s: SelectionInfo) {
    const top = s.rect.top - 54;
    return `left:${Math.max(8, s.rect.left)}px; top:${top < 8 ? s.rect.top + s.rect.height + 14 : top}px`;
  }
</script>

<svelte:window onpointerdown={onWindowDown} />

<div
  class="viewport"
  class:drop={dropActive}
  bind:this={viewport}
  ondragover={onDragOver}
  ondragleave={() => (dropActive = false)}
  ondrop={onDrop}
  onpointermove={onViewportMove}
  onpointerleave={() => (ghost = null)}
  role="application"
  aria-label="Note page"
>
  <div class="world" bind:this={world}>
    {#each items as it (it.id)}
      {#if it.type === 'text'}
        <div
          class="item item-text"
          class:verse={!!it.verse}
          class:short={it.fold === 'short'}
          class:closed={it.fold === 'closed'}
          class:lines={!!it.verse && !!it.lines}
          data-item={it.id}
          style="left:{it.x}px; top:{it.y}px; width:{it.w}px"
        >
          {#if it.verse}
            <div class="vhead">
              <!-- only these dots move the block (finger, mouse, or the pen with the lasso) -->
              <button
                class="vgrip"
                type="button"
                title="Drag to move (finger, or the pen with the lasso / side button)"
                aria-label="Move {it.verse.ref}"
                onpointerdown={(e) => engine?.beginItemDrag(e, it.id, 'move')}
              >
                <GripVertical size={16} />
              </button>
              <span class="vref">{it.verse.ref}</span>
              <button
                class="vbtn vver"
                type="button"
                data-vermenu
                title="Change the Bible version"
                aria-label="Bible version {it.verse.version}. Change"
                onclick={(ev) => openVerMenu(it.id, ev.currentTarget)}
              >
                {it.verse.version || '?'}<ChevronDown size={12} />
              </button>
              {#if it.fold !== 'closed'}
                <button
                  class="vbtn vlines"
                  type="button"
                  title={it.lines ? 'Show the verses as a paragraph' : 'One verse per line'}
                  aria-label="One verse per line"
                  aria-pressed={!!it.lines}
                  onclick={() => engine?.setVerseLines(it.id, !it.lines)}
                >
                  <ListOrdered size={16} />
                </button>
                <button
                  class="vbtn"
                  type="button"
                  title={it.fold === 'short' ? 'Show the whole passage' : 'Shrink to a few lines'}
                  aria-label={it.fold === 'short' ? 'Show the whole passage' : 'Shrink to a few lines'}
                  onclick={() => engine?.setFold(it.id, it.fold === 'short' ? undefined : 'short')}
                >
                  {#if it.fold === 'short'}<ChevronsUpDown size={16} />{:else}<ChevronsDownUp size={16} />{/if}
                </button>
              {/if}
              <button
                class="vbtn"
                type="button"
                title={it.fold === 'closed' ? 'Open' : 'Close (show only the reference)'}
                aria-label={it.fold === 'closed' ? 'Open' : 'Close'}
                aria-expanded={it.fold !== 'closed'}
                onclick={() => engine?.setFold(it.id, it.fold === 'closed' ? undefined : 'closed')}
              >
                {#if it.fold === 'closed'}<ChevronRight size={16} />{:else}<ChevronDown size={16} />{/if}
              </button>
            </div>
          {:else}
            <div
              class="grip"
              title="Drag to move"
              role="presentation"
              onpointerdown={(e) => engine?.beginItemDrag(e, it.id, 'move')}
            ></div>
          {/if}
          <div class="body" contenteditable="true" spellcheck="true" use:textBody={it}></div>
          <div class="wgrip" title="Drag to change the width" role="presentation" onpointerdown={(e) => engine?.beginItemDrag(e, it.id, 'width')}></div>
        </div>
      {:else}
        <img
          class="item item-image"
          data-item={it.id}
          src={imageUrl(it.asset)}
          alt=""
          draggable="false"
          style="left:{it.x}px; top:{it.y}px; width:{it.w}px; height:{it.h}px"
        />
      {/if}
    {/each}
  </div>
  <canvas class="ink" bind:this={staticCanvas}></canvas>
  <canvas class="ink" bind:this={liveCanvas}></canvas>

  {#if ctxMenu}
    <div class="ctxmenu no-ink" style="left:{Math.max(8, ctxMenu.left - 20)}px; top:{Math.max(8, ctxMenu.top - 64)}px">
      <button onclick={() => ctxMenu && pasteAt(ctxMenu)} disabled={pasting}><ClipboardPaste size={18} /> Paste</button>
    </div>
  {/if}

  {#if verMenu}
    {@const cur = items.find((i) => i.id === verMenu?.id)}
    <div class="vermenu no-ink" role="menu" style="left:{Math.max(8, verMenu.left)}px; {verMenu.top !== undefined ? `top:${verMenu.top}px` : `bottom:${verMenu.bottom}px`}">
      {#each bibleSources() as src (src.id)}
        {@const on = cur?.type === 'text' && cur.verse?.source === src.id}
        <button role="menuitemradio" aria-checked={on} class:on onclick={() => verMenu && switchVersion(verMenu.id, src.id)}>
          <span class="tick">{#if on}<Check size={15} />{/if}</span>
          <b>{src.abbreviation}</b>
          <span class="t">{src.title}</span>
        </button>
      {/each}
    </div>
  {/if}

  {#if placing}
    <div class="placebar no-ink" role="status">
      <span>Tap where <b>{placing.label}</b> should go</span>
      <button onclick={() => engine?.cancelPlacing()}>Cancel</button>
    </div>
    {#if ghost}
      <div
        class="ghost"
        style="left:{ghost.x}px; top:{ghost.y - 12 * zoom}px; width:{VERSE_W * zoom}px; font-size:{13 * zoom}px"
      >
        {placing.label}
      </div>
    {/if}
  {/if}

  {#if selection}
    <div class="selbar no-ink" style={selBarStyle(selection)}>
      {#if selection.textItem?.verse}
        {@const v = selection.textItem}
        <button title="Open in Bible" onclick={() => engine?.openVerseOfSelection()}><BookOpen size={18} /></button>
        <button class="vertxt" title="Change the Bible version" data-vermenu onclick={(ev) => openVerMenu(v.id, ev.currentTarget)}>
          <Languages size={17} />{v.verse?.version}
        </button>
        <button
          class="vlinestb"
          title={v.lines ? 'Show the verses as a paragraph' : 'One verse per line'}
          aria-pressed={!!v.lines}
          onclick={() => engine?.setVerseLines(v.id, !v.lines)}
        >
          <ListOrdered size={18} />
        </button>
        <button
          title={v.fold === 'short' ? 'Show the whole passage' : 'Shrink to a few lines'}
          onclick={() => engine?.setFold(v.id, v.fold === 'short' ? undefined : 'short')}
        >
          {#if v.fold === 'short'}<ChevronsUpDown size={18} />{:else}<ChevronsDownUp size={18} />{/if}
        </button>
        <button
          title={v.fold === 'closed' ? 'Open the passage' : 'Close (show only the reference)'}
          onclick={() => engine?.setFold(v.id, v.fold === 'closed' ? undefined : 'closed')}
        >
          {#if v.fold === 'closed'}<ChevronRight size={18} />{:else}<ChevronDown size={18} />{/if}
        </button>
      {/if}
      {#if selection.textItem}
        <button title="Edit text" onclick={() => selection?.textItem && focusText(selection.textItem.id)}><Type size={18} /></button>
      {/if}
      {#if selection.strokes > 0}
        {#each RECOLOR as c (c)}
          <button class="swatch" title="Change colour" style="--c:{c}" aria-label="Colour {c}" onclick={() => engine?.recolorSelection(c)}></button>
        {/each}
        <span class="sep"></span>
      {/if}
      <button title="Duplicate" onclick={duplicate}><CopyPlus size={18} /></button>
      <button title="Copy (Ctrl+C)" onclick={() => copySelection()}><Copy size={18} /></button>
      <button title="Cut (Ctrl+X)" onclick={() => copySelection(true)}><Scissors size={18} /></button>
      <button title="Delete (Del)" class="danger" onclick={() => engine?.deleteSelection()}><Trash2 size={18} /></button>
    </div>
  {/if}
</div>

<style>
  .viewport {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background-color: var(--page, #fff);
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    contain: strict;
  }
  .viewport.drop {
    outline: 3px dashed var(--accent);
    outline-offset: -6px;
  }
  .viewport:global([data-tool='text']) {
    cursor: text;
  }
  .viewport:global([data-tool='lasso']) {
    cursor: default;
  }
  .viewport:global([data-tool='pan']) {
    cursor: grab;
  }
  .viewport:global([data-tool='eraser']) {
    cursor: none;
  }
  .world {
    position: absolute;
    left: 0;
    top: 0;
    width: 0;
    height: 0;
    transform-origin: 0 0;
    pointer-events: none;
  }
  canvas.ink {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .item {
    position: absolute;
  }
  .item-image {
    border-radius: 2px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18);
    user-select: none;
  }
  .item-text {
    min-height: 24px;
    color: var(--ink-text, #1d1d1f);
    font-size: 16px;
    line-height: 1.45;
  }
  /* dark / black paper: typed text and verse blocks are shown light, like OneNote
     (invert + hue-rotate keeps colours recognisable) */
  .viewport:global([data-page='dark']) .item-text {
    filter: invert(1) hue-rotate(180deg);
  }
  .item-text .body {
    outline: none;
    padding: 2px 4px;
    border-radius: 3px;
    min-height: 1.45em;
    word-wrap: break-word;
    user-select: text;
    -webkit-user-select: text;
    cursor: text;
  }
  .viewport:global([data-tool='text']) .item-text .body {
    pointer-events: auto;
  }
  /* handles to move / resize / fold boxes work with every tool */
  .vgrip,
  .vbtn,
  .wgrip {
    pointer-events: auto;
  }
  .grip {
    position: absolute;
    left: 0;
    right: 0;
    top: -14px;
    height: 12px;
    border-radius: 4px 4px 0 0;
    background: repeating-linear-gradient(90deg, rgba(120, 130, 150, 0.45) 0 2px, transparent 2px 5px) center / 36px 4px no-repeat,
      rgba(120, 130, 150, 0.14);
    cursor: grab;
    opacity: 0;
    transition: opacity 0.12s;
  }
  /* plain text boxes show their handle while typing or selecting (not while writing, so it never
     gets in the way of the pen) */
  .viewport:global([data-tool='text']) .grip,
  .viewport:global([data-tool='lasso']) .grip {
    pointer-events: auto;
  }
  .viewport:global([data-tool='text']) .item-text:hover .grip,
  .viewport:global([data-tool='lasso']) .item-text:hover .grip,
  .item-text:focus-within .grip {
    opacity: 1;
  }
  .wgrip {
    position: absolute;
    right: -7px;
    bottom: -7px;
    width: 14px;
    height: 14px;
    border-radius: 3px;
    border: 2px solid var(--accent);
    background: var(--page, #fff);
    cursor: ew-resize;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .item-text:hover .wgrip,
  .item-text:focus-within .wgrip {
    opacity: 0.85;
  }
  .item-text:not(.verse) .wgrip {
    pointer-events: none;
  }
  .viewport:global([data-tool='text']) .item-text .wgrip,
  .viewport:global([data-tool='lasso']) .item-text .wgrip {
    pointer-events: auto;
  }
  /* the pen writes over blocks and pictures: while it is in use (and not the lasso), the handles
     show no hover effect and keep the pen's dot cursor */
  .viewport:global([data-input='pen']:not([data-tool='lasso'])) .vgrip,
  .viewport:global([data-input='pen']:not([data-tool='lasso'])) .vbtn,
  .viewport:global([data-input='pen']:not([data-tool='lasso'])) .wgrip,
  .viewport:global([data-input='pen']:not([data-tool='lasso'])) .grip {
    cursor: inherit;
  }
  .viewport:global([data-input='pen']:not([data-tool='lasso'])) .vgrip:hover,
  .viewport:global([data-input='pen']:not([data-tool='lasso'])) .vbtn:hover {
    background: none;
  }
  .viewport:global([data-input='pen']:not([data-tool='lasso'])) .item-text:hover .wgrip,
  .viewport:global([data-input='pen']:not([data-tool='lasso'])) .item-text:hover .grip {
    opacity: 0;
  }
  .viewport:global([data-tool='text']) .item-text .body:hover {
    box-shadow: 0 0 0 1px rgba(59, 91, 219, 0.35);
  }
  .item-text .body:focus {
    box-shadow: 0 0 0 1.5px var(--accent);
    background: rgba(255, 255, 255, 0.35);
  }
  .item-text.verse {
    border-left: 3px solid var(--accent);
    background: rgba(59, 91, 219, 0.06);
    border-radius: 0 6px 6px 0;
    padding: 4px 6px 6px 8px;
    font-family: var(--scripture-font);
  }
  .item-text .body :global(p) {
    margin: 0 0 0.4em;
  }
  .item-text .body :global(p:last-child) {
    margin-bottom: 0;
  }
  .item-text.verse :global(sup) {
    color: var(--accent);
    font-weight: 600;
    font-size: 0.7em;
    margin-right: 2px;
  }
  /* one verse per line: a line break before every verse number but the first of a paragraph */
  .item-text.lines .body :global(sup:not(:first-child))::before {
    content: '\A';
    white-space: pre;
  }
  .vhead {
    display: flex;
    align-items: center;
    gap: 2px;
    margin: -4px -4px 2px -8px;
    min-height: 30px;
  }
  .vgrip,
  .vbtn {
    flex: none;
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--accent);
    touch-action: none;
  }
  .vgrip {
    cursor: grab;
    opacity: 0.75;
  }
  .vbtn {
    opacity: 0.6;
  }
  /* "one verse per line" is on */
  .vbtn[aria-pressed='true'] {
    opacity: 1;
    background: rgba(59, 91, 219, 0.16);
  }
  .selbar button.vlinestb[aria-pressed='true'] {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    color: var(--accent);
  }
  .vgrip:hover,
  .vbtn:hover {
    background: rgba(59, 91, 219, 0.12);
    opacity: 1;
  }
  .vref {
    flex: 1;
    min-width: 0;
    font: 600 13px var(--ui-font);
    color: var(--accent);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* shrunk: the first lines, fading out; closed: only the reference */
  .item-text.short .body {
    max-height: calc(3 * 1.45em + 4px);
    overflow: hidden;
    -webkit-mask-image: linear-gradient(to bottom, #000 50%, transparent);
    mask-image: linear-gradient(to bottom, #000 50%, transparent);
  }
  .item-text.closed {
    padding-bottom: 0;
  }
  .item-text.closed .body {
    display: none;
  }
  .vbtn.vver {
    opacity: 0.85;
    width: auto;
    padding: 0 4px 0 6px;
    gap: 1px;
    display: flex;
    align-items: center;
    font: 500 11px var(--ui-font);
    letter-spacing: 0.04em;
  }
  .vermenu {
    position: absolute;
    z-index: 7;
    width: 290px;
    max-height: min(420px, 70%);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    padding: 4px;
    background: var(--panel);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: var(--shadow);
  }
  .vermenu button {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
    padding: 0 10px 0 6px;
    border: 0;
    border-radius: 7px;
    background: none;
    color: inherit;
    text-align: left;
    font: 14px var(--ui-font);
  }
  .vermenu button:hover {
    background: var(--hover);
  }
  .vermenu button.on {
    background: var(--active);
  }
  .vermenu .tick {
    width: 16px;
    flex: none;
    color: var(--accent);
  }
  .vermenu b {
    flex: none;
    min-width: 44px;
  }
  .vermenu .t {
    color: var(--muted);
    font-size: 12.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .viewport:global([data-placing]) {
    cursor: crosshair !important;
  }
  .placebar {
    position: absolute;
    z-index: 6;
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
    max-width: calc(100% - 24px);
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 4px 4px 14px;
    background: var(--accent);
    color: #fff;
    border-radius: 12px;
    box-shadow: var(--shadow);
    font: 14px var(--ui-font);
  }
  .placebar button {
    height: 34px;
    padding: 0 14px;
    border: 0;
    border-radius: 9px;
    background: rgba(255, 255, 255, 0.2);
    color: #fff;
    font: 600 14px var(--ui-font);
  }
  .ghost {
    position: absolute;
    z-index: 4;
    pointer-events: none;
    padding: 0.5em 0.7em;
    border: 2px dashed var(--accent);
    border-left-width: 3px;
    border-radius: 0 6px 6px 0;
    background: rgba(59, 91, 219, 0.08);
    color: var(--accent);
    font-family: var(--ui-font);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .item-text.verse .body :global(p.gap) {
    opacity: 0.7;
    font-weight: 700;
    letter-spacing: 0.3em;
    line-height: 1.1;
    margin: 0 0 0.4em;
  }
  .ctxmenu {
    position: absolute;
    z-index: 6;
    display: flex;
    padding: 4px;
    background: var(--panel);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: var(--shadow);
  }
  .ctxmenu button {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 16px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: inherit;
    font: 600 15px var(--ui-font);
  }
  .ctxmenu button:hover {
    background: var(--hover);
  }
  .selbar {
    position: absolute;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
    background: var(--panel);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: var(--shadow);
    z-index: 5;
    cursor: default;
  }
  .selbar button {
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    border: 0;
    background: none;
    color: inherit;
    border-radius: 8px;
  }
  .selbar button:hover {
    background: var(--hover);
  }
  .selbar button.vertxt {
    width: auto;
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 0 9px 0 7px;
    font: 600 12.5px var(--ui-font);
  }
  .selbar .danger {
    color: var(--danger);
  }
  .selbar .swatch::after {
    content: '';
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--c);
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.15);
  }
  .sep {
    width: 1px;
    height: 24px;
    background: var(--border);
    margin: 0 4px;
  }
</style>
