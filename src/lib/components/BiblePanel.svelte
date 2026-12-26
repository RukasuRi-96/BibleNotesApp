<script lang="ts">
  import {
    ChevronLeft, ChevronRight, Columns2, Rows2, Plus, X, Link, Unlink, AArrowDown, AArrowUp, Hash, NotebookPen, Copy,
    Layers, SlidersHorizontal, BookOpen, Search, BookA, MessageSquareQuote, ArrowLeftRight, BookCopy,
  } from '@lucide/svelte';
  import BibleText, { type WordMenu } from './BibleText.svelte';
  import CompareVersions from './CompareVersions.svelte';
  import DictPane from './DictPane.svelte';
  import SearchPane from './SearchPane.svelte';
  import CommentaryPane from './CommentaryPane.svelte';
  import { bibleBridge, notesBridge, prefs, toast, app } from '../state.svelte';
  import type { PaneState, PaneType } from '../state.svelte';
  import { bibleSources, getBooks, getChapter, modulesOfKind, peekChapter, sourceInfo } from '../bible/source';
  import { bookName, bookShort, formatVerseList, parseRef } from '../bible/books';
  import { verseBlock, verseCopy } from '../bible/verseblock';
  import type { BookChapters, Verse } from '../types';
  import { errorText } from '../backend';
  import { copyText } from '../clipboard';

  const B = prefs.bible;

  let selection: { source: string; verses: number[]; anchor: number } | null = $state(null);
  let flash = $state<number | null>(null);
  let picker: null | 'books' | number = $state(null);
  let books: BookChapters[] = $state([]);
  let refInput = $state('');
  let wordMenu = $state<(WordMenu & { pane: string }) | null>(null);
  let addMenu = $state(false);
  let viewMenu = $state(false);
  /** the compare pop-out shows the selected verses in other versions */
  let comparing = $state(false);
  const refs: Record<string, { scrollToVerse: (v: number, frac?: number) => void } | undefined> = {};

  const sources = $derived(bibleSources());
  const primary = $derived(B.panes.find((p) => p.type === 'bible')?.source ?? sources[0]?.id ?? '');
  const lang = $derived(B.bookLang);

  $effect(() => {
    const s = primary;
    void app.modules.length;
    getBooks(s).then((b) => (books = b));
  });

  // keep panes pointing at installed modules once modules are known
  $effect(() => {
    if (!app.modulesLoaded) return;
    for (const p of B.panes) {
      if (p.type === 'bible' || p.type === 'search') {
        if (!sources.some((s) => s.id === p.source) && sources[0]) p.source = sources[0].id;
      } else if (p.type === 'dictionary') {
        const d = modulesOfKind('dictionary');
        if (!d.some((m) => m.id === p.source)) p.source = (d.find((m) => m.strong) ?? d[0])?.id ?? '';
      } else if (p.type === 'commentary') {
        const c = modulesOfKind('commentary');
        if (!c.some((m) => m.id === p.source)) p.source = c[0]?.id ?? '';
      }
    }
  });

  // ---------------------------------------------------------------- navigation
  function goto(book: number, chapter: number, verse?: number, source?: string) {
    if (source && sources.some((s) => s.id === source) && !B.panes.some((p) => p.type === 'bible' && p.source === source)) {
      const first = B.panes.find((p) => p.type === 'bible');
      if (first) first.source = source;
    }
    const changed = B.book !== book || B.chapter !== chapter;
    B.book = book;
    B.chapter = chapter;
    if (changed) selection = null;
    flash = verse ?? null;
    if (verse) setTimeout(() => (flash === verse ? (flash = null) : null), 1800);
    picker = null;
    prefs.bibleOpen = true;
  }

  bibleBridge.goto = goto;
  bibleBridge.openVerseItem = (item) => {
    const v = item.verse;
    if (!v) return;
    goto(v.book, v.chapter, v.verses[0], v.source);
    selection = { source: v.source, verses: [...v.verses], anchor: v.verses[0] };
  };
  bibleBridge.lookup = (w: string) => showDictionary(w);

  function step(dir: 1 | -1) {
    const list = books.length ? books : [];
    const idx = list.findIndex((b) => b.book === B.book);
    const cur = list[idx];
    if (!cur) return;
    if (dir === 1) {
      if (B.chapter < cur.chapters) goto(B.book, B.chapter + 1);
      else if (list[idx + 1]) goto(list[idx + 1].book, 1);
    } else {
      if (B.chapter > 1) goto(B.book, B.chapter - 1);
      else if (list[idx - 1]) goto(list[idx - 1].book, list[idx - 1].chapters);
    }
  }

  function submitRef(e: Event) {
    e.preventDefault();
    const q = refInput.trim();
    if (!q) return;
    const r = parseRef(q);
    if (r) {
      goto(r.book, r.chapter, r.verse);
      if (r.verse) {
        const verses = r.verseTo ? range(r.verse, r.verseTo) : [r.verse];
        selection = { source: primary, verses, anchor: r.verse };
      }
      refInput = '';
    } else {
      // not a reference: search for it
      showSearch(q);
      refInput = '';
    }
  }

  function range(a: number, b: number) {
    const out: number[] = [];
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(i);
    return out;
  }

  // ---------------------------------------------------------------- panes
  function newPane(type: PaneType): PaneState {
    const id = 'p' + Math.random().toString(36).slice(2, 8);
    if (type === 'bible') {
      const used = new Set(B.panes.filter((p) => p.type === 'bible').map((p) => p.source));
      return { id, type, source: sources.find((s) => !used.has(s.id))?.id ?? sources[0]?.id ?? '' };
    }
    if (type === 'dictionary') {
      const d = modulesOfKind('dictionary');
      return { id, type, source: (d.find((m) => m.strong) ?? d[0])?.id ?? '' };
    }
    if (type === 'search') {
      const strong = sources.find((s) => s.strong && !s.online);
      return { id, type, source: primary && !sourceInfo(primary)?.online ? primary : (strong?.id ?? sources.find((s) => !s.online)?.id ?? '') };
    }
    return { id, type, source: modulesOfKind('commentary')[0]?.id ?? '' };
  }

  function addPane(type: PaneType) {
    addMenu = false;
    if (B.panes.length >= 4) {
      toast('Up to four panes can be shown side by side.');
      return;
    }
    B.panes.push(newPane(type));
  }

  function removePane(id: string) {
    const i = B.panes.findIndex((p) => p.id === id);
    if (i >= 0) B.panes.splice(i, 1);
    delete refs[id];
  }

  function paneOf(type: PaneType): PaneState {
    let p = B.panes.find((x) => x.type === type);
    if (!p) {
      p = newPane(type);
      if (B.panes.length >= 4) {
        // replace the last non-Bible pane, or the last pane
        const idx = [...B.panes].reverse().findIndex((x) => x.type !== 'bible');
        B.panes.splice(idx >= 0 ? B.panes.length - 1 - idx : B.panes.length - 1, 1, p);
      } else B.panes.push(p);
      p = B.panes.find((x) => x.id === p!.id)!;
    }
    return p;
  }

  function showDictionary(word: string) {
    const p = paneOf('dictionary');
    p.query = word;
  }

  function showSearch(q: string, source?: string) {
    const p = paneOf('search');
    if (source) p.source = source;
    p.query = q;
  }

  function concordance(strong: string) {
    const shown = B.panes.find((p) => p.type === 'bible' && sourceInfo(p.source)?.strong)?.source;
    const any = sources.find((s) => s.strong && !s.online)?.id;
    showSearch(strong, shown ?? any);
  }

  function onScrollVerse(from: string, v: number, frac: number) {
    if (!B.linked) return;
    for (const p of B.panes) {
      if (p.id === from || (p.type !== 'bible' && p.type !== 'commentary')) continue;
      refs[p.id]?.scrollToVerse(v, frac);
    }
  }

  // ---------------------------------------------------------------- selection & inserting
  function toggleVerse(v: number, source: string, shift: boolean) {
    wordMenu = null;
    if (!selection || selection.source !== source) {
      selection = { source, verses: [v], anchor: v };
      return;
    }
    if (shift) {
      selection = { ...selection, verses: range(selection.anchor, v) };
      return;
    }
    const has = selection.verses.includes(v);
    const verses = has ? selection.verses.filter((x) => x !== v) : [...selection.verses, v].sort((a, b) => a - b);
    selection = verses.length ? { ...selection, verses, anchor: v } : null;
  }

  function version(source: string) {
    const info = sourceInfo(source);
    return { id: source, abbreviation: info?.abbreviation ?? '', rules: info?.rules ?? [] };
  }

  function buildInsert(source: string, verses: number[], data: Verse[]) {
    return verseBlock(version(source), B.book, B.chapter, verses, data, lang);
  }

  /** the versions open in panes */
  function openSources() {
    return [...new Set(B.panes.filter((p) => p.type === 'bible').map((p) => p.source))];
  }

  /** "Insert into note": the next tap on the page chooses where the block goes */
  function insertSelection(all = false) {
    if (selection) return insertSources(all ? openSources() : [selection.source]);
  }

  /** insert the selected verses from these versions (one block each, stacked) */
  async function insertSources(list: string[]) {
    if (!selection || !list.length) return;
    if (!notesBridge.placeVerses) return;
    const sel = selection;
    try {
      const blocks = [];
      for (const s of list) blocks.push(buildInsert(s, sel.verses, await getChapter(s, B.book, B.chapter)));
      const placed = await notesBridge.placeVerses(blocks);
      if (placed && selection === sel) selection = null;
    } catch (e) {
      toast(`Could not insert: ${errorText(e)}`, 'error');
    }
  }

  /** "John 3:16–17 (KJV)" + the verse text; several verses get their numbers */
  function verseText(source: string, verses: number[], data: Verse[]) {
    return verseCopy(version(source), B.book, B.chapter, verses, data, lang);
  }

  /** copy the selected verses as text – from the version they were selected in, or from every open version */
  function copySelection(all = false) {
    if (selection) return copySources(all ? openSources() : [selection.source]);
  }

  async function copySources(list: string[]) {
    if (!selection || !list.length) return;
    const sel = selection;
    try {
      const parts = [];
      for (const s of list) parts.push(verseText(s, sel.verses, await getChapter(s, B.book, B.chapter)));
      await copyText(parts.map((x) => x.plain).join('\n\n'), parts.map((x) => x.html).join(''));
      const which = list.length > 1 ? ` in ${list.length} versions` : list[0] !== sel.source ? ` (${sourceInfo(list[0])?.abbreviation})` : '';
      toast(`Copied ${formatVerseList(B.book, B.chapter, sel.verses, lang)}${which} – paste it anywhere with Ctrl+V`);
    } catch (e) {
      toast(`Could not copy: ${errorText(e)}`, 'error');
    }
  }

  async function copyOneVerse(source: string, v: number) {
    try {
      const t = verseText(source, [v], await getChapter(source, B.book, B.chapter));
      await copyText(t.plain, t.html);
      toast(`Copied ${formatVerseList(B.book, B.chapter, [v], lang)}`);
    } catch (e) {
      toast(`Could not copy: ${errorText(e)}`, 'error');
    }
  }

  /** select one verse and show it in the other versions */
  function compareVerse(v: number, source: string) {
    selection = { source, verses: [v], anchor: v };
    comparing = true;
  }

  // the pop-out belongs to a selection: it goes away with it
  $effect(() => {
    if (!selection) comparing = false;
  });

  bibleBridge.copySelectedVerses = () => {
    if (!selection) return false;
    void copySelection(false);
    return true;
  };

  function dragVerses(e: DragEvent, v: number, source: string) {
    const verses = selection && selection.source === source && selection.verses.includes(v) ? selection.verses : [v];
    const data = peekChapter(source, B.book, B.chapter);
    if (!data || !e.dataTransfer) return;
    const { meta, html, text } = buildInsert(source, verses, data);
    e.dataTransfer.setData('application/x-biblenotes-verse', JSON.stringify({ meta, html }));
    e.dataTransfer.setData('text/plain', `${meta.ref} (${meta.version})\n${text}`);
    e.dataTransfer.effectAllowed = 'copy';
  }

  function onWindowDown(e: PointerEvent) {
    const t = e.target as HTMLElement;
    if (wordMenu && !t.closest('.wordmenu')) wordMenu = null;
    if (addMenu && !t.closest('.addmenu, [data-addmenu]')) addMenu = false;
    if (viewMenu && !t.closest('.viewmenu, [data-viewmenu]')) viewMenu = false;
    if (picker !== null && !t.closest('.picker, [data-picker]')) picker = null;
  }

  function sourceOptions(p: PaneState) {
    if (p.type === 'bible') return sources.map((s) => ({ id: s.id, label: `${s.abbreviation} – ${s.title}` }));
    if (p.type === 'search') return sources.filter((s) => !s.online).map((s) => ({ id: s.id, label: `${s.abbreviation} – ${s.title}` }));
    return modulesOfKind(p.type === 'dictionary' ? 'dictionary' : 'commentary').map((m) => ({ id: m.id, label: `${m.abbreviation} – ${m.title}` }));
  }

  const PANE_ICON = { bible: BookOpen, dictionary: BookA, search: Search, commentary: MessageSquareQuote };
  const ot = $derived(books.filter((b) => b.book <= 39));
  const nt = $derived(books.filter((b) => b.book >= 40));
  const hasStrongBible = $derived(sources.some((s) => s.strong && !s.online));
