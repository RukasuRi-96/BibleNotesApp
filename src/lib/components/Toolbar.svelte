<script lang="ts">
  import {
    LassoSelect, Type, Eraser, Shapes, ImagePlus, Hand, Plus, Slash, MoveUpRight, Square, Circle, Triangle, Bold, Italic,
    Underline, Strikethrough, List, ListOrdered, Highlighter, Trash2, AArrowUp, AArrowDown, Baseline,
  } from '@lucide/svelte';
  import { prefs } from '../state.svelte';
  import type { PenPreset } from '../state.svelte';
  import type { ShapeKind, ToolKind } from '../ink/engine';
  import type { PageColor, PenStyle } from '../ink/model';
  import { displayColor } from '../ink/render';

  interface Props {
    textFocused: boolean;
    pageColor: PageColor;
    onInsertImage: () => void;
  }
  let { textFocused, pageColor, onInsertImage }: Props = $props();
  /** pen colours as they appear on the current paper (bright on black paper) */
  const shown = (c: string) => displayColor(c, pageColor);

  let menu = $state<string | null>(null);
  let pos = $state({ left: 0, top: 0 });

  const COLORS = [
    '#1b1b1b', '#5d5d5d', '#ffffff', '#1f4fd1', '#0b8bd9', '#00897b', '#2e7d32', '#7cb342',
    '#c62828', '#e91e63', '#ef6c00', '#f9a825', '#6a1b9a', '#795548',
  ];
  const HL_COLORS = ['#ffe11a', '#ffb31a', '#7cf26a', '#62d5ff', '#ff8ad8', '#c49bff', '#ff6b6b', '#b0b0b0'];
  const STYLES: { id: PenStyle; label: string }[] = [
    { id: 'ballpoint', label: 'Ballpoint' },
    { id: 'fountain', label: 'Fountain' },
    { id: 'pencil', label: 'Pencil' },
  ];
  const SHAPES: { id: ShapeKind; label: string; icon: typeof Slash }[] = [
    { id: 'line', label: 'Line', icon: Slash },
    { id: 'arrow', label: 'Arrow', icon: MoveUpRight },
    { id: 'rect', label: 'Rectangle', icon: Square },
    { id: 'ellipse', label: 'Ellipse', icon: Circle },
    { id: 'triangle', label: 'Triangle', icon: Triangle },
  ];
  const TEXT_COLORS = ['#1b1b1b', '#1f4fd1', '#c62828', '#2e7d32', '#ef6c00', '#6a1b9a'];
  const TEXT_MARKS = ['#fff59d', '#c8f7c5', '#ffd6f0', '#c9ecff', 'transparent'];

  function setTool(t: ToolKind) {
    prefs.tool = t;
  }

  function open(id: string, e: Event) {
    if (menu === id) {
      menu = null;
      return;
    }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    pos = { left: Math.max(8, Math.min(r.left, window.innerWidth - 300)), top: r.bottom + 6 };
    menu = id;
  }

  function pickPen(i: number, e: Event) {
    if (prefs.tool === 'pen' && prefs.activePen === i) return open(`pen${i}`, e);
    prefs.activePen = i;
    setTool('pen');
    menu = null;
  }

  function pickHighlighter(i: number, e: Event) {
    if (prefs.tool === 'highlighter' && prefs.activeHighlighter === i) return open(`hl${i}`, e);
    prefs.activeHighlighter = i;
    setTool('highlighter');
    menu = null;
  }

  function addPen(e: Event) {
    const last = prefs.pens[prefs.pens.length - 1];
    prefs.pens.push({ ...(last ?? { style: 'ballpoint', color: '#1b1b1b', width: 2.2 }) });
    prefs.activePen = prefs.pens.length - 1;
    setTool('pen');
    open(`pen${prefs.activePen}`, e);
  }

  function removePen(i: number) {
    if (prefs.pens.length <= 1) return;
    prefs.pens.splice(i, 1);
    prefs.activePen = Math.min(prefs.activePen, prefs.pens.length - 1);
    menu = null;
  }

  function dotSize(p: PenPreset) {
    return Math.max(6, Math.min(20, 4 + p.width * 2));
  }

  function onWindowDown(e: PointerEvent) {
    if (!menu) return;
    const t = e.target as HTMLElement;
    if (t.closest('.popover') || t.closest('[data-menu]')) return;
    menu = null;
  }

  // text formatting (keeps the focus in the text box)
  function fmt(e: Event, cmd: string, value?: string) {
    e.preventDefault();
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand(cmd, false, value);
  }

  function fontStep(e: Event, dir: 1 | -1) {
    e.preventDefault();
    const cur = parseInt(String(document.queryCommandValue('fontSize') || '3'), 10) || 3;
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand('fontSize', false, String(Math.min(7, Math.max(1, cur + dir))));
  }

  const pen = $derived(menu?.startsWith('pen') ? prefs.pens[+menu.slice(3)] : null);
  const hl = $derived(menu?.startsWith('hl') ? prefs.highlighters[+menu.slice(2)] : null);
