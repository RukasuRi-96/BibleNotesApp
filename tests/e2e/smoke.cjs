// End-to-end smoke test: drives the real UI in Chromium against the dev server
// (crates/devserver), using genuine pen events (pointerType "pen" with pressure).
//
//   npm run build
//   cargo run -p biblenotes-devserver -- --data /tmp/bn-e2e --port 1499 --static dist
//   node tests/e2e/smoke.cjs [http://127.0.0.1:1499] [screenshot-dir]
//
// Exits with code 1 if a check fails.

const { chromium } = require('playwright');
const { placeVerse } = require('./helpers.cjs');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const SHOTS = process.argv[3] || null;
let failures = 0;

function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
}

async function pen(cdp, type, x, y, force = 0.5, buttons = 1) {
  await cdp.send('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    button: type === 'mouseMoved' && buttons === 0 ? 'none' : 'left',
    buttons,
    clickCount: type === 'mouseMoved' ? 0 : 1,
    pointerType: 'pen',
    force,
  });
}

async function penStroke(cdp, points) {
  const [x0, y0] = points[0];
  await pen(cdp, 'mouseMoved', x0, y0, 0, 0);
  await pen(cdp, 'mousePressed', x0, y0, 0.3);
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i];
    await pen(cdp, 'mouseMoved', x, y, 0.3 + 0.5 * Math.sin((i / points.length) * Math.PI));
  }
  const [x1, y1] = points[points.length - 1];
  await pen(cdp, 'mouseReleased', x1, y1, 0, 0);
}

function wave(x, y, w, n = 40) {
  return Array.from({ length: n }, (_, i) => [x + (w * i) / n, y + Math.sin(i / 3) * 12]);
}

