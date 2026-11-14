<script lang="ts">
  import { X, Upload, Download, Trash2, Info, Check, RefreshCw, FolderOpen } from '@lucide/svelte';
  import { api, errorText, isTauri } from '../backend';
  import { app, toast } from '../state.svelte';
  import { fetchCatalog, loadModules, moduleIdOf, RECOMMENDED, recommendedUrl, type CatalogEntry } from '../bible/modules';
  import { sanitizeModuleHtml } from '../bible/markup';
  import type { ModuleInfo } from '../types';

  let tab: 'installed' | 'download' = $state(app.modules.filter((m) => m.kind === 'bible').length <= 3 ? 'download' : 'installed');
  let catalog: CatalogEntry[] = $state([]);
  let catalogError = $state('');
  let loadingCatalog = $state(false);
  let filter = $state('');
  let busy: Record<string, boolean> = $state({});
  let about: { id: string; html: string } | null = $state(null);
  let fileInput: HTMLInputElement | undefined = $state();
  let dropping = $state(false);

  const installedIds = $derived(new Set(app.modules.map((m) => m.id.toLowerCase())));
  const installed = (file: string) => installedIds.has(moduleIdOf(file).toLowerCase());
  const bundledIds = $derived(new Set(app.modules.filter((m) => m.bundled).map((m) => m.id.toLowerCase())));

  $effect(() => {
    if (tab === 'download' && !catalog.length && !loadingCatalog && !catalogError) void loadCatalog();
  });

  async function loadCatalog() {
    loadingCatalog = true;
    catalogError = '';
    try {
      catalog = await fetchCatalog();
    } catch (e) {
      catalogError = errorText(e);
    } finally {
      loadingCatalog = false;
    }
  }

  async function download(file: string, url: string, title: string) {
    busy[file] = true;
    try {
      const got = await api.moduleDownload(url, file);
      await loadModules();
      toast(`Installed ${got.map((m) => m.abbreviation).join(', ') || title}`);
    } catch (e) {
      toast(`Download failed: ${errorText(e)}`, 'error', 7000);
    } finally {
      busy[file] = false;
    }
  }

  async function importFiles(files: FileList | File[]) {
    for (const f of files) {
      busy[f.name] = true;
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const got = await api.moduleImport(f.name, bytes);
        toast(`Installed ${got.map((m) => m.abbreviation).join(', ')}`);
      } catch (e) {
        toast(`${f.name}: ${errorText(e)}`, 'error', 7000);
      } finally {
        busy[f.name] = false;
      }
    }
    await loadModules();
  }

  async function remove(m: ModuleInfo) {
    if (!confirm(`Remove ${m.abbreviation} (${m.title})?`)) return;
    try {
      await api.moduleDelete(m.id);
      await loadModules();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  }

  async function showAbout(m: ModuleInfo) {
    if (about?.id === m.id) {
      about = null;
      return;
    }
    try {
      about = { id: m.id, html: sanitizeModuleHtml(await api.moduleAbout(m.id)) };
    } catch (e) {
      toast(errorText(e), 'error');
    }
  }

  function size(n: number) {
    return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`;
  }

  const shown = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    const list = q
      ? catalog.filter((c) => `${c.title} ${c.abbr} ${c.language} ${c.file}`.toLowerCase().includes(q))
      : catalog;
    const groups = new Map<string, CatalogEntry[]>();
    for (const c of list) {
      const key = c.kind === 'bible' ? `Bibles – ${c.language || 'Other'}` : c.kind === 'dictionary' ? 'Dictionaries & lexicons' : 'Commentaries';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(c);
    }
    return [...groups.entries()];
  });

  function close() {
    app.showModules = false;
  }

  const KIND_LABEL = { bible: 'Bible', dictionary: 'Dictionary', commentary: 'Commentary' };
</script>

<div class="backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && close()}>
  <div
    class="dialog"
    class:dropping
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    aria-label="Bible modules"
    ondragover={(e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        dropping = true;
      }
    }}
    ondragleave={() => (dropping = false)}
    ondrop={(e) => {
      dropping = false;
      if (e.dataTransfer?.files.length) {
        e.preventDefault();
        importFiles(e.dataTransfer.files);
      }
    }}
  >
    <header>
      <h2>Bible modules</h2>
      <div class="tabs">
        <button class:on={tab === 'installed'} onclick={() => (tab = 'installed')}>Installed ({app.modules.length})</button>
        <button class:on={tab === 'download'} onclick={() => (tab = 'download')}>Download from MySword</button>
      </div>
      <button class="icon" title="Close" onclick={close}><X size={20} /></button>
    </header>

    {#if tab === 'installed'}
      <div class="actions">
        <button class="btn" onclick={() => fileInput?.click()}><Upload size={16} /> Import module file…</button>
        {#if isTauri}
          <button class="btn ghost" onclick={() => api.openFolder('modules')}><FolderOpen size={16} /> Open modules folder</button>
        {/if}
        <span class="hint">MySword files (.bbl.mybible, .dct.mybible, .cmt.mybible, also .gz / .zip). You can drop files here.</span>
        <input
          bind:this={fileInput}
          type="file"
          multiple
          accept=".mybible,.gz,.zip"
          hidden
          onchange={(e) => {
            const f = (e.currentTarget as HTMLInputElement).files;
            if (f?.length) importFiles(f);
            (e.currentTarget as HTMLInputElement).value = '';
          }}
        />
      </div>
      <div class="list">
        {#each ['bible', 'dictionary', 'commentary'] as kind (kind)}
          {@const mods = app.modules.filter((m) => m.kind === kind)}
          {#if mods.length}
            <h3>{KIND_LABEL[kind as keyof typeof KIND_LABEL]}s</h3>
            {#each mods as m (m.id)}
              <div class="mod" class:bad={!m.readable}>
                <div class="abbr">{m.abbreviation}</div>
                <div class="info">
                  <div class="title">{m.title}</div>
                  <div class="sub">
                    {size(m.size)}
                    {#if m.strong}· Strong’s{/if}
                    {#if m.bundled}· included with the app{/if}
                    {#if !m.readable}· cannot be read (encrypted premium module?){/if}
                  </div>
                  {#if about?.id === m.id}
                    <div class="about">{@html about.html}</div>
                  {/if}
                </div>
                <button class="icon" title="About / copyright" onclick={() => showAbout(m)}><Info size={18} /></button>
                <button class="icon danger" title="Remove" onclick={() => remove(m)}><Trash2 size={18} /></button>
              </div>
            {/each}
          {/if}
        {/each}
      </div>
    {:else}
      <div class="actions">
        <input class="filter" placeholder="Filter: language, title or abbreviation (e.g. German, NET, Strong)" bind:value={filter} />
        <button class="btn ghost" onclick={loadCatalog} title="Reload list"><RefreshCw size={16} /></button>
      </div>
      <div class="list">
        {#if !filter}
          <h3>Recommended</h3>
          {#each RECOMMENDED as r (r.file)}
            {@const have = installed(r.file) && !bundledIds.has(moduleIdOf(r.file).toLowerCase())}
            {@const live = catalog.find((c) => c.file.toLowerCase() === r.file.toLowerCase())}
            <div class="mod">
              <div class="abbr">{r.abbr}</div>
              <div class="info">
                <div class="title">{r.title}</div>
                <div class="sub">{r.why}{live?.size ? ` · ${live.size} MB` : ''}</div>
              </div>
              {#if have}
                <span class="ok"><Check size={16} /> Installed</span>
              {:else}
                <button class="btn" disabled={busy[r.file]} onclick={() => download(r.file, live?.url ?? recommendedUrl(r.file), r.title)}>
                  <Download size={16} />
                  {busy[r.file] ? 'Downloading…' : installed(r.file) ? 'Upgrade' : 'Download'}
                </button>
              {/if}
            </div>
          {/each}
        {/if}
        {#if loadingCatalog}
          <p class="msg">Loading the MySword module list…</p>
        {:else if catalogError}
          <p class="msg err">Could not load the list from mysword.info: {catalogError}</p>
        {/if}
        {#each shown as [group, entries] (group)}
          <h3>{group}</h3>
          {#each entries as c (c.file)}
            <div class="mod">
              <div class="abbr">{c.abbr || '—'}</div>
              <div class="info">
                <div class="title">{c.title}</div>
                <div class="sub">{c.size ? `${c.size} MB · ` : ''}{c.date}</div>
              </div>
              {#if installed(c.file) && !bundledIds.has(moduleIdOf(c.file).toLowerCase())}
                <span class="ok"><Check size={16} /> Installed</span>
              {:else}
                <button class="btn" disabled={busy[c.file]} onclick={() => download(c.file, c.url, c.title)}>
                  <Download size={16} />
                  {busy[c.file] ? 'Downloading…' : installed(c.file) ? 'Upgrade' : 'Download'}
                </button>
              {/if}
            </div>
          {/each}
        {/each}
        <p class="credit">
          Modules are provided by <b>mysword.info</b> and their publishers. Please respect each module’s copyright notice (ⓘ in the
          Installed tab). Download them at home – after that they work offline.
        </p>
      </div>
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.35);
    display: grid;
    place-items: center;
    z-index: 100;
  }
  .dialog {
    width: min(860px, 94vw);
    height: min(760px, 90vh);
    display: flex;
    flex-direction: column;
    background: var(--panel);
    color: var(--text);
    border-radius: 16px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
    overflow: hidden;
  }
  .dialog.dropping {
    outline: 3px dashed var(--accent);
    outline-offset: -8px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 12px 12px 20px;
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }
  h2 {
    margin: 0;
    font-size: 18px;
  }
  .tabs {
    display: flex;
    gap: 4px;
    flex: 1;
  }
  .tabs button {
    border: 0;
    background: none;
    color: var(--muted);
    padding: 8px 12px;
    border-radius: 8px;
    font: inherit;
  }
  .tabs button.on {
    background: var(--active);
    color: var(--accent-strong);
    font-weight: 600;
  }
  .icon {
    width: 38px;
    height: 38px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--text);
    display: grid;
    place-items: center;
    flex: none;
  }
  .icon:hover {
    background: var(--hover);
  }
  .danger {
    color: var(--danger);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 20px;
    flex-wrap: wrap;
  }
  .hint {
    font-size: 12px;
    color: var(--muted);
    flex: 1;
    min-width: 200px;
  }
  .btn {
    height: 38px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 0;
    border-radius: 9px;
    background: var(--accent);
    color: #fff;
    padding: 0 14px;
    font: inherit;
    font-size: 14px;
    flex: none;
  }
  .btn:disabled {
    opacity: 0.6;
  }
  .btn.ghost {
    background: var(--hover);
    color: var(--text);
  }
  .filter {
    flex: 1;
    height: 38px;
    border: 1px solid var(--border);
    border-radius: 9px;
    padding: 0 12px;
    background: var(--input);
    color: var(--text);
    font: inherit;
  }
  .list {
    flex: 1;
    overflow-y: auto;
    padding: 0 20px 20px;
  }
  h3 {
    font-size: 13px;
    color: var(--muted);
    margin: 18px 0 6px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .mod {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 4px;
    border-bottom: 1px solid var(--border);
  }
  .mod.bad {
    opacity: 0.6;
  }
  .abbr {
    width: 84px;
    flex: none;
    font-weight: 700;
    font-size: 13px;
    color: var(--accent-strong);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .info {
    flex: 1;
    min-width: 0;
  }
  .title {
    font-size: 14.5px;
  }
  .sub {
    font-size: 12px;
    color: var(--muted);
  }
  .about {
    margin-top: 8px;
    font-size: 12.5px;
    max-height: 220px;
    overflow: auto;
    background: var(--panel-2);
    border-radius: 8px;
    padding: 8px 12px;
  }
  .ok {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--ok);
    font-size: 13px;
    flex: none;
  }
  .msg {
    color: var(--muted);
  }
  .msg.err {
    color: var(--danger);
  }
  .credit {
    font-size: 12px;
    color: var(--muted);
    margin-top: 18px;
  }
</style>
