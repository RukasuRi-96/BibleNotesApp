<script lang="ts">
  import { getChapter, sourceInfo } from '../bible/source';
  import { renderVerse } from '../bible/markup';
  import { bookName } from '../bible/books';
  import { errorText } from '../backend';
  import { prefs } from '../state.svelte';
  import type { Verse } from '../types';

  export interface WordMenu {
    x: number;
    y: number;
    word: string;
    strongs: string[];
    verse: number;
  }

  interface Props {
    source: string;
    book: number;
    chapter: number;
    selected: number[];
    flash: number | null;
    onToggle: (v: number, source: string, shift: boolean) => void;
    onStrong: (id: string) => void;
    onWordMenu: (m: WordMenu) => void;
    onScrollVerse: (v: number, frac: number) => void;
    onDragVerses: (e: DragEvent, v: number, source: string) => void;
  }
  let { source, book, chapter, selected, flash, onToggle, onStrong, onWordMenu, onScrollVerse, onDragVerses }: Props = $props();

  let verses: Verse[] = $state.raw([]);
  let error = $state('');
  let loading = $state(false);
  let scroller: HTMLDivElement;
  let note: { x: number; y: number; html: string } | null = $state(null);
  let programmatic = 0;
  let pendingScroll: { v: number; frac: number } | null = null;

  const info = $derived(sourceInfo(source));
  const opts = $derived({ strongs: prefs.bible.strongs, redLetter: prefs.bible.redLetter, notes: prefs.bible.notes });
  const rendered = $derived(
    verses.map((v) => ({ v: v.v, ...renderVerse(v.t, { ...opts, strongs: !!info?.strong }, info?.rules ?? []) })),
  );

  let loadSeq = 0;
  $effect(() => {
    const seq = ++loadSeq;
    const [s, b, c] = [source, book, chapter];
    loading = true;
    error = '';
    getChapter(s, b, c)
      .then((v) => {
        if (seq !== loadSeq) return;
        verses = v;
        loading = false;
        requestAnimationFrame(() => {
          if (pendingScroll) {
            scrollToVerse(pendingScroll.v, pendingScroll.frac);
            pendingScroll = null;
          } else if (flash) scrollToVerse(flash, 0.15);
          else {
            programmatic = performance.now();
            scroller.scrollTop = 0;
          }
        });
      })
      .catch((e) => {
        if (seq !== loadSeq) return;
        verses = [];
        loading = false;
        error = errorText(e);
      });
  });

  $effect(() => {
    if (flash && verses.length) requestAnimationFrame(() => scrollToVerse(flash!, 0.15));
  });

  /** scroll so that verse v sits at `frac` of the pane height */
  export function scrollToVerse(v: number, frac = 0) {
    if (!scroller) return;
    if (loading) {
      pendingScroll = { v, frac };
      return;
    }
    const el = scroller.querySelector<HTMLElement>(`[data-v="${v}"]`) ?? nearest(v);
    if (!el) return;
    programmatic = performance.now();
    scroller.scrollTop = el.offsetTop - scroller.clientHeight * frac - 4;
  }

  function nearest(v: number) {
    const all = [...scroller.querySelectorAll<HTMLElement>('[data-v]')];
    return all.find((e) => +e.dataset.v! >= v) ?? all[all.length - 1] ?? null;
  }

  let scrollRaf = 0;
  function onScroll() {
    if (performance.now() - programmatic < 120) return;
    cancelAnimationFrame(scrollRaf);
    scrollRaf = requestAnimationFrame(() => {
      const top = scroller.scrollTop + 4;
      const all = scroller.querySelectorAll<HTMLElement>('[data-v]');
      for (const el of all) {
        if (el.offsetTop + el.offsetHeight > top) {
          const frac = (el.offsetTop - scroller.scrollTop) / Math.max(1, scroller.clientHeight);
          onScrollVerse(+el.dataset.v!, frac);
          break;
        }
      }
    });
  }

  function onClick(e: MouseEvent) {
    const t = e.target as HTMLElement;
    const sn = t.closest<HTMLElement>('.sn');
    if (sn) {
      onStrong(sn.dataset.s!);
      return;
    }
    const n = t.closest<HTMLElement>('.note');
    if (n) {
      const r = n.getBoundingClientRect();
      const host = scroller.getBoundingClientRect();
      note = { x: r.left - host.left, y: r.bottom - host.top + scroller.scrollTop, html: n.dataset.note ?? '' };
      return;
    }
    note = null;
    const v = t.closest<HTMLElement>('[data-v]');
    if (v && !getSelection()?.toString()) onToggle(+v.dataset.v!, source, e.shiftKey);
  }

  function onContext(e: MouseEvent) {
    const v = (e.target as HTMLElement).closest<HTMLElement>('[data-v]');
    if (!v) return;
    e.preventDefault();
    const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    let word = '';
    const strongs: string[] = [];
    if (range && range.startContainer.nodeType === Node.TEXT_NODE) {
      const text = range.startContainer.textContent ?? '';
      let a = range.startOffset,
        b = range.startOffset;
      while (a > 0 && /[\p{L}\p{M}'’-]/u.test(text[a - 1])) a--;
      while (b < text.length && /[\p{L}\p{M}'’-]/u.test(text[b])) b++;
      word = text.slice(a, b).replace(/^['’-]+|['’-]+$/g, '');
      // Strong's tags follow the word they belong to
      if (text.slice(b).trim() === '') {
        let sib = range.startContainer.nextSibling as HTMLElement | null;
        while (sib && sib.nodeType === Node.ELEMENT_NODE && sib.classList.contains('sn')) {
          strongs.push(sib.dataset.s!);
          sib = sib.nextSibling as HTMLElement | null;
        }
      }
    }
    const host = scroller.getBoundingClientRect();
    onWordMenu({ x: e.clientX - host.left, y: e.clientY - host.top, word, strongs, verse: +v.dataset.v! });
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ' ') {
      const v = (e.target as HTMLElement).closest<HTMLElement>('[data-v]');
      if (v) {
        e.preventDefault();
        onToggle(+v.dataset.v!, source, e.shiftKey);
      }
    }
  }
</script>

<div
  class="text"
  class:paragraphs={prefs.bible.paragraphs}
  class:show-strongs={prefs.bible.strongs}
  class:rtl={info?.rtl}
  style="font-size:{prefs.bible.fontSize}px"
  bind:this={scroller}
  onscroll={onScroll}
  onclick={onClick}
  oncontextmenu={onContext}
  onkeydown={onKey}
  role="presentation"
>
  {#if !info}
    <p class="msg">This Bible is not installed. Choose another one above, or install it under Modules.</p>
  {:else if error}
    <p class="msg err">{error}</p>
  {:else if !loading && !verses.length}
    <p class="msg">{bookName(book, prefs.bible.bookLang)} {chapter} is not in {info.abbreviation}.</p>
  {:else}
    <h3 class="chap">{bookName(book, prefs.bible.bookLang)} {chapter}</h3>
    {#each rendered as r (r.v)}
      {#each r.headings as h, i (i)}
        <h4>{@html h}</h4>
      {/each}
      <div
        class="v"
        class:sel={selected.includes(r.v)}
        class:flash={flash === r.v}
        class:pend={r.paragraphEnd}
        data-v={r.v}
        draggable="true"
        ondragstart={(e) => onDragVerses(e, r.v, source)}
        tabindex="0"
        role="button"
        aria-pressed={selected.includes(r.v)}
      >
        <span class="vn">{r.v}</span>{@html r.html}
      </div>
    {/each}
  {/if}
  {#if note}
    <div class="notepop" style="left:{Math.max(4, note.x - 120)}px; top:{note.y + 4}px">
      {@html note.html}
    </div>
  {/if}
</div>

<style>
  .text {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 6px 14px 40vh;
    font-family: var(--scripture-font);
    line-height: 1.6;
    color: var(--text);
    overscroll-behavior: contain;
  }
  .rtl {
    direction: rtl;
  }
  .chap {
    font: 650 0.95em var(--ui-font);
    color: var(--muted);
    margin: 6px 0 8px;
  }
  h4 {
    font: 650 0.86em var(--ui-font);
    margin: 14px 0 4px;
    color: var(--text);
  }
  .v {
    padding: 3px 6px;
    margin: 0 -6px;
    border-radius: 6px;
    cursor: pointer;
    outline: none;
  }
  .paragraphs .v {
    display: inline;
    padding: 2px 3px;
    margin: 0;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }
  .paragraphs .v.pend::after {
    content: '';
    display: block;
    height: 0.6em;
  }
  .v:hover {
    background: var(--hover);
  }
  .v:focus-visible {
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .v.sel {
    background: var(--verse-sel);
  }
  .v.flash {
    animation: flash 1.6s ease-out 1;
  }
  @keyframes flash {
    0% {
      background: var(--verse-flash);
    }
    100% {
      background: transparent;
    }
  }
  .vn {
    font: 700 0.68em var(--ui-font);
    color: var(--accent);
    vertical-align: super;
    margin-right: 4px;
    user-select: none;
  }
  .text :global(.wj) {
    color: var(--red-letter);
  }
  .text :global(i.add) {
    font-style: italic;
    opacity: 0.85;
  }
  .text :global(.sn) {
    display: none;
    font: 600 0.62em var(--ui-font);
    color: var(--strong);
    margin: 0 1px;
    cursor: pointer;
    padding: 0 2px;
    border-radius: 3px;
  }
  .show-strongs :global(.sn) {
    display: inline;
  }
  .text :global(.sn:hover) {
    background: var(--hover);
  }
  .text :global(.note) {
    color: var(--accent);
    font-size: 0.7em;
    cursor: pointer;
    padding: 0 3px;
  }
  .msg {
    color: var(--muted);
    font: 14px var(--ui-font);
    padding: 12px 4px;
  }
  .msg.err {
    color: var(--danger);
  }
  .notepop {
    position: absolute;
    z-index: 5;
    width: 260px;
    max-height: 240px;
    overflow: auto;
    padding: 10px 12px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: var(--shadow);
    font: 13px/1.45 var(--ui-font);
  }
</style>
