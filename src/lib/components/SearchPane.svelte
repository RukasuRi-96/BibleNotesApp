<script lang="ts">
  import { api, errorText } from '../backend';
  import { renderVerse } from '../bible/markup';
  import { bookName, bookShort } from '../bible/books';
  import { sourceInfo } from '../bible/source';
  import { prefs } from '../state.svelte';
  import type { SearchResult } from '../types';

  interface Props {
    source: string;
    query: string;
    book: number;
    onQuery: (q: string) => void;
    onGoto: (book: number, chapter: number, verse: number) => void;
  }
  let { source, query, book, onQuery, onGoto }: Props = $props();

  let input = $state('');
  let scope: 'all' | 'ot' | 'nt' | 'book' = $state('all');
  let mode: 'all' | 'any' | 'phrase' = $state('all');
  let result = $state<SearchResult | null>(null);
  let error = $state('');
  let busy = $state(false);
  let onlyBook = $state<number | null>(null);
  let limit = $state(400);

  const info = $derived(sourceInfo(source));

  let seq = 0;
  $effect(() => {
    const q = query;
    const s = source;
    void [scope, mode, limit];
    if (!q) return;
    input = q;
    void run(q, s);
  });

  async function run(q: string, s: string) {
    const my = ++seq;
    error = '';
    if (!info || info.online) {
      error = 'Search works with installed Bibles (not with online versions). Choose an installed Bible above.';
      result = null;
      return;
    }
    busy = true;
    const [from, to] = scope === 'ot' ? [1, 39] : scope === 'nt' ? [40, 66] : scope === 'book' ? [book, book] : [1, 66];
    try {
      const r = await api.search(s, { text: q, mode, bookFrom: from, bookTo: to, limit });
      if (my !== seq) return;
      result = r;
      onlyBook = null;
    } catch (e) {
      error = errorText(e);
    } finally {
      if (my === seq) busy = false;
    }
  }

  function submit(e: Event) {
    e.preventDefault();
    limit = 400;
    if (input.trim()) onQuery(input.trim());
  }

  function highlight(html: string, words: string[]): string {
    if (!words.length) return html;
    const parts = words
      .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, (m) => (m === '*' ? '\\p{L}*' : '\\' + m)))
      .filter(Boolean);
    if (!parts.length) return html;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(${parts.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
    // only touch text between tags
    return html.replace(/(^|>)([^<]+)/g, (_m, a: string, text: string) => a + text.replace(re, '<mark>$1</mark>'));
  }

  function hitHtml(t: string) {
    const r = renderVerse(t, { strongs: !!result?.strongs.length, redLetter: false, notes: false }, info?.rules ?? []);
    let html = highlight(r.html, result?.words ?? []);
    for (const s of result?.strongs ?? []) {
      html = html.replace(new RegExp(`(<sup class="sn" data-s="${s}">)`, 'g'), '<sup class="sn hitstrong" data-s="' + s + '">');
    }
    return html;
  }

  const shown = $derived(result ? (onlyBook ? result.hits.filter((h) => h.b === onlyBook) : result.hits) : []);
</script>

<div class="search">
  <form class="bar" onsubmit={submit}>
    <input placeholder="Words, “a phrase”, love*, or G26 / H157" bind:value={input} />
    <button type="submit" class="go">Search</button>
  </form>
  <div class="opts">
    <select bind:value={scope} aria-label="Search in">
      <option value="all">Whole Bible</option>
      <option value="ot">Old Testament</option>
      <option value="nt">New Testament</option>
      <option value="book">{bookName(book, prefs.bible.bookLang)}</option>
    </select>
    <select bind:value={mode} aria-label="Match">
      <option value="all">All words</option>
      <option value="any">Any word</option>
      <option value="phrase">Exact phrase</option>
    </select>
    {#if busy}<span class="busy">Searching…</span>{/if}
  </div>
  <div class="body">
    {#if error}
      <p class="msg err">{error}</p>
    {:else if result}
      <p class="count">
        {result.total} verse{result.total === 1 ? '' : 's'}
        {#if result.total > result.hits.length}(showing {result.hits.length}){/if}
      </p>
      {#if result.byBook.length > 1}
        <div class="books">
          <button class:on={onlyBook === null} onclick={() => (onlyBook = null)}>All</button>
          {#each result.byBook as [b, n] (b)}
            <button class:on={onlyBook === b} onclick={() => (onlyBook = onlyBook === b ? null : b)}>{bookShort(b, prefs.bible.bookLang)} <small>{n}</small></button>
          {/each}
        </div>
      {/if}
      {#each shown as h (`${h.b}.${h.c}.${h.v}`)}
        <button class="hit" onclick={() => onGoto(h.b, h.c, h.v)}>
          <span class="ref">{bookShort(h.b, prefs.bible.bookLang)} {h.c}:{h.v}</span>
          <span class="t">{@html hitHtml(h.t)}</span>
        </button>
      {/each}
      {#if result.total > result.hits.length}
        <button class="more" onclick={() => (limit = Math.min(5000, limit * 3))}>Show more results</button>
      {/if}
    {:else}
      <p class="msg">
        Search the selected Bible. Use <b>*</b> as a wildcard (<i>lov*</i>), quotes for a phrase, or a Strong’s number like <b>G26</b> for a
        concordance (needs a Bible with Strong’s numbers, e.g. KJV+ from MySword).
      </p>
    {/if}
  </div>
</div>

<style>
  .search {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    container-type: inline-size;
  }
  .bar {
    display: flex;
    gap: 4px;
    padding: 6px 8px 4px;
  }
  .bar input {
    flex: 1;
    min-width: 0;
    height: 34px;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 0 10px;
    background: var(--input);
    color: var(--text);
    font: inherit;
  }
  .go {
    height: 34px;
    border: 0;
    border-radius: 8px;
    padding: 0 12px;
    background: var(--accent);
    color: #fff;
  }
  .opts {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 0 8px 6px;
    border-bottom: 1px solid var(--border);
  }
  select {
    height: 30px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--input);
    color: var(--text);
    font: inherit;
    font-size: 13px;
  }
  .busy {
    font-size: 12px;
    color: var(--muted);
  }
  .body {
    flex: 1;
    overflow-y: auto;
    padding: 6px 10px 30px;
  }
  .count {
    font-size: 13px;
    color: var(--muted);
    margin: 4px 2px 6px;
  }
  .books {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 8px;
  }
  .books button {
    border: 0;
    border-radius: 999px;
    background: var(--hover);
    color: var(--text);
    padding: 4px 9px;
    font-size: 12px;
  }
  .books button.on {
    background: var(--accent);
    color: #fff;
  }
  .books small {
    opacity: 0.7;
  }
  .hit {
    display: block;
    width: 100%;
    text-align: left;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: none;
    color: var(--text);
    padding: 8px 4px;
    font: 15px/1.5 var(--scripture-font);
  }
  .hit:hover {
    background: var(--hover);
  }
  .ref {
    font: 650 12px var(--ui-font);
    color: var(--accent);
    margin-right: 6px;
  }
  .hit :global(mark) {
    background: var(--search-mark);
    color: inherit;
    border-radius: 2px;
  }
  .hit :global(.sn) {
    display: none;
  }
  .hit :global(.sn.hitstrong) {
    display: inline;
    font: 700 0.7em var(--ui-font);
    color: var(--strong);
    background: var(--search-mark);
    border-radius: 3px;
    padding: 0 2px;
  }
  .more {
    margin: 10px auto;
    display: block;
    border: 0;
    border-radius: 8px;
    padding: 8px 14px;
    background: var(--hover);
    color: var(--text);
  }
  .msg {
    color: var(--muted);
    font-size: 14px;
    line-height: 1.5;
  }
  .msg.err {
    color: var(--danger);
  }
  @container (max-width: 300px) {
    .bar,
    .opts {
      flex-wrap: wrap;
    }
    .bar input {
      flex-basis: 100%;
    }
    .go {
      flex: 1;
    }
  }
</style>
