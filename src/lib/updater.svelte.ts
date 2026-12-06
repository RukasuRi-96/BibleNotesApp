// App updates from the project's GitHub Releases (see crates/core/src/update.rs).
//
// The app looks for a newer version shortly after it starts and then every few hours. With
// "Install updates automatically" on, a new version is downloaded in the background, checked,
// and installed when the app is closed (or right away with "Restart now"). Off, the app only
// offers the update. Nothing happens without internet; failed automatic checks stay quiet.

import { isTauri, errorText } from './backend';
import { prefs } from './state.svelte';
import { flushSave } from './notes/session.svelte';

export interface UpdateInfo {
  version: string;
  notes: string;
  date: string;
  file: string;
  sha256: string;
  size: number;
  url: string;
}

export const updater = $state({
  /** the installed version */
  current: '',
  checking: false,
  /** a newer version that was found */
  available: null as UpdateInfo | null,
  downloading: false,
  /** version downloaded, checked and ready to install */
  ready: '',
  /** the update banner was put away for now */
  dismissed: false,
  status: '',
});

const FIRST_CHECK_MS = 20_000;
const EVERY_MS = 6 * 60 * 60 * 1000;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

let started = false;

/** Start the regular checks (desktop app only). */
export function startUpdater() {
  if (!isTauri || started) return;
  started = true;
  import('@tauri-apps/api/app')
    .then((m) => m.getVersion())
    .then((v) => (updater.current = v))
    .catch(() => {});
  setTimeout(() => void checkForUpdate(false), FIRST_CHECK_MS);
  setInterval(() => void checkForUpdate(false), EVERY_MS);
}

/** Look for a newer version. `manual`: started from Settings, so say what happened. */
export async function checkForUpdate(manual: boolean) {
  if (!isTauri || updater.checking || updater.downloading) return;
  updater.checking = true;
  if (manual) updater.status = 'Checking…';
  try {
    const r = await invoke<{ current: string; update: UpdateInfo | null }>('update_check');
    updater.current = r.current;
    if (!r.update) {
      if (manual) updater.status = `You have the newest version (${r.current}).`;
      return;
    }
    const isNew = r.update.version !== updater.available?.version;
    updater.available = r.update;
    if (isNew) updater.dismissed = false;
    if (updater.ready === r.update.version) {
      if (manual) updater.status = `Version ${r.update.version} is ready to install.`;
      return;
    }
    if (prefs.autoUpdate) await download(false);
    else if (manual) updater.status = `Version ${r.update.version} is available.`;
  } catch (e) {
    if (manual) updater.status = `Could not check for updates: ${errorText(e)}`;
  } finally {
    updater.checking = false;
  }
}

async function download(installNow: boolean) {
  const info = updater.available;
  if (!info || updater.downloading) return;
  updater.downloading = true;
  updater.status = `Downloading version ${info.version}…`;
  try {
    updater.ready = await invoke<string>('update_download', { info, installOnExit: prefs.autoUpdate });
    updater.status = prefs.autoUpdate
      ? `Version ${info.version} is ready. It is installed when you close Bible Notes.`
      : `Version ${info.version} is ready to install.`;
    if (installNow) await restartAndInstall();
  } catch (e) {
    updater.status = `The update could not be downloaded: ${errorText(e)}`;
  } finally {
    updater.downloading = false;
  }
}

/** Save the notes, install the update and start the new version. */
export async function restartAndInstall() {
  if (!updater.ready) return download(true);
  try {
    await flushSave();
    updater.status = 'Installing…';
    await invoke('update_install_now');
  } catch (e) {
    updater.ready = '';
    updater.status = `The update could not be installed: ${errorText(e)}`;
  }
}

/** The "Install updates automatically" switch was changed. */
export function autoUpdateChanged() {
  if (!isTauri) return;
  if (updater.ready) void invoke('update_set_auto', { installOnExit: prefs.autoUpdate }).catch(() => {});
  else if (prefs.autoUpdate && updater.available) void download(false);
}
