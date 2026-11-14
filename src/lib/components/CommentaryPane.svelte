<script lang="ts">
  import { api, errorText } from '../backend';
  import { parseModuleLink, sanitizeModuleHtml } from '../bible/markup';
  import type { CommentaryEntry } from '../types';

  interface Props {
    source: string;
    book: number;
    chapter: number;
    onGoto: (book: number, chapter: number, verse: number) => void;
    onStrong: (id: string) => void;
    onScrollVerse: (v: number, frac: number) => void;
  }
  let { source, book, chapter, onGoto, onStrong, onScrollVerse }: Props = $props();

  let entries: (CommentaryEntry & { html: string })[] = $state.raw([]);
  let error = $state('');
  let scroller: HTMLDivElement;
  let programmatic = 0;

  let seq = 0;
  $effect(() => {
    const my = ++seq;
    const [s, b, c] = [source, book, chapter];
    error = '';
    if (!s) {
      entries = [];
      return;
    }
    api
      .commentary(s, b, c)
      .then((list) => {
        if (my !== seq) return;
        entries = list.map((e) => ({ ...e, html: sanitizeModuleHtml(e.data) }));
        programmatic = performance.now();
        if (scroller) scroller.scrollTop = 0;
      })
      .catch((e) => (error = errorText(e)));
  });

  export function scrollToVerse(v: number, frac = 0) {
    if (!scroller) return;
    const all = [...scroller.querySelectorAll<HTMLElement>('[data-v]')];
    const el = [...all].reverse().find((e) => +e.dataset.v! <= v) ?? all[0];
    if (!el) return;
    programmatic = performance.now();
    scroller.scrollTop = el.offsetTop - scroller.clientHeight * frac - 4;
  }

  function onScroll() {
    if (performance.now() - programmatic < 120) return;
    const top = scroller.scrollTop + 4;
    for (const el of scroller.querySelectorAll<HTMLElement>('[data-v]')) {
      if (el.offsetTop + el.offsetHeight > top) {
        onScrollVerse(+el.dataset.v!, (el.offsetTop - scroller.scrollTop) / Math.max(1, scroller.clientHeight));
        break;
      }
    }
  }

  function onClick(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    e.preventDefault();
    const link = parseModuleLink(a.getAttribute('href') ?? '');
    if (link?.kind === 'verse') onGoto(link.book, link.chapter, link.verse);
    else if (link?.kind === 'strong') onStrong(link.id);
  }
</script>

<div class="cmt" bind:this={scroller} onscroll={onScroll} onclick={onClick} role="presentation">
  {#if error}
    <p class="msg err">{error}</p>
  {:else if !source}
    <p class="msg">No commentary installed. Download one under Modules (e.g. Matthew Henry, Treasury of Scripture Knowledge).</p>
  {:else}
    {#each entries as e, i (i)}
      <section data-v={Math.max(1, e.fromVerse)}>
        <h4>
          {#if e.fromVerse === 0}Introduction{:else}v. {e.fromVerse}{e.toVerse > e.fromVerse ? `–${e.toVerse}` : ''}{/if}
        </h4>
        <div class="entry">{@html e.html}</div>
      </section>
    {:else}
      <p class="msg">No comments on this chapter.</p>
    {/each}
  {/if}
</div>

<style>
  .cmt {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 6px 14px 40vh;
    font-size: 15px;
    line-height: 1.55;
  }
  h4 {
    font-size: 13px;
    color: var(--accent);
    margin: 14px 0 4px;
  }
  .entry :global(a) {
    color: var(--accent);
  }
  .msg {
    color: var(--muted);
    font-size: 14px;
  }
  .msg.err {
    color: var(--danger);
  }
</style>