async function strokeCount(page) {
  // number of strokes in the saved file is checked separately; here count non-empty canvas pixels
  // (the pen ink layer plus the highlighter layer underneath it)
  return page.evaluate(() => {
    let n = 0;
    for (const c of [document.querySelectorAll('canvas.ink')[0], document.querySelector('canvas.hl-ink')]) {
      if (!c || c.style.display === 'none') continue;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < d.length; i += 4 * 7) if (d[i] > 0) n++;
    }
    return n;
  });
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const cdp = await page.context().newCDPSession(page);

  await page.goto(BASE);
  await page.waitForSelector('.v[data-v="1"]', { timeout: 15000 });
  check('Bible text loads', true);
  const panes = await page.locator('.pane').count();
  check('two parallel Bible panes by default', panes >= 2, `${panes} panes`);
  // start from a fresh note so earlier runs do not matter
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(800);

  // ---------------------------------------------------------- pen drawing
  await page.click('button[title^="Pen –"] >> nth=0');
  const vp = await page.locator('.viewport').boundingBox();
  const ox = vp.x + 60,
    oy = vp.y + 80;
  const before = await strokeCount(page);
  await penStroke(cdp, wave(ox, oy, 300));
  await penStroke(cdp, wave(ox, oy + 50, 260));
  await page.waitForTimeout(100);
  const afterPen = await strokeCount(page);
  check('pen strokes are drawn', afterPen > before + 50, `${before} -> ${afterPen} ink pixels`);

  // highlighter
  await page.click('button[title^="Highlighter –"] >> nth=0');
  await penStroke(cdp, [[ox, oy + 120], [ox + 280, oy + 120]]);
  await page.waitForTimeout(100);
  const afterHl = await strokeCount(page);
  check('highlighter draws', afterHl > afterPen, `${afterHl}`);

  // undo / redo
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  const afterUndo = await strokeCount(page);
  check('undo removes the highlight', afterUndo < afterHl, `${afterHl} -> ${afterUndo}`);
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(100);
  check('redo restores it', (await strokeCount(page)) === afterHl);

  // eraser tool
  await page.click('button[title^="Eraser"]');
  await penStroke(cdp, Array.from({ length: 12 }, (_, i) => [ox + 150, oy - 30 + i * 8]));
  await page.waitForTimeout(100);
  const afterErase = await strokeCount(page);
  check('stroke eraser removes the pen strokes it touches (not the highlight)', afterErase <= afterHl - afterPen * 0.9 && afterErase > 0, `${afterHl} -> ${afterErase}`);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  check('erasing can be undone', (await strokeCount(page)) === afterHl);

  // the eraser end of the Surface Pen (button 5 / buttons 32) erases even while the pen tool is active.
  // CDP cannot emulate the eraser bit, so dispatch the pointer events directly.
  await page.click('button[title^="Pen –"] >> nth=0');
  await page.evaluate(({ x, y }) => {
    const vp = document.querySelector('.viewport');
    const ev = (type, yy, buttons, button) =>
      vp.dispatchEvent(new PointerEvent(type, { pointerType: 'pen', pointerId: 77, clientX: x, clientY: yy, buttons, button, pressure: 0.5, bubbles: true, cancelable: true }));
    ev('pointerdown', y - 30, 32, 5);
    for (let i = 1; i <= 10; i++) ev('pointermove', y - 30 + i * 8, 32, -1);
    ev('pointerup', y + 50, 0, 5);
  }, { x: ox + 150, y: oy });
  await page.waitForTimeout(100);
  const afterPenEraser = await strokeCount(page);
  check('pen eraser end erases', afterPenEraser <= afterHl - afterPen * 0.9, `${afterHl} -> ${afterPenEraser}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/e2e-1-ink.png` });

  // ---------------------------------------------------------- shapes
  await page.click('button[title^="Pen –"] >> nth=2');
  await page.click('button[title^="Lines & shapes"]');
  await penStroke(cdp, [[ox + 330, oy + 20], [ox + 400, oy + 60], [ox + 460, oy + 100]]);
  await page.waitForTimeout(100);
  check('shape tool draws', (await strokeCount(page)) > afterPenEraser);

  // ---------------------------------------------------------- Bible: navigate, select, insert
  await page.fill('input[aria-label="Go to reference"]', 'Joh 3,16-17');
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  await page.waitForSelector('.pane >> nth=0 >> .v[data-v="16"].sel', { timeout: 5000 });
  check('reference "Joh 3,16-17" navigates and selects', true);
  const where = (await page.locator('.where').textContent()).trim();
  check('header shows John 3', where === 'John 3', where);
  await page.click('button:has-text("Insert into note")');
  await placeVerse(page);
  await page.waitForSelector('.item-text.verse', { timeout: 5000 });
  const verseText = await page.locator('.item-text.verse').first().textContent();
  check('verse block inserted into the note', /John 3:16–17/.test(verseText) && /God so loved/.test(verseText), verseText.slice(0, 80));

  // parallel insert of all versions
  await page.locator('.pane >> nth=0 >> .v[data-v="1"]').click();
  await page.click('button:has-text("All versions")');
  await placeVerse(page);
  await page.waitForTimeout(200);
  const blocks = await page.locator('.item-text.verse').count();
  check('"All versions" inserts one block per version', blocks === 3, `${blocks} verse blocks`);

  // Strong's: show numbers, click one -> dictionary pane
  await page.click('button[title="Show Strong’s numbers"]');
  const sn = page.locator('.pane >> nth=0 >> .sn').first();
  if ((await sn.count()) > 0) {
    await sn.click();
    await page.waitForSelector('.dict .entry', { timeout: 5000 });
    check('Strong’s number opens the dictionary', true, await page.locator('.dict h3').textContent());
  } else {
    check('first Bible has Strong’s numbers (needs KJV+ module)', false);
  }

  // concordance search
  const concBtn = page.locator('button.conc');
  if (await concBtn.count()) {
    await concBtn.click();
    await page.waitForSelector('.search .hit', { timeout: 8000 });
    const count = await page.locator('.search .count').textContent();
    check('concordance lists verses', /\d+ verses?/.test(count), count.trim());
  }

  // layout toggle
  await page.click('button[title^="Side by side"]');
  const rows = await page.locator('.panes.rows').count();
  check('layout switches to stacked', rows === 1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/e2e-2-bible.png` });
  await page.click('button[title^="Stacked"]');

  // ---------------------------------------------------------- typing text
  await page.click('button[title^="Type text"]');
  // click on empty paper below everything on the page
  const freeY = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('.world .item')].map((e) => e.getBoundingClientRect().bottom)));
  await page.mouse.click(vp.x + 80, Math.min(vp.y + vp.height - 60, Math.max(vp.y + 300, freeY + 40)));
  await page.keyboard.type('Grace alone, faith alone.');
  await page.keyboard.press('Escape');
  await page.locator('.titlebox input').click();
  await page.waitForTimeout(150);
  const typed = await page.locator('.item-text:not(.verse) .body').allTextContents();
  check('typed text box', typed.some((t) => t.includes('Grace alone')), JSON.stringify(typed));

  // typing without a text box starts one (like OneNote)
  await page.click('button[title^="Pen –"] >> nth=0');
  await page.mouse.click(vp.x + 420, vp.y + 700);
  await page.keyboard.type('Amen');
  await page.waitForTimeout(100);
  const typedAnywhere = await page.locator('.item-text:not(.verse) .body').allTextContents();
  check('typing anywhere creates a text box', typedAnywhere.includes('Amen'), JSON.stringify(typedAnywhere));
  await page.locator('.titlebox input').click();

  // ---------------------------------------------------------- persistence
  await page.locator('.titlebox input').fill('E2E Sermon');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(2500);
  const saveState = (await page.locator('.titlebox .meta').textContent()).trim();
  check('note saved', /Saved/.test(saveState), saveState);
  const listing = await page.evaluate(async () => (await fetch('/api/call/notes_list', { method: 'POST', body: '{}' })).json());
  const file = listing.entries.find((e) => e.name === 'E2E Sermon');
  check('file renamed after title and is small', !!file && file.size < 60_000, file ? `${file.size} bytes` : 'missing');

  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+s'); // also stores the scroll position
  await page.waitForTimeout(600);
  const inkBeforeReload = await strokeCount(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/e2e-before-reload.png` });
  await page.reload();
  await page.waitForSelector('.item-text.verse', { timeout: 10000 });
  await page.waitForTimeout(300);
  const reloadedBlocks = await page.locator('.item-text.verse').count();
  const reloadedInk = await strokeCount(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/e2e-after-reload.png` });
  check('note reopens with verse blocks and the same ink', reloadedBlocks === 3 && inkBeforeReload > 100 && Math.abs(reloadedInk - inkBeforeReload) < 20, `${reloadedBlocks} blocks, ink ${inkBeforeReload} -> ${reloadedInk} px`);
  const title = await page.locator('.titlebox input').inputValue();
  check('title restored', title === 'E2E Sermon', title);

  // ---------------------------------------------------------- lasso select + delete
  await page.click('button[title="Select / lasso"]');
  await penStroke(cdp, [[ox - 30, oy - 40], [ox + 330, oy - 40], [ox + 330, oy + 160], [ox - 30, oy + 160], [ox - 30, oy - 40]]);
  await page.waitForSelector('.selbar', { timeout: 3000 });
  check('lasso selects strokes', true);
  const inkBeforeDel = await strokeCount(page);
  await page.keyboard.press('Delete');
  await page.waitForTimeout(100);
  check('delete removes the selection', (await strokeCount(page)) < inkBeforeDel);

  // ---------------------------------------------------------- zoom
  await page.click('button[title^="Zoom in"]');
  const pct = (await page.locator('.zoombox .pct').textContent()).trim();
  check('zoom in', pct === '120%', pct);

  // new note
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(800);
  await page.click('[data-notes-toggle]');
  const items = await page.locator('.sidebar .row').count();
  check('Ctrl+N creates a new note', items >= 2, `${items} rows in library`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/e2e-3-new.png` });

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
