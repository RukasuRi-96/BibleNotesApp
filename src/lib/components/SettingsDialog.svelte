<script lang="ts">
  import { X, FolderOpen, Check } from '@lucide/svelte';
  import { api, errorText, isTauri } from '../backend';
  import { app, prefs, toast, type OnlineVersion } from '../state.svelte';
  import { onlineChapter, youversionVersions, type YvVersion } from '../bible/online';
  import { bibleSources, setEsvAvailable } from '../bible/source';
  import { compareList, toggleCompare } from './CompareVersions.svelte';
  import { library, refreshLibrary, restoreSession, flushSave } from '../notes/session.svelte';
  import type { Settings } from '../types';
  import { autoUpdateChanged, checkForUpdate, restartAndInstall, updater } from '../updater.svelte';

  let s: Settings = $state({ notesRoot: '', esvApiKey: '', youversionAppKey: '' });
  let loaded = $state(false);
  let esvStatus = $state('');
  let yvStatus = $state('');
  let yvList: YvVersion[] = $state([]);
  let yvLangs = $state('de, en');

  $effect(() => {
    api.settings().then((v) => {
      s = v;
      loaded = true;
    });
  });

  async function save(next: Settings) {
    try {
      await api.saveSettings(next);
      s = next;
      setEsvAvailable(!!next.esvApiKey.trim());
      return true;
    } catch (e) {
      toast(errorText(e), 'error');
      return false;
    }
  }

  async function changeFolder() {
    const dir = await api.pickFolder();
    if (!dir) return;
    await flushSave();
    if (await save({ ...s, notesRoot: dir })) {
      await api.watchNotes().catch(() => {});
      await refreshLibrary();
      await restoreSession();
      toast('Notes folder changed');
    }
  }

  async function resetFolder() {
    await flushSave();
    if (await save({ ...s, notesRoot: '' })) {
      await api.watchNotes().catch(() => {});
      await refreshLibrary();
      await restoreSession();
    }
  }

  async function saveEsv() {
    esvStatus = 'Checking…';
    if (!(await save({ ...s }))) return;
    if (!s.esvApiKey.trim()) {
      esvStatus = 'ESV removed.';
      return;
    }
    try {
      const v = await onlineChapter('online:esv', 43, 3);
      esvStatus = v.length ? '✓ Works. “ESV” is now available in the Bible version lists.' : 'The key was accepted but no text came back.';
    } catch (e) {
      esvStatus = errorText(e);
    }
  }

  async function findYv() {
    yvStatus = 'Loading…';
    if (!(await save({ ...s }))) return;
    try {
      const langs = yvLangs.split(/[,\s]+/).filter(Boolean);
      yvList = await youversionVersions(langs.length ? langs : ['en']);
      yvStatus = yvList.length ? '' : 'No versions are available for this key and language.';
    } catch (e) {
      yvStatus = errorText(e);
    }
  }

  function hasYv(v: YvVersion) {
    return prefs.onlineVersions.some((o) => o.id === `online:yv:${v.id}`);
  }

  function toggleYv(v: YvVersion) {
    const id = `online:yv:${v.id}`;
    const i = prefs.onlineVersions.findIndex((o) => o.id === id);
    if (i >= 0) prefs.onlineVersions.splice(i, 1);
    else {
      const ov: OnlineVersion = { id, abbreviation: v.abbreviation, title: `${v.title} (online, YouVersion)`, language: v.language_tag };
      prefs.onlineVersions.push(ov);
    }
  }

  function close() {
    app.showSettings = false;
  }
</script>

