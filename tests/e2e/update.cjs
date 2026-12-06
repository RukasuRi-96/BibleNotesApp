// App updates (desktop only). The desktop bridge is imitated: ordinary calls go to the dev
// server, the update commands are answered by the test, so the banner and the Settings
// section can be checked without a real release.
//   node tests/e2e/update.cjs [http://127.0.0.1:1499] [screenshot-dir]

const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const SHOTS = process.argv[3] || '';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
};

/** runs in the page before the app: a stand-in for Tauri's IPC */
function fakeDesktop(opts) {
  const calls = [];
  window.__updateCalls = calls;
  let cb = 1;
  const UPDATE = {
    version: '0.2.9',
    notes: 'Shrink verse blocks',
    date: '2026-12-06T10:00:00Z',
    file: 'BibleNotes_0.2.9_x64-setup.exe',
    sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    size: 3,
    url: 'https://github.com/RukasuRi-96/BibleNotesApp/releases/download/v0.2.9/BibleNotes_0.2.9_x64-setup.exe',
  };
  const ok = async (r) => {
    if (!r.ok) {
      let msg = `${r.status}`;
      try {
        msg = (await r.json()).error || msg;
      } catch {}
      throw msg;
    }
    return r;
  };
  if (opts.auto === false) {
    const raw = localStorage.getItem('biblenotes.prefs.v1');
    const p = raw ? JSON.parse(raw) : {};
    p.autoUpdate = false;
    localStorage.setItem('biblenotes.prefs.v1', JSON.stringify(p));
  }
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
    transformCallback: (f) => {
      const id = cb++;
      window[`_${id}`] = f;
      return id;
    },
    unregisterCallback: () => {},
    convertFileSrc: (p) => p,
    async invoke(cmd, args = {}, options = {}) {
      const h = options.headers || {};
      switch (cmd) {
        case 'api':
          return (await ok(await fetch(`/api/call/${args.cmd}`, { method: 'POST', body: JSON.stringify(args.args || {}) }))).json();
        case 'note_read':
          return (await ok(await fetch(`/api/note?path=${encodeURIComponent(args.path)}`))).arrayBuffer();
        case 'note_write':
          return (await ok(await fetch(`/api/note?path=${h['x-path']}`, { method: 'PUT', body: args }))).json();
        case 'plugin:app|version':
          return '0.2.5';
        case 'update_check':
          calls.push(['check']);
          return { current: '0.2.5', update: UPDATE };
        case 'update_download':
          calls.push(['download', args.info.version, args.installOnExit]);
          await new Promise((r) => setTimeout(r, 300));
          return args.info.version;
        case 'update_set_auto':
          calls.push(['auto', args.installOnExit]);
          return null;
        case 'update_install_now':
          calls.push(['install']);
          return null;
        default:
          return null; // events, window title, clipboard …
      }
    },
  };
}

async function open(browser, opts) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(fakeDesktop, opts);
  await page.goto(BASE);
  await page.waitForSelector('canvas.ink');
  return { page, errors };
}

const calls = (page) => page.evaluate(() => window.__updateCalls.map((c) => c.join(' ')));

(async () => {
  const browser = await chromium.launch();

  // --- automatic (the default): downloaded in the background, offered as Restart now
  {
    const { page, errors } = await open(browser, {});
    await page.click('button[title="Settings"]');
    const sec = page.locator('section', { has: page.locator('h3', { hasText: 'Updates' }) });
    await sec.waitFor();
    check('Settings shows the installed version', (await sec.textContent()).includes('Installed version: 0.2.5'));
    check('automatic updates are on by default', await sec.locator('input[type=checkbox]').isChecked());
    await sec.locator('button', { hasText: 'Check for updates' }).click();
    await page.waitForFunction(() => window.__updateCalls.some((c) => c[0] === 'download'));
    await sec.locator('.status', { hasText: 'ready' }).waitFor();
    check('a new version is downloaded by itself', (await calls(page)).includes('download 0.2.9 true'), (await calls(page)).join(', '));
    check('Settings says it is installed on closing', (await sec.locator('.status').textContent()).includes('installed when you close'));
    if (SHOTS) {
      await sec.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/update-settings.png` });
    }

    // turning automatic off afterwards: the downloaded update is no longer installed on closing
    await sec.locator('input[type=checkbox]').click();
    await page.waitForFunction(() => window.__updateCalls.some((c) => c[0] === 'auto'));
    check('switching off is passed on', (await calls(page)).includes('auto false'));
    await sec.locator('input[type=checkbox]').click();

    await page.click('.dialog button[title="Close"]');
    const banner = page.locator('.updatebox');
    await banner.waitFor();
    check('the notice says the update is ready', (await banner.textContent()).includes('0.2.9 is ready'), await banner.textContent());
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/update-banner.png` });
    await banner.locator('button', { hasText: 'Restart now' }).click();
    await page.waitForFunction(() => window.__updateCalls.some((c) => c[0] === 'install'));
    check('Restart now installs', (await calls(page)).includes('install'));
    check('no page errors', !errors.length, errors.join(' | '));
    await page.close();
  }

  // --- automatic off: only offered; Update now downloads and installs
  {
    const { page, errors } = await open(browser, { auto: false });
    await page.click('button[title="Settings"]');
    const sec = page.locator('section', { has: page.locator('h3', { hasText: 'Updates' }) });
    check('the switch remembers off', !(await sec.locator('input[type=checkbox]').isChecked()));
    await sec.locator('button', { hasText: 'Check for updates' }).click();
    await sec.locator('.status', { hasText: 'available' }).waitFor();
    check('nothing is downloaded by itself', !(await calls(page)).some((c) => c.startsWith('download')), (await calls(page)).join(', '));
    await page.click('.dialog button[title="Close"]');
    const banner = page.locator('.updatebox');
    await banner.waitFor();
    check('the notice offers the update', (await banner.textContent()).includes('0.2.9 is available'));
    await banner.locator('button[title="Later"]').click();
    check('Later puts the notice away', (await page.locator('.updatebox').count()) === 0);

    await page.click('button[title="Settings"]');
    await sec.locator('button', { hasText: 'Install 0.2.9' }).click();
    await page.waitForFunction(() => window.__updateCalls.some((c) => c[0] === 'install'));
    const c = await calls(page);
    check('Install downloads, then installs', c.includes('download 0.2.9 false') && c.indexOf('install') > c.indexOf('download 0.2.9 false'), c.join(', '));
    check('no page errors', !errors.length, errors.join(' | '));
    await page.close();
  }

  // --- the browser version has no updates
  {
    const page = await browser.newPage();
    await page.goto(BASE);
    await page.waitForSelector('canvas.ink');
    await page.click('button[title="Settings"]');
    await page.locator('h3', { hasText: 'Appearance' }).waitFor();
    check('no Updates section outside the desktop app', (await page.locator('h3', { hasText: 'Updates' }).count()) === 0);
    await page.close();
  }

  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
