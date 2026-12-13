// Sync safety (Nextcloud / OneDrive folder): the "other device" is simulated by writing the
// note file directly through the dev server, exactly as a sync client replaces a file.
//   node tests/e2e/sync.cjs [http://127.0.0.1:1499] [devserver-data-dir]

const { chromium } = require('playwright');
const { placeVerse } = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const DATA = process.argv[3] || null;
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
};

async function pen(cdp, pts) {
  const ev = (type, [x, y], b) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: b, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen', force: 0.5 });
  await ev('mousePressed', pts[0], 1);
  for (const p of pts.slice(1)) await ev('mouseMoved', p, 1);
  await ev('mouseReleased', pts[pts.length - 1], 0);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await page.context().newCDPSession(page);
  const call = (cmd, args = {}) => page.evaluate(async ([c, a]) => (await fetch(`/api/call/${c}`, { method: 'POST', body: JSON.stringify(a) })).json(), [cmd, args]);
  const read = (p) => page.evaluate(async (p) => Array.from(new Uint8Array(await (await fetch(`/api/note?path=${encodeURIComponent(p)}`)).arrayBuffer())), p);
  const write = (p, bytes) => page.evaluate(async ([p, b]) => (await fetch(`/api/note?path=${encodeURIComponent(p)}`, { method: 'PUT', body: new Uint8Array(b) })).json(), [p, bytes]);

  await page.goto(BASE);
  await page.waitForSelector('.v[data-v="1"]');
  // notes left over from an earlier run would take the names used below
  for (const e of (await call('notes_list')).entries) {
    if (!e.isDir && e.name.startsWith('Sync ')) await call('note_delete', { path: e.path });
  }
  await page.reload();
  await page.waitForSelector('.v[data-v="1"]');

  // a note with a verse block = "the version from the other device"
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(700);
  await page.locator('.titlebox input').fill('Sync other device');
  await page.keyboard.press('Enter');
  await page.fill('input[aria-label="Go to reference"]', 'Psalm 23:1');
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  await page.click('button:has-text("Insert into note")');
  await placeVerse(page);
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(800);
  const otherBytes = await read('Sync other device.bnote');

  // the note we work on
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(700);
  await page.locator('.titlebox input').fill('Sync test');
  await page.keyboard.press('Enter');
  await page.click('button[title^="Pen –"] >> nth=0');
  const vp = await page.locator('.viewport').boundingBox();
  await pen(cdp, Array.from({ length: 20 }, (_, i) => [vp.x + 100 + i * 8, vp.y + 120]));
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(800);
  check('note saved', (await page.locator('.titlebox .meta').textContent()).includes('Saved'));

  // 1) another device changes the note while it is open here (no local edits) -> reload
  await write('Sync test.bnote', otherBytes);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(1500);
  check('note changed on another device is reloaded', (await page.locator('.item-text.verse').count()) === 1);
  check('the user is told', (await page.locator('.toast').allTextContents()).some((t) => t.includes('another device')));

  // 2) edited here AND on another device -> both versions are kept, nothing overwritten
  await page.click('button[title^="Pen –"] >> nth=0');
  await pen(cdp, Array.from({ length: 20 }, (_, i) => [vp.x + 100 + i * 8, vp.y + 300]));
  const externalVersion = await read('Sync other device.bnote');
  await write('Sync test.bnote', externalVersion.slice()); // the other device saves again
  await page.waitForTimeout(500);
  // force a fresh "outside" stat by rewriting with a different file
  const otherDevice2 = (await read('Sync test.bnote')).slice();
  await page.waitForTimeout(3500); // autosave after the pen rests
  const list = await call('notes_list');
  const names = list.entries.map((e) => e.name);
  const copy = names.find((n) => n.startsWith('Sync test (edited on this device'));
  check('local edits are saved as a separate copy', !!copy, copy || JSON.stringify(names.filter((n) => n.startsWith('Sync'))));
  const after = await read('Sync test.bnote');
  check('the other device’s version is not overwritten', Buffer.from(after).equals(Buffer.from(otherDevice2)));
  check('the app continues in the copy', (await page.locator('.titlebox input').inputValue()).startsWith('Sync test (edited on this device'));

  // 3) deleted notes are kept outside the synced notes folder
  await page.click('[data-notes-toggle]');
  const row = page.locator('.sidebar .row', { hasText: 'Sync other device' }).first();
  await row.hover();
  await row.locator('.more').click();
  page.once('dialog', (d) => d.accept());
  await page.click('.rowmenu button:has-text("Delete")');
  await page.waitForTimeout(800);
  const root = list.root;
  check('no ".trash" folder inside the notes folder', !fs.existsSync(path.join(root, '.trash')) || fs.readdirSync(path.join(root, '.trash')).every((n) => !n.includes('Sync other device')));
  if (DATA) {
    const del = path.join(DATA, 'config', 'Deleted notes');
    check('deleted note kept in "Deleted notes" on this device', fs.existsSync(del) && fs.readdirSync(del).some((n) => n.endsWith('-Sync other device.bnote')));
  }
  // temporary save files never stay behind
  check('no temporary files left in the notes folder', fs.readdirSync(root).every((n) => !n.endsWith('.part') && !n.endsWith('.saving')));

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