<div class="backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && close()}>
  <div class="dialog" role="dialog" tabindex="-1" aria-modal="true" aria-label="Settings">
    <header>
      <h2>Settings</h2>
      <button class="icon" title="Close" onclick={close}><X size={20} /></button>
    </header>
    <div class="body">
      <section>
        <h3>Pen & touch</h3>
        <label class="row"><input type="checkbox" bind:checked={prefs.fingerDraws} /> Draw with finger (otherwise one finger scrolls, two fingers zoom)</label>
        <label class="row">
          Pen side button:
          <select bind:value={prefs.barrelButton}>
            <option value="lasso">Select (lasso)</option>
            <option value="eraser">Erase</option>
            <option value="none">Nothing</option>
          </select>
        </label>
        <label class="row">
          Ink smoothing:
          <select bind:value={prefs.inkSmoothing}>
            <option value={0}>Off – exactly what the pen sends</option>
            <option value={1}>Light (recommended)</option>
            <option value={2}>Strong – calmer lines, slightly more lag</option>
          </select>
        </label>
        <p class="hint">The eraser on the top of the Surface Pen always erases.</p>
      </section>

      <section>
        <h3>Layout</h3>
        <label class="row">
          Bible panel:
          <select bind:value={prefs.biblePosition}>
            <option value="left">Left side</option>
            <option value="right">Right side</option>
          </select>
        </label>
      </section>

      <section>
        <h3>Verses in notes</h3>
        <label class="row">
          <input type="checkbox" bind:checked={prefs.verseLines} /> One verse per line (each verse starts on a new line)
        </label>
        <p class="hint">For verses you add from now on. Each verse block on the page has its own button to switch.</p>
      </section>

      <section class="compare-set">
        <h3>Compare versions</h3>
        <p class="hint">Tap a verse, then <b>Compare</b>, to see it in these versions. You can also change them in the pop-out.</p>
        {#each bibleSources() as s (s.id)}
          <label class="row">
            <input type="checkbox" checked={compareList().includes(s.id)} onchange={() => toggleCompare(s.id)} />
            <b>{s.abbreviation}</b> – {s.title}{s.online ? ' (online)' : ''}
          </label>
        {/each}
      </section>

      <section>
        <h3>Appearance</h3>
        <label class="row">
          Theme:
          <select bind:value={prefs.theme}>
            <option value="system">Same as Windows</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </section>

      <section>
        <h3>Notes folder</h3>
        <p class="path">{library.root}</p>
        <div class="row">
          {#if isTauri}
            <button class="btn" onclick={changeFolder}><FolderOpen size={16} /> Change…</button>
            <button class="btn ghost" onclick={() => api.openFolder('notes')}>Open in Explorer</button>
          {:else}
            <button class="btn" onclick={changeFolder}>Change…</button>
          {/if}
          {#if s.notesRoot}<button class="btn ghost" onclick={resetFolder}>Use default</button>{/if}
        </div>
        <p class="hint">
          Each note is one small <code>.bnote</code> file. A folder inside your <b>Nextcloud</b> (or OneDrive) sync folder keeps notes
          backed up and on your other devices. The app notices when a note arrives or changes on another device and refreshes it.
          If the same note was edited in two places, <b>both versions are kept</b> – nothing is overwritten. Deleted notes are kept on
          this device in “Deleted notes”, outside the synced folder.
        </p>
      </section>

      <section>
        <h3>Online Bibles (need internet)</h3>
        <p class="hint">
          Copyrighted translations can be read through their official services with your own free key. Downloaded MySword modules work
          offline and are usually the better choice in church.
        </p>
        <h4>ESV – English Standard Version</h4>
        <p class="hint">Create a free key at <b>api.esv.org</b> (sign in → “Create an API application”, non-commercial use).</p>
        <div class="row">
          <input type="password" placeholder="ESV API key" bind:value={s.esvApiKey} disabled={!loaded} autocomplete="off" />
          <button class="btn" onclick={saveEsv} disabled={!loaded}>Save & test</button>
        </div>
        {#if esvStatus}<p class="status">{esvStatus}</p>{/if}

        <h4>YouVersion (bible.com) – e.g. Hoffnung für alle</h4>
        <p class="hint">
          Register an app at <b>platform.youversion.com</b> to get an app key. Each Bible version has its own licence: versions such as
          <i>Hoffnung für alle</i> appear below only if YouVersion has licensed them for your key.
        </p>
        <div class="row">
          <input type="password" placeholder="YouVersion app key" bind:value={s.youversionAppKey} disabled={!loaded} autocomplete="off" />
          <input class="short" placeholder="Languages" bind:value={yvLangs} title="Language codes, e.g. de, en" />
          <button class="btn" onclick={findYv} disabled={!loaded}>Find versions</button>
        </div>
        {#if yvStatus}<p class="status">{yvStatus}</p>{/if}
        {#if yvList.length}
          <div class="yv">
            {#each yvList as v (v.id)}
              <button class:on={hasYv(v)} onclick={() => toggleYv(v)}>
                {#if hasYv(v)}<Check size={14} />{/if}
                <b>{v.abbreviation}</b> {v.title} <small>{v.language_tag}</small>
              </button>
            {/each}
          </div>
        {/if}
        {#if prefs.onlineVersions.length}
          <p class="hint">Added: {prefs.onlineVersions.map((v) => v.abbreviation).join(', ')}</p>
        {/if}
      </section>

      {#if isTauri}
        <section>
          <h3>Updates</h3>
          <label class="row">
            <input type="checkbox" bind:checked={prefs.autoUpdate} onchange={autoUpdateChanged} />
            Install updates automatically (downloaded in the background, installed when you close the app)
          </label>
          <div class="row">
            <button class="btn ghost" onclick={() => checkForUpdate(true)} disabled={updater.checking || updater.downloading}>Check for updates</button>
            {#if updater.ready || (updater.available && !updater.downloading)}
              <button class="btn" onclick={() => restartAndInstall()}>
                {updater.ready ? 'Restart and install' : `Install ${updater.available?.version}`}
              </button>
            {/if}
          </div>
          {#if updater.status}<p class="status">{updater.status}</p>{/if}
          <p class="hint">
            Installed version: {updater.current || '…'}. New versions come from the project’s GitHub page. Each download is checked
            before it is installed. Your notes and settings are kept.
          </p>
        </section>
      {/if}

      <section>
        <h3>About</h3>
        <p class="hint">
          Bible Notes {updater.current || ''} · Included texts: King James Version (public domain), Berean Standard Bible (public domain), Schlachter 1951 (free
          for non-commercial use), Strong’s Hebrew & Greek dictionaries (public domain). Module format: MySword (mysword.info).
        </p>
      </section>
    </div>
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
    width: min(720px, 94vw);
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    background: var(--panel);
    color: var(--text);
    border-radius: 16px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    padding: 12px 12px 12px 20px;
    border-bottom: 1px solid var(--border);
  }
  h2 {
    margin: 0;
    font-size: 18px;
    flex: 1;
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
  }
  .body {
    overflow-y: auto;
    padding: 4px 20px 24px;
  }
  section {
    border-bottom: 1px solid var(--border);
    padding: 12px 0;
  }
  section:last-child {
    border: 0;
  }
  h3 {
    margin: 4px 0 8px;
    font-size: 15px;
  }
  h4 {
    margin: 14px 0 4px;
    font-size: 14px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 6px 0;
    flex-wrap: wrap;
    font-size: 14px;
  }
  .row input[type='password'],
  .row input.short {
    flex: 1;
    min-width: 180px;
    height: 36px;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 0 10px;
    background: var(--input);
    color: var(--text);
    font: inherit;
  }
  .row input.short {
    flex: 0 0 110px;
    min-width: 0;
  }
  select {
    height: 34px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--input);
    color: var(--text);
    font: inherit;
  }
  .btn {
    height: 36px;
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
  }
  .btn.ghost {
    background: var(--hover);
    color: var(--text);
  }
  .hint {
    font-size: 12.5px;
    color: var(--muted);
    line-height: 1.5;
    margin: 4px 0;
  }
  .path {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 12.5px;
    background: var(--panel-2);
    padding: 6px 10px;
    border-radius: 6px;
    word-break: break-all;
  }
  .status {
    font-size: 13px;
    margin: 4px 0;
  }
  .yv {
    display: flex;
    flex-direction: column;
    max-height: 220px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  .yv button {
    display: flex;
    gap: 6px;
    align-items: center;
    text-align: left;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: none;
    color: var(--text);
    padding: 8px 10px;
    font-size: 13px;
  }
  .yv button.on {
    background: var(--active);
  }
  .yv small {
    color: var(--muted);
  }
</style>