</script>

<svelte:window onpointerdown={onWindowDown} onresize={() => (menu = null)} />

<div class="ribbon no-ink" role="toolbar" aria-label="Note tools">
    <button class:on={prefs.tool === 'lasso'} title="Select / lasso" onclick={() => setTool('lasso')}><LassoSelect size={20} /></button>
    <button class:on={prefs.tool === 'text'} title="Type text – or just start typing" onclick={() => setTool('text')}><Type size={20} /></button>
    <span class="sep"></span>
    {#each prefs.pens as p, i (i)}
      <button
        class="narrow"
        class:on={prefs.tool === 'pen' && prefs.activePen === i}
        title="Pen – tap again to change colour and size"
        data-menu
        onclick={(e) => pickPen(i, e)}
      >
        <span class="dot" style="background:{shown(p.color)}; width:{dotSize(p)}px; height:{dotSize(p)}px"></span>
      </button>
    {/each}
    <button class="add" title="Add a pen" data-menu onclick={addPen}><Plus size={16} /></button>
    <span class="sep"></span>
    {#each prefs.highlighters as h, i (i)}
      <button
        class="narrow"
        class:on={prefs.tool === 'highlighter' && prefs.activeHighlighter === i}
        title="Highlighter – tap again to change"
        data-menu
        onclick={(e) => pickHighlighter(i, e)}
      >
        <Highlighter size={18} color={shown(h.color)} strokeWidth={2.4} />
      </button>
    {/each}
    <span class="sep"></span>
    <button
      class:on={prefs.tool === 'eraser'}
      title="Eraser – tap again for options. The eraser end of your pen also works."
      data-menu
      onclick={(e) => (prefs.tool === 'eraser' ? open('eraser', e) : setTool('eraser'))}
    >
      <Eraser size={20} />
    </button>
    <button
      class:on={prefs.tool === 'shape'}
      title="Lines & shapes – tap again to choose. Hold Shift for straight angles."
      data-menu
      onclick={(e) => (prefs.tool === 'shape' ? open('shape', e) : setTool('shape'))}
    >
      {#each SHAPES.filter((s) => s.id === prefs.shape) as s (s.id)}
        <s.icon size={20} />
      {:else}
        <Shapes size={20} />
      {/each}
    </button>
    <button title="Insert picture" onclick={onInsertImage}><ImagePlus size={20} /></button>
    <button class:on={prefs.tool === 'pan'} title="Move the page (or two fingers, or hold Space)" onclick={() => setTool('pan')}><Hand size={20} /></button>
</div>
{#if textFocused}
  <div class="ribbon format no-ink" role="toolbar" aria-label="Text formatting">
    <button title="Bold (Ctrl+B)" onpointerdown={(e) => fmt(e, 'bold')}><Bold size={18} /></button>
    <button title="Italic (Ctrl+I)" onpointerdown={(e) => fmt(e, 'italic')}><Italic size={18} /></button>
    <button title="Underline (Ctrl+U)" onpointerdown={(e) => fmt(e, 'underline')}><Underline size={18} /></button>
    <button title="Strikethrough" onpointerdown={(e) => fmt(e, 'strikeThrough')}><Strikethrough size={18} /></button>
    <button title="Smaller text" onpointerdown={(e) => fontStep(e, -1)}><AArrowDown size={18} /></button>
    <button title="Larger text" onpointerdown={(e) => fontStep(e, 1)}><AArrowUp size={18} /></button>
    <button title="Bulleted list" onpointerdown={(e) => fmt(e, 'insertUnorderedList')}><List size={18} /></button>
    <button title="Numbered list" onpointerdown={(e) => fmt(e, 'insertOrderedList')}><ListOrdered size={18} /></button>
    <span class="sep"></span>
    {#each TEXT_COLORS as c (c)}
      <button class="narrow" title="Text colour" onpointerdown={(e) => fmt(e, 'foreColor', c)}><Baseline size={18} color={c} /></button>
    {/each}
    <span class="sep"></span>
    {#each TEXT_MARKS as c (c)}
      <button class="narrow mark" title="Highlight text" style="--c:{c}" aria-label="Highlight {c}" onpointerdown={(e) => fmt(e, 'hiliteColor', c)}></button>
    {/each}
  </div>
{/if}

{#if menu}
  <div class="popover no-ink" style="left:{pos.left}px; top:{pos.top}px">
    {#if pen}
      {@const i = +menu.slice(3)}
      <div class="row">
        {#each STYLES as s (s.id)}
          <button class="chip" class:on={pen.style === s.id} onclick={() => (pen.style = s.id)}>{s.label}</button>
        {/each}
      </div>
      <div class="colors">
        {#each COLORS as c (c)}
          <button class="color" class:on={pen.color === c} style="--c:{shown(c)}" aria-label={c} onclick={() => (pen.color = c)}></button>
        {/each}
        <label class="color custom" title="Custom colour"><input type="color" bind:value={pen.color} /></label>
      </div>
      <label class="row slider">
        <span>Size</span>
        <input type="range" min="0.6" max="14" step="0.2" bind:value={pen.width} />
        <span class="val">{pen.width.toFixed(1)}</span>
      </label>
      <div class="row end">
        <button class="chip danger" disabled={prefs.pens.length <= 1} onclick={() => removePen(i)}><Trash2 size={14} /> Remove pen</button>
      </div>
    {:else if hl}
      <div class="colors">
        {#each HL_COLORS as c (c)}
          <button class="color" class:on={hl.color === c} style="--c:{c}" aria-label={c} onclick={() => (hl.color = c)}></button>
        {/each}
        <label class="color custom" title="Custom colour"><input type="color" bind:value={hl.color} /></label>
      </div>
      <label class="row slider">
        <span>Size</span>
        <input type="range" min="6" max="44" step="1" bind:value={hl.width} />
        <span class="val">{hl.width}</span>
      </label>
      <label class="row slider" title="How strong the colour is. Words under the highlight always stay readable.">
        <span>Strength</span>
        <input type="range" min="0.15" max="0.8" step="0.05" bind:value={hl.opacity} />
        <span class="val">{Math.round((hl.opacity ?? 0.4) * 100)}%</span>
      </label>
    {:else if menu === 'eraser'}
      <div class="row">
        <button class="chip" class:on={prefs.eraserMode === 'stroke'} onclick={() => (prefs.eraserMode = 'stroke')}>Whole strokes</button>
        <button class="chip" class:on={prefs.eraserMode === 'point'} onclick={() => (prefs.eraserMode = 'point')}>Precise</button>
      </div>
      <div class="row">
        {#each [12, 24, 48] as s (s)}
          <button class="chip" class:on={prefs.eraserSize === s} onclick={() => (prefs.eraserSize = s)}>
            {s === 12 ? 'Small' : s === 24 ? 'Medium' : 'Large'}
          </button>
        {/each}
      </div>
    {:else if menu === 'shape'}
      <div class="row">
        {#each SHAPES as s (s.id)}
          <button
            class="chip"
            class:on={prefs.shape === s.id}
            onclick={() => {
              prefs.shape = s.id;
              menu = null;
            }}><s.icon size={16} /> {s.label}</button
          >
        {/each}
      </div>
      <p class="hint">Shapes use the colour and size of the selected pen.</p>
    {/if}
  </div>
{/if}

<style>
  .ribbon {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px 8px;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    min-height: 50px;
    overflow-x: auto;
    overflow-y: hidden;
    flex-wrap: nowrap;
    scrollbar-width: none;
  }
  .ribbon.format {
    min-height: 44px;
    background: var(--panel-2);
  }
  .format button {
    height: 36px;
  }
  button {
    flex: none;
    min-width: 40px;
    height: 40px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border: 0;
    border-radius: 9px;
    background: none;
    color: var(--text);
    padding: 0 6px;
  }
  button.narrow {
    min-width: 34px;
    padding: 0 4px;
  }
  button:hover:not(:disabled) {
    background: var(--hover);
  }
  button.on {
    background: var(--active);
    color: var(--accent-strong);
    box-shadow: inset 0 0 0 1.5px var(--accent);
  }
  button.mark::after {
    content: '';
    width: 18px;
    height: 18px;
    border-radius: 4px;
    background: var(--c);
    box-shadow: inset 0 0 0 1px var(--border);
  }
  .dot {
    border-radius: 50%;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.18);
  }
  .add {
    min-width: 26px;
    color: var(--muted);
  }
  .sep {
    flex: none;
    width: 1px;
    height: 26px;
    background: var(--border);
    margin: 0 4px;
  }
  .popover {
    position: fixed;
    width: 290px;
    background: var(--panel);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
    padding: 10px;
    z-index: 60;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    margin: 4px 0 8px;
  }
  .row.end {
    justify-content: flex-end;
    margin-bottom: 0;
  }
  .chip {
    height: 34px;
    min-width: 0;
    padding: 0 10px;
    border-radius: 8px;
    background: var(--hover);
    font-size: 13px;
  }
  .chip.danger {
    color: var(--danger);
  }
  .colors {
    display: grid;
    grid-template-columns: repeat(8, 28px);
    gap: 6px;
    margin: 4px 0 8px;
  }
  .color {
    min-width: 28px;
    width: 28px;
    height: 28px;
    padding: 0;
    border-radius: 50%;
    background: var(--c);
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.2);
  }
  .color.on {
    box-shadow: 0 0 0 2px var(--panel), 0 0 0 4px var(--accent);
  }
  .color.custom {
    background: conic-gradient(red, yellow, lime, cyan, blue, magenta, red);
    position: relative;
    overflow: hidden;
    display: block;
  }
  .color.custom input {
    opacity: 0;
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    cursor: pointer;
  }
  .slider span {
    font-size: 13px;
    color: var(--muted);
  }
  .slider input {
    flex: 1;
  }
  .slider .val {
    width: 32px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .hint {
    font-size: 12px;
    color: var(--muted);
    margin: 0;
  }
</style>
