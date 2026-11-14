<script lang="ts">
  import { api, errorText } from '../backend';
  import { parseModuleLink, sanitizeModuleHtml } from '../bible/markup';
  import { modulesOfKind } from '../bible/source';
  import type { DictEntry, DictHit } from '../types';
  import { ListTree, TextSearch } from '@lucide/svelte';

  interface Props {
    source: string;
    query: string;
    onSource: (id: string) => void;
    onQuery: (q: string) => void;
    onGoto: (book: number, chapter: number, verse: number) => void;
    /** show all verses containing this Strong's number */
    onConcordance: (strong: string) => void;
    hasStrongBible: boolean;
  }
  let { source, query, onSource, onQuery, onGoto, onConcordance, hasStrongBible }: Props = $props();

  let input = $state('');
  let entry = $state<DictEntry | null>(null);
  let words: string[] = $state([]);
  let hits: DictHit[] = $state([]);
  let error = $state('');
  let mode: 'entry' | 'browse' | 'search' = $state('entry');

  const dicts = $derived(modulesOfKind('dictionary'));
  const current = $derived(dicts.find((d) => d.id === source) ?? null);
  const isStrongId = (s: string) => /^[GH]\d+$/i.test(s.trim());

  // choose a suitable dictionary for a lookup (Strong's numbers need a Strong's dictionary)
  function dictFor(word: string) {
    if (isStrongId(word)) {
      if (current?.strong) return current.id;
      return dicts.find((d) => d.strong)?.id ?? current?.id ?? '';
    }
    return current?.id ?? dicts[0]?.id ?? '';
  }

  let seq = 0;
  $effect(() => {
    const q = query;
    const s = source;
    if (!q) return;
    input = q;
    void lookup(q, s);
  });

  async function lookup(word: string, _src = source) {
    const id = dictFor(word);
    const my = ++seq;
    error = '';
    mode = 'entry';
    if (!id) {
      error = 'No dictionary installed. Open Modules to download one (e.g. Strong’s, Easton’s, Webster 1828).';
      return;
    }
    if (id !== source) onSource(id);
    try {
      const e = await api.dictLookup(id, word);
      if (my !== seq) return;
      entry = e;
      if (!e) {
        // fall back to definitions that mention the word
        hits = await api.dictSearch(id, word, 60);
        mode = 'search';
      }
    } catch (err) {
      error = errorText(err);
    }
  }

  async function browse(prefix: string) {
    if (!current) return;
    words = await api.dictWords(current.id, prefix, 300);
    mode = 'browse';
  }

  async function searchDefs() {
    if (!current || !input.trim()) return;
    hits = await api.dictSearch(current.id, input.trim(), 100);
    mode = 'search';
  }

  function submit(e: Event) {
    e.preventDefault();
    const q = input.trim();
    if (q) onQuery(q);
  }

  function onLink(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    e.preventDefault();
    const link = parseModuleLink(a.getAttribute('href') ?? '');
    if (!link) return;
    if (link.kind === 'strong') onQuery(link.id);
    else if (link.kind === 'dict') onQuery(link.word);
    else onGoto(link.book, link.chapter, link.verse);
  }

  const html = $derived(entry ? sanitizeModuleHtml(entry.data) : '');
</script>

<div class="dict">
  <form class="bar" onsubmit={submit}>
    <input placeholder="Word or Strong’s number (e.g. G26, H157)" bind:value={input} />
    <button type="submit" class="go">Look up</button>
    <button type="button" title="Search inside definitions" onclick={searchDefs}><TextSearch size={17} /></button>
    <button type="button" title="Browse headwords" onclick={() => browse(input.trim())}><ListTree size={17} /></button>
  </form>
  <div class="body" onclick={onLink} role="presentation">
    {#if error}
      <p class="msg err">{error}</p>
    {:else if mode === 'browse'}
      <div class="words">
        {#each words as w (w)}
          <button onclick={() => onQuery(w)}>{w}</button>
        {:else}
          <p class="msg">No headwords found.</p>
        {/each}
      </div>
    {:else if mode === 'search'}
      <p class="msg">Definitions mentioning “{input}”:</p>
      {#each hits as h (h.word)}
        <button class="hit" onclick={() => onQuery(h.word)}><b>{h.word}</b> <span>{h.snippet}</span></button>
      {:else}
        <p class="msg">Nothing found.</p>
      {/each}
    {:else if entry}
      <div class="head">
        <h3>{entry.word}</h3>
        {#if isStrongId(entry.word)}
          {#if hasStrongBible}
            <button class="conc" onclick={() => onConcordance(entry!.word)}>Concordance: all verses with {entry.word}</button>
          {:else}
            <span class="hint">For a concordance, download “KJV with Strong’s numbers” under Modules.</span>
          {/if}
        {/if}
      </div>
      <div class="entry">{@html html}</div>
    {:else}
      <p class="msg">
        Tap a Strong’s number in the Bible text, or right-click / long-press a word and choose “Look up”. You can also type a word
        here.
      </p>
    {/if}
  </div>
</div>

<style>
  .dict {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
    container-type: inline-size;
  }
  .bar {
    display: flex;
    gap: 4px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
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
  .bar button {
    height: 34px;
    min-width: 34px;
    border: 0;
    border-radius: 8px;
    background: var(--hover);
    color: var(--text);
    display: grid;
    place-items: center;
  }
  .bar .go {
    white-space: nowrap;
    padding: 0 10px;
    background: var(--accent);
    color: white;
  }
  .body {
    flex: 1;
    overflow-y: auto;
    padding: 8px 14px 30px;
    font-size: 15px;
    line-height: 1.5;
  }
  .head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  h3 {
    margin: 4px 0;
    font-size: 17px;
  }
  .conc {
    border: 0;
    border-radius: 999px;
    background: var(--active);
    color: var(--accent-strong);
    padding: 6px 12px;
    font-size: 13px;
  }
  .hint {
    font-size: 12px;
    color: var(--muted);
  }
  .entry :global(a) {
    color: var(--accent);
    text-decoration: none;
    font-weight: 600;
  }
  .entry :global(.gr),
  .entry :global(.he) {
    font-size: 1.25em;
  }
  .entry :global(ol),
  .entry :global(ul) {
    padding-left: 22px;
  }
  .msg {
    color: var(--muted);
    font-size: 14px;
  }
  .msg.err {
    color: var(--danger);
  }
  .words {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .words button {
    border: 0;
    border-radius: 6px;
    background: var(--hover);
    color: var(--text);
    padding: 5px 9px;
  }
  .hit {
    display: block;
    width: 100%;
    text-align: left;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: none;
    color: var(--text);
    padding: 8px 2px;
    font-size: 13.5px;
  }
  .hit span {
    color: var(--muted);
  }
  @container (max-width: 300px) {
    .bar {
      flex-wrap: wrap;
    }
    .bar input {
      flex-basis: 100%;
    }
    .bar .go {
      flex: 1;
    }
  }
</style>
