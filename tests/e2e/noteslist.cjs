// "My notes" is in date order: the date in a note's title (or when it was made), newest first.
// Writing on an older note later must not move it to the top.
//   node tests/e2e/noteslist.cjs [http://127.0.0.1:1499] [screenshot-dir]

const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const SHOTS = process.argv[3] || '';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
};

const TITLES = ['Order test, Sunday 6 December 2026', 'Order test, Sunday 20 December 2026', 'Order test, Sunday 13 December 2026'];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const call = (cmd, args = {}) => page.evaluate(async ([c, a]) => (await fetch(`/api/call/${c}`, { method: 'POST', body: JSON.stringify(a) })).json(), [cmd, args]);

  await page.goto(BASE);
  await page.waitForSelector('canvas.ink');
  for (const e of (await call('notes_list')).entries) {
    if (!e.isDir && e.name.startsWith('Order test')) await call('note_delete', { path: e.path });
  }
  await page.reload();
  await page.waitForSelector('canvas.ink');
  await page.click('button[title^="Pen –"] >> nth=0');
  const vp = await page.locator('.viewport').boundingBox();
  const scribble = async (n) => {
    await page.mouse.move(vp.x + 300 + n * 20, vp.y + 300);
    await page.mouse.down();
    await page.mouse.move(vp.x + 360 + n * 20, vp.y + 320, { steps: 4 });
    await page.mouse.up();
  };

  // three notes, made in the order 6, 20, 13 December
  for (const [i, title] of TITLES.entries()) {
    await page.keyboard.press('Control+n');
    await page.waitForTimeout(600);
    await page.locator('.titlebox input').fill(title);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await scribble(i);
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(500);
  }

  // write on the oldest one again: it becomes the most recently changed note
  await page.click('[data-notes-toggle]');
  await page.click(`.sidebar .row .main[data-path="${TITLES[0]}.bnote"]`);
  await page.waitForTimeout(500);
  await scribble(5);
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(700);

  await page.click('[data-notes-toggle]');
  await page.waitForSelector('.drawer .sidebar');
  await page.waitForTimeout(300);
  const order = await page.locator('.sidebar .row:not(.dir) .main').evaluateAll((els) => els.map((e) => e.dataset.path));
  const at = TITLES.map((t) => order.indexOf(`${t}.bnote`));
  check('the notes are in the list', at.every((i) => i >= 0), at.join(','));
  check('20 → 13 → 6 December, although 6 December was changed last', at[1] < at[2] && at[2] < at[0], at.join(','));

  const entries = (await call('notes_list')).entries;
  const byPath = Object.fromEntries(entries.map((e) => [e.path, e]));
  const six = byPath[`${TITLES[0]}.bnote`];
  check('6 December really is the most recently changed', entries.filter((e) => !e.isDir).every((e) => e.modified <= six.modified));
  const top = order.filter((p) => !p.includes('/')).map((p) => byPath[p].date);
  check('the whole list is newest date first', top.every((d, i) => i === 0 || top[i - 1] >= d), `${top.length} notes`);

  const shown = (await page.locator(`.sidebar .row .main[data-path="${TITLES[1]}.bnote"] .date`).textContent()).trim();
  check('the list shows the note’s own date', /20/.test(shown) && /Dec/.test(shown), shown);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/notes-list.png`, clip: { x: 0, y: 0, width: 900, height: 900 } });

  // searching keeps the same order
  await page.fill('.sidebar input[placeholder="Find a note"]', 'Order test');
  await page.waitForTimeout(200);
  const found = await page.locator('.sidebar .row:not(.dir) .main').evaluateAll((els) => els.map((e) => e.dataset.path));
  check('search results are in date order too', found.join('|') === [TITLES[1], TITLES[2], TITLES[0]].map((t) => `${t}.bnote`).join('|'), found.join(' | '));

  check('no page errors', !errors.length, errors.join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})();
