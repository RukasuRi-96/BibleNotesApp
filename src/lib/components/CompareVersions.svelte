<script lang="ts" module>
  import { prefs } from '../state.svelte';
  import { bibleSources } from '../bible/source';

  /** the versions the compare pop-out shows: the user's choice, or every installed Bible */
  export function compareList(): string[] {
    const all = bibleSources();
    if (prefs.compareVersions) return all.filter((s) => prefs.compareVersions!.includes(s.id)).map((s) => s.id);
    return all.filter((s) => !s.online).map((s) => s.id);
  }

  /** show or hide a version in the compare pop-out (kept in the order of the version list) */
  export function toggleCompare(id: string) {
    const on = new Set(compareList());
    if (on.has(id)) on.delete(id);
    else on.add(id);
    prefs.compareVersions = bibleSources()
      .map((s) => s.id)
      .filter((s) => on.has(s));
  }
</script>

<script lang="ts">
  // The same verses in other Bible versions, one below the other.
  import { X, NotebookPen, Copy, Layers } from '@lucide/svelte';
  import { getChapter, sourceInfo } from '../bible/source';
  import { formatVerseList, type BookLang } from '../bible/books';
  import { plainVerse } from '../bible/markup';
  import { verseGroups, VERSE_GAP } from '../bible/verseblock';
  import { errorText } from '../backend';
  import type { Verse } from '../types';

  interface Props {
    book: number;
    chapter: number;
    verses: number[];
    lang: BookLang;
    onClose: () => void;
    onInsert: (sources: string[]) => void;
    onCopy: (sources: string[]) => void;
  }
  let { book, chapter, verses, lang, onClose, onInsert, onCopy }: Props = $props();

  type Row = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; groups: Verse[][] };
  let rows = $state<Record<string, Row>>({});

  const all = $derived(bibleSources());
  const shown = $derived.by(() => {
    void prefs.compareVersions;
    return compareList();
  });
  const ref = $derived(formatVerseList(book, chapter, verses, lang));
  const single = $derived(verses.length === 1);
  let request = 0;

  $effect(() => {
    const key = { book, chapter, verses: [...verses], list: [...shown] };
    const n = ++request;
    const next: Record<string, Row> = {};
    for (const id of key.list) next[id] = { state: 'loading' };
    rows = next;
    for (const id of key.list) {
      getChapter(id, key.book, key.chapter).then(
        (data) => {
          if (n === request) rows[id] = { state: 'ok', groups: verseGroups(key.verses, data) };
        },
        (e) => {
          if (n === request) rows[id] = { state: 'error', message: errorText(e) };
        },
      );
    }
  });

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="compare" role="dialog" aria-label="Compare {ref} in other versions">
  <header>
    <b>Compare</b>
    <span class="ref">{ref}</span>
    {#if shown.length > 1}
      <button title="Insert every version shown into the note" onclick={() => onInsert(shown)}><Layers size={16} /> Insert all</button>
      <button class="icon" title="Copy every version shown" onclick={() => onCopy(shown)}><Copy size={16} /></button>
    {/if}
    <button class="icon" title="Close" onclick={onClose}><X size={18} /></button>
  </header>

  <div class="choose" role="group" aria-label="Versions to show">
    {#each all as s (s.id)}
      <button
        class="chip"
        class:on={shown.includes(s.id)}
        aria-pressed={shown.includes(s.id)}
        title={`${s.title}${s.online ? ' (online)' : ''}`}
        onclick={() => toggleCompare(s.id)}>{s.abbreviation}</button
      >
    {/each}
  </div>

  <div class="list" style="font-size:{Math.max(13, prefs.bible.fontSize - 1)}px">
    {#each shown as id (id)}
      {@const info = sourceInfo(id)}
      {@const row = rows[id]}
      <section class="ver" data-source={id}>
        <div class="vhead">
          <b>{info?.abbreviation}</b>
          <span class="title">{info?.title}</span>
          <button class="icon" title="Insert {info?.abbreviation} into the note" aria-label="Insert {info?.abbreviation}" onclick={() => onInsert([id])}
            ><NotebookPen size={15} /></button
          >
          <button class="icon" title="Copy {info?.abbreviation}" aria-label="Copy {info?.abbreviation}" onclick={() => onCopy([id])}><Copy size={15} /></button>
        </div>
        <div class="text" dir={info?.rtl ? 'rtl' : undefined}>
          {#if !row || row.state === 'loading'}
            <span class="muted">Loading…</span>
          {:else if row.state === 'error'}
            <span class="muted">Could not load this version{info?.online ? ' (no internet?)' : ''}: {row.message}</span>
          {:else if !row.groups.length}
            <span class="muted">Not in this version.</span>
          {:else}
            {#each row.groups as g, gi (gi)}
              {#if gi > 0}<p class="gap">{VERSE_GAP}</p>{/if}
              <p>
                {#each g as d (d.v)}{#if !single}<sup>{d.v}</sup>{/if}{plainVerse(d.t, info?.rules ?? [])}{' '}{/each}
              </p>
            {/each}
          {/if}
        </div>
      </section>
    {:else}
      <p class="muted empty">Choose the versions to compare above.</p>
    {/each}
  </div>
</div>

<style>
  .compare {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: calc(100% + 6px);
    /* about half the screen, so verses above it can still be tapped */
    max-height: min(52vh, 560px);
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18);
    z-index: 30;
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 6px 6px 12px;
    border-bottom: 1px solid var(--border);
  }
  header b {
    font-size: 14px;
  }
  .ref {
    flex: 1;
    min-width: 0;
    font-size: 13px;
    color: var(--accent);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  button {
    height: 34px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 10px;
    border: 0;
    border-radius: 8px;
    background: var(--hover);
    color: var(--text);
    font-size: 13px;
  }
  button.icon {
    width: 34px;
    padding: 0;
    justify-content: center;
    background: none;
  }
  button.icon:hover {
    background: var(--hover);
  }
  .choose {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
  }
  .chip {
    height: 32px;
    padding: 0 11px;
    border-radius: 16px;
    background: none;
    border: 1px solid var(--border);
    font-weight: 600;
    font-size: 12px;
    letter-spacing: 0.02em;
    color: var(--muted, var(--text));
  }
  .chip.on {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .list {
    overflow-y: auto;
    padding: 4px 0 8px;
    font-family: var(--scripture-font);
    line-height: 1.5;
    overscroll-behavior: contain;
  }
  .ver {
    padding: 6px 12px 8px;
  }
  .ver + .ver {
    border-top: 1px solid var(--border);
  }
  .vhead {
    display: flex;
    align-items: center;
    gap: 6px;
    font: 13px var(--ui-font);
  }
  .vhead b {
    color: var(--accent);
  }
  .vhead .title {
    flex: 1;
    min-width: 0;
    opacity: 0.65;
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .vhead button.icon {
    width: 32px;
    height: 30px;
    color: var(--accent);
  }
  .text p {
    margin: 0;
  }
  .text p.gap {
    opacity: 0.7;
    font-weight: 700;
    letter-spacing: 0.3em;
  }
  .text sup {
    color: var(--accent);
    font-weight: 600;
    font-size: 0.7em;
    margin-right: 2px;
  }
  .muted {
    opacity: 0.6;
    font: 13px var(--ui-font);
  }
  .empty {
    padding: 12px;
    margin: 0;
  }
</style>
