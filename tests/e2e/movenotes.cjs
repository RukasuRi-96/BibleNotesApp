// Moving notes and folders into other folders: "Move to…" in a row's menu, or dragging a row
// onto a folder. The open note keeps saving to its new place.
//   node tests/e2e/movenotes.cjs [http://127.0.0.1:1499] [screenshot-dir]

const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const SHOTS = process.argv[3] || '';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const call = (cmd, args = {}) => page.evaluate(async ([c, a]) => (await fetch(`/api/call/${c}`, { method: 'POST', body: JSON.stringify(a) })).json(), [cmd, args]);
  const paths = async () => (await call('notes_list')).entries.map((e) => e.path);
  const has = async (p) => (await paths()).includes(p);

  await page.goto(BASE);
  await page.waitForSelector('canvas.ink');
  for (const e of (await call('notes_list')).entries) {
    if ((e.isDir && !e.path.includes('/') && /^Move [AB]$/.test(e.name)) || (!e.isDir && !e.path.includes('/') && e.name.startsWith('Move test'))) {
      await call('note_delete', { path: e.path });
    }
  }
  await call('note_mkdir', { path: 'Move A' });
  await call('note_mkdir', { path: 'Move B/Inner' });
  await page.reload();
  await page.waitForSelector('canvas.ink');
  await page.click('button[title^="Pen –"] >> nth=0');
  const vp = await page.locator('.viewport').boundingBox();
  const scribble = async (n) => {
    await page.mouse.move(vp.x + 300 + n * 25, vp.y + 300);
    await page.mouse.down();
    await page.mouse.move(vp.x + 360 + n * 25, vp.y + 330, { steps: 4 });
    await page.mouse.up();
  };
  const newNote = async (title, n) => {
    if (await page.locator('.drawer .sidebar').count()) await page.click('.sidebar header button[title="Close"]');
    await page.keyboard.press('Control+n');
    await page.waitForTimeout(600);
    await page.locator('.titlebox input').fill(title);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await scribble(n);
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(500);
  };
  await newNote('Move test two', 0);
  await newNote('Move test one', 1); // stays open

  const openList = async () => {
    if (!(await page.locator('.drawer .sidebar').count())) await page.click('[data-notes-toggle]');
    await page.waitForSelector('.drawer .sidebar');
  };
  const closeList = async () => {
    if (await page.locator('.drawer .sidebar').count()) await page.click('.sidebar header button[title="Close"]');
    await page.waitForTimeout(200);
  };
  const row = (path) => page.locator(`.sidebar .row[data-row="${path}"]`);
  const moveVia = async (path, folder) => {
    await openList();
    await row(path).locator('.more').click();
    await page.click('.rowmenu button:has-text("Move to")');
    await page.waitForSelector('.rowmenu.moveto');
    await page.click(`.rowmenu.moveto button[data-folder="${folder}"]`);
    await page.waitForTimeout(400);
  };

  // ---------------------------------------------------------- "Move to…" lists the folders
  await openList();
  await row('Move test two.bnote').locator('.more').click();
  check('the row menu has "Move to…"', (await page.locator('.rowmenu button:has-text("Move to")').count()) === 1);
  await page.click('.rowmenu button:has-text("Move to")');
  await page.waitForSelector('.rowmenu.moveto');
  const choices = await page.locator('.rowmenu.moveto button').evaluateAll((bs) => bs.map((b) => ({ f: b.dataset.folder, off: b.disabled })));
  const fs = choices.map((c) => c.f);
  check('it lists the top level and every folder', ['', 'Move A', 'Move B', 'Move B/Inner'].every((f) => fs.includes(f)), fs.slice(0, 8).join(' | '));
  check('where the note is now cannot be chosen', choices.find((c) => c.f === '').off === true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/move-to.png`, clip: { x: 520, y: 0, width: 400, height: 700 } });
  await page.click('.rowmenu.moveto button[data-folder="Move A"]');
  await page.waitForTimeout(400);
  check('the note moves into the folder', (await has('Move A/Move test two.bnote')) && !(await has('Move test two.bnote')));
  check('the list shows it in the folder', (await row('Move A/Move test two.bnote').count()) === 1);
  check('a message says where it went', /Moved “Move test two” to “Move A”/.test(await page.locator('.toast').last().textContent()));

  // ---------------------------------------------------------- the open note keeps working
  await moveVia('Move test one.bnote', 'Move B/Inner');
  check('the open note moves', (await has('Move B/Inner/Move test one.bnote')) && !(await has('Move test one.bnote')));
  check('it stays open with the same title', (await page.locator('.titlebox input').inputValue()) === 'Move test one');
  await closeList();
  await scribble(3);
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(700);
  const after = (await call('notes_list')).entries.find((e) => e.path === 'Move B/Inner/Move test one.bnote');
  check('writing on it saves to its new place', !!after && Date.now() - after.modified < 5000);
  check('no copy is left at the old place', !(await has('Move test one.bnote')));

  // ---------------------------------------------------------- a name already taken gets a number
  await newNote('Move test two', 4); // a second "Move test two", open, at the top level
  await moveVia('Move test two.bnote', 'Move A');
  check('a name already in the folder gets a number', (await has('Move A/Move test two (2).bnote')) && (await has('Move A/Move test two.bnote')));
  check('the open note shows its new name', (await page.locator('.titlebox input').inputValue()) === 'Move test two (2)');

  // ---------------------------------------------------------- folders move with everything in them
  await openList();
  await row('Move A').locator('.more').click();
  await page.click('.rowmenu button:has-text("Move to")');
  const forFolder = await page.locator('.rowmenu.moveto button').evaluateAll((bs) => bs.map((b) => b.dataset.folder));
  check('a folder cannot be moved into itself', !forFolder.includes('Move A') && forFolder.includes('Move B'), forFolder.slice(0, 6).join(' | '));
  await page.keyboard.press('Escape');
  await page.click('.sidebar h2');
  await moveVia('Move B', 'Move A');
  check('a folder moves with its notes', await has('Move A/Move B/Inner/Move test one.bnote'));

  // ---------------------------------------------------------- dragging a note onto a folder
  await openList();
  await page.dragAndDrop('.sidebar .row[data-row="Move A/Move test two.bnote"] .main', '.sidebar .row[data-row="Move A/Move B"] .main');
  await page.waitForTimeout(500);
  check('dragging a note onto a folder moves it there', await has('Move A/Move B/Move test two.bnote'));
  // dropping on a note puts it next to that note
  const topNote = (await call('notes_list')).entries.find((e) => !e.isDir && !e.path.includes('/'));
  await page.dragAndDrop('.sidebar .row[data-row="Move A/Move B/Move test two.bnote"] .main', `.sidebar .row[data-row="${topNote.path}"] .main`);
  await page.waitForTimeout(500);
  check('dragging onto a top-level note moves it to the top level', await has('Move test two.bnote'));
  check('no page errors', !errors.length, errors.join(' | '));

  // tidy up
  for (const p of ['Move A', 'Move test two.bnote']) await call('note_delete', { path: p });
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})();