</script>

<svelte:window onpointerdown={onWindowDown} />

<section class="bible no-ink" aria-label="Bible">
  <header>
    <div class="nav">
      <button title="Previous chapter" onclick={() => step(-1)}><ChevronLeft size={20} /></button>
      <button class="where" data-picker onclick={() => (picker = picker === null ? 'books' : null)}>
        {bookName(B.book, lang)} {B.chapter}
      </button>
      <button title="Next chapter" onclick={() => step(1)}><ChevronRight size={20} /></button>
      <form onsubmit={submitRef} class="goto">
        <input placeholder="Go to… John 3:16, Röm 8,28 or a word" bind:value={refInput} aria-label="Go to reference" />
      </form>
    </div>
    <div class="tools">
      <div class="anchor">
        <button data-addmenu title="Add a pane" onclick={() => (addMenu = !addMenu)}><Plus size={18} /> Pane</button>
        {#if addMenu}
          <div class="menu addmenu">
            <button onclick={() => addPane('bible')}><BookOpen size={16} /> Bible version</button>
            <button onclick={() => addPane('dictionary')}><BookA size={16} /> Dictionary / Strong’s</button>
            <button onclick={() => addPane('search')}><Search size={16} /> Search / concordance</button>
            <button onclick={() => addPane('commentary')}><MessageSquareQuote size={16} /> Commentary</button>
          </div>
        {/if}
      </div>
      <button
        title={B.layout === 'columns' ? 'Side by side – switch to stacked' : 'Stacked – switch to side by side'}
        onclick={() => (B.layout = B.layout === 'columns' ? 'rows' : 'columns')}
      >
        {#if B.layout === 'columns'}<Columns2 size={18} />{:else}<Rows2 size={18} />{/if}
      </button>
      <button class:on={B.linked} title="Scroll versions together" onclick={() => (B.linked = !B.linked)}>
        {#if B.linked}<Link size={18} />{:else}<Unlink size={18} />{/if}
      </button>
      <button class:on={B.strongs} title="Show Strong’s numbers" onclick={() => (B.strongs = !B.strongs)}><Hash size={18} /></button>
      <button title="Smaller text" onclick={() => (B.fontSize = Math.max(12, B.fontSize - 1))}><AArrowDown size={18} /></button>
      <button title="Larger text" onclick={() => (B.fontSize = Math.min(30, B.fontSize + 1))}><AArrowUp size={18} /></button>
      <span class="spacer"></span>
      <button
        title={prefs.biblePosition === 'left' ? 'Move the Bible to the right side' : 'Move the Bible to the left side'}
        onclick={() => (prefs.biblePosition = prefs.biblePosition === 'left' ? 'right' : 'left')}
      >
        <ArrowLeftRight size={18} />
      </button>
      <div class="anchor">
        <button data-viewmenu title="Display options" onclick={() => (viewMenu = !viewMenu)}><SlidersHorizontal size={18} /></button>
        {#if viewMenu}
          <div class="menu viewmenu right">
            <label><input type="checkbox" bind:checked={B.redLetter} /> Words of Jesus in red</label>
            <label><input type="checkbox" bind:checked={B.notes} /> Translator notes (✱)</label>
            <label><input type="checkbox" bind:checked={B.paragraphs} /> Paragraph layout</label>
            <div class="seg">
              Book names:
              <button class:on={B.bookLang === 'en'} onclick={() => (B.bookLang = 'en')}>English</button>
              <button class:on={B.bookLang === 'de'} onclick={() => (B.bookLang = 'de')}>Deutsch</button>
            </div>
          </div>
        {/if}
      </div>
    </div>
  </header>

  {#if app.modulesLoaded && !app.modules.some((m) => m.kind === 'bible' && !m.bundled) && !prefs.hideModuleTip}
    <div class="tip">
      <span>Get <b>NeÜ</b>, <b>NET</b>, <b>KJV with Strong’s</b> and more – free from MySword.</span>
      <button class="tipbtn" onclick={() => (app.showModules = true)}>Download</button>
      <button class="close" title="Hide" onclick={() => (prefs.hideModuleTip = true)}><X size={15} /></button>
    </div>
  {/if}

  {#if picker !== null}
    <div class="picker">
      {#if picker === 'books'}
        {#each [['Old Testament', ot], ['New Testament', nt]] as [label, list] (label)}
          {#if (list as BookChapters[]).length}
            <h5>{label}</h5>
            <div class="grid books">
              {#each list as BookChapters[] as b (b.book)}
                <button class:on={b.book === B.book} onclick={() => (b.chapters === 1 ? goto(b.book, 1) : (picker = b.book))}>
                  {bookShort(b.book, lang)}
                </button>
              {/each}
            </div>
          {/if}
        {/each}
      {:else}
        {@const bk = books.find((b) => b.book === picker)}
        <h5><button class="back" onclick={() => (picker = 'books')}>‹ Books</button> {bookName(picker, lang)}</h5>
        <div class="grid chapters">
          {#each Array.from({ length: bk?.chapters ?? 1 }, (_, i) => i + 1) as c (c)}
            <button class:on={picker === B.book && c === B.chapter} onclick={() => goto(picker as number, c)}>{c}</button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  <div class="panes" class:rows={B.layout === 'rows'}>
    {#each B.panes as p (p.id)}
      {@const Icon = PANE_ICON[p.type]}
      <div class="pane">
        <div class="phead">
          <Icon size={15} />
          <select bind:value={p.source} aria-label="Source">
            {#each sourceOptions(p) as o (o.id)}
              <option value={o.id}>{o.label}</option>
            {:else}
              <option value="">(none installed)</option>
            {/each}
          </select>
          {#if B.panes.length > 1}
            <button class="close" title="Close pane" onclick={() => removePane(p.id)}><X size={15} /></button>
          {/if}
        </div>
        {#if p.type === 'bible'}
          <BibleText
            bind:this={refs[p.id]}
            source={p.source}
            book={B.book}
            chapter={B.chapter}
            selected={selection?.verses ?? []}
            {flash}
            onToggle={toggleVerse}
            onStrong={(id) => showDictionary(id)}
            onWordMenu={(m) => (wordMenu = { ...m, pane: p.id })}
            onScrollVerse={(v, f) => onScrollVerse(p.id, v, f)}
            onDragVerses={dragVerses}
          />
          {#if wordMenu?.pane === p.id}
            <div class="wordmenu" style="left:{wordMenu.x}px; top:{wordMenu.y + 64}px">
              {#if wordMenu.word}
                <button onclick={() => { showDictionary(wordMenu!.word); wordMenu = null; }}>Look up “{wordMenu.word}”</button>
                <button onclick={() => { showSearch(wordMenu!.word, p.source); wordMenu = null; }}>Search “{wordMenu.word}”</button>
              {/if}
              {#each wordMenu.strongs as s (s)}
                <button onclick={() => { showDictionary(s); wordMenu = null; }}>Strong’s {s}</button>
                <button onclick={() => { concordance(s); wordMenu = null; }}>All verses with {s}</button>
              {/each}
              <button onclick={() => { copyOneVerse(p.source, wordMenu!.verse); wordMenu = null; }}>Copy verse {wordMenu.verse} as text</button>
              <button onclick={() => { compareVerse(wordMenu!.verse, p.source); wordMenu = null; }}>Compare verse {wordMenu.verse} in other versions</button>
              <button onclick={() => { toggleVerse(wordMenu!.verse, p.source, false); wordMenu = null; }}>Select verse {wordMenu.verse}</button>
            </div>
          {/if}
        {:else if p.type === 'dictionary'}
          <DictPane
            source={p.source}
            query={p.query ?? ''}
            onSource={(id) => (p.source = id)}
            onQuery={(q) => (p.query = q)}
            onGoto={(b, c, v) => goto(b, c, v)}
            onConcordance={concordance}
            {hasStrongBible}
          />
        {:else if p.type === 'search'}
          <SearchPane source={p.source} query={p.query ?? ''} book={B.book} onQuery={(q) => (p.query = q)} onGoto={(b, c, v) => goto(b, c, v)} />
        {:else}
          <CommentaryPane
            bind:this={refs[p.id]}
            source={p.source}
            book={B.book}
            chapter={B.chapter}
            onGoto={(b, c, v) => goto(b, c, v)}
            onStrong={(id) => showDictionary(id)}
            onScrollVerse={(v, f) => onScrollVerse(p.id, v, f)}
          />
        {/if}
      </div>
    {/each}
  </div>

  {#if selection}
    <div class="selbar">
      {#if comparing}
        <CompareVersions
          book={B.book}
          chapter={B.chapter}
          verses={selection.verses}
          {lang}
          onClose={() => (comparing = false)}
          onInsert={insertSources}
          onCopy={copySources}
        />
      {/if}
      <span class="what">{formatVerseList(B.book, B.chapter, selection.verses, lang)} · {sourceInfo(selection.source)?.abbreviation}</span>
      <button class="primary" onclick={() => insertSelection(false)}><NotebookPen size={17} /> Insert into note</button>
      <button
        class="comparebtn"
        class:on={comparing}
        aria-pressed={comparing}
        onclick={() => (comparing = !comparing)}
        title="See these verses in other Bible versions"><BookCopy size={17} /> Compare</button
      >
      {#if B.panes.filter((p) => p.type === 'bible').length > 1}
        <button onclick={() => insertSelection(true)} title="Insert the verses from every open version"><Layers size={17} /> All versions</button>
      {/if}
      <button onclick={() => copySelection(false)} title="Copy the verse text (Ctrl+C)"><Copy size={17} /> Copy text</button>
      {#if B.panes.filter((p) => p.type === 'bible').length > 1}
        <button onclick={() => copySelection(true)} title="Copy the verses from every open version"><Copy size={17} /> Copy all</button>
      {/if}
      <button onclick={() => (selection = null)} title="Clear selection"><X size={17} /></button>
    </div>
  {/if}
</section>

<style>
  .bible {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--panel-2);
    position: relative;
  }
  header {
    padding: 6px 8px 4px;
    border-bottom: 1px solid var(--border);
    background: var(--panel);
  }
  .nav,
  .tools {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .tools {
    margin-top: 2px;
    flex-wrap: wrap;
  }
  header button {
    height: 38px;
    min-width: 38px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--text);
    padding: 0 6px;
    font-size: 13px;
  }
  header button:hover {
    background: var(--hover);
  }
  header button.on {
    background: var(--active);
    color: var(--accent-strong);
  }
  .where {
    font-weight: 650 !important;
    font-size: 15px !important;
    padding: 0 10px !important;
  }
  .goto {
    flex: 1;
    min-width: 120px;
    margin-left: 6px;
  }
  .goto input {
    width: 100%;
    height: 36px;
    border: 1px solid var(--border);
    border-radius: 9px;
    padding: 0 10px;
    background: var(--input);
    color: var(--text);
    font: inherit;
  }
  .anchor {
    position: relative;
  }
  .spacer {
    flex: 1;
  }

  .menu {
    position: absolute;
    top: 42px;
    left: 0;
    z-index: 30;
    display: flex;
    flex-direction: column;
    min-width: 220px;
    padding: 6px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
  }
  .menu.right {
    left: auto;
    right: 0;
  }
  .menu > button {
    justify-content: flex-start !important;
    gap: 8px !important;
    padding: 0 10px !important;
    font-size: 14px !important;
  }
  .menu label {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 8px;
    font-size: 14px;
  }
  .seg {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px 8px;
    font-size: 13px;
    color: var(--muted);
  }
  .tip {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px 6px 12px;
    background: var(--active);
    font-size: 13px;
    border-bottom: 1px solid var(--border);
  }
  .tip span {
    flex: 1;
  }
  .tipbtn {
    border: 0;
    border-radius: 8px;
    background: var(--accent);
    color: #fff;
    padding: 6px 12px;
    font-size: 13px;
  }
  .picker {
    position: absolute;
    top: 52px;
    left: 8px;
    right: 8px;
    max-height: 70%;
    overflow-y: auto;
    z-index: 40;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
    padding: 8px 12px 12px;
  }
  .picker h5 {
    margin: 8px 0 6px;
    font-size: 12px;
    color: var(--muted);
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .back {
    border: 0;
    background: var(--hover);
    color: var(--text);
    border-radius: 7px;
    padding: 4px 10px;
  }
  .grid {
    display: grid;
    gap: 4px;
  }
  .grid.books {
    grid-template-columns: repeat(auto-fill, minmax(62px, 1fr));
  }
  .grid.chapters {
    grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
  }
  .grid button {
    height: 40px;
    border: 0;
    border-radius: 8px;
    background: var(--hover);
    color: var(--text);
    font-size: 13px;
  }
  .grid button.on {
    background: var(--accent);
    color: #fff;
  }
  .panes {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .panes.rows {
    flex-direction: column;
  }
  .pane {
    flex: 1 1 0;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    position: relative;
    border-right: 1px solid var(--border);
    background: var(--panel-2);
  }
  .panes.rows .pane {
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }
  .pane:last-child {
    border: 0;
  }
  .phead {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px 4px 10px;
    border-bottom: 1px solid var(--border);
    color: var(--muted);
    background: var(--panel);
  }
  .phead select {
    flex: 1;
    min-width: 0;
    height: 32px;
    border: 0;
    background: none;
    color: var(--text);
    font: 600 13px var(--ui-font);
    text-overflow: ellipsis;
  }
  .close {
    width: 30px;
    height: 30px;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--muted);
    display: grid;
    place-items: center;
  }
  .close:hover {
    background: var(--hover);
  }
  .wordmenu {
    position: absolute;
    z-index: 20;
    display: flex;
    flex-direction: column;
    min-width: 200px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: var(--shadow);
    padding: 4px;
  }
  .wordmenu button {
    border: 0;
    background: none;
    color: var(--text);
    text-align: left;
    padding: 9px 12px;
    border-radius: 7px;
    font-size: 14px;
  }
  .wordmenu button:hover {
    background: var(--hover);
  }
  .selbar {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
    padding: 8px;
    border-top: 1px solid var(--border);
    background: var(--panel);
    box-shadow: 0 -4px 12px rgba(0, 0, 0, 0.06);
  }
  .what {
    flex: 1;
    min-width: 120px;
    font-size: 13px;
    font-weight: 600;
  }
  .selbar button {
    height: 38px;
    min-width: 38px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border: 0;
    border-radius: 9px;
    background: var(--hover);
    color: var(--text);
    padding: 0 10px;
    font-size: 13px;
  }
  .selbar .primary {
    background: var(--accent);
    color: #fff;
  }
  .selbar .comparebtn.on {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    color: var(--accent);
  }
</style>
