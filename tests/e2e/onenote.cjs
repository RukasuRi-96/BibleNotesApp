// Checks for: black paper with bright ink, Bible left/right + hidden notes, pen dot cursor,
// moving verse blocks with any tool, and export (clipboard picture, PDF, PNG).
//   node tests/e2e/onenote.cjs [http://127.0.0.1:1499] [output-dir]

const { chromium } = require('playwright');
const { placeVerse } = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const OUT = process.argv[3] || require('os').tmpdir();
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
};

async function pen(cdp, pts, buttons = 1, button = 'left') {
  const ev = (type, [x, y], b) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !b ? 'none' : button, buttons: b, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen', force: 0.5 });
  await ev('mouseMoved', pts[0], 0);
  await ev('mousePressed', pts[0], buttons);
  for (const p of pts.slice(1)) await ev('mouseMoved', p, buttons);
  await ev('mouseReleased', pts[pts.length - 1], 0);
}

const box = (page, sel) => page.locator(sel).first().boundingBox();

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  await page.goto(BASE);
  await page.waitForSelector('.v[data-v="1"]');
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(700);

  // ---------------------------------------------------------- layout
  let bible = await box(page, '.biblewrap');
  let notes = await box(page, '.notescol');
  check('Bible is on the left by default', bible.x < notes.x, `bible x=${bible.x}, notes x=${notes.x}`);
  await page.click('button[title="Move the Bible to the right side"]');
  bible = await box(page, '.biblewrap');
  notes = await box(page, '.notescol');
  check('Bible can move to the right', bible.x > notes.x);
  await page.click('button[title="Move the Bible to the left side"]');

  // the list of earlier notes is hidden while writing and pops out on demand
  check('earlier notes are hidden by default', (await page.locator('.sidebar').count()) === 0);
  await page.click('[data-notes-toggle]');
  await page.waitForSelector('.drawer .sidebar');
  const rows = await page.locator('.drawer .sidebar .row').count();
  check('"My notes" shows the list of earlier notes', rows >= 1, `${rows} notes`);
  // newest first: compare the notes shown at the top level with their file dates
  const listed = await page.locator('.drawer .sidebar .row:not(.dir) .main').evaluateAll((els) => els.map((e) => e.getAttribute('title')));
  const dates = await page.evaluate(async () => {
    const r = await fetch('/api/call/notes_list', { method: 'POST', body: '{}' });
    return Object.fromEntries((await r.json()).entries.map((e) => [e.path, e.modified]));
  });
  const top = listed.filter((p) => !p.includes('/')).map((p) => dates[p]);
  check('"My notes" lists notes newest first', top.length > 1 && top.every((d, i) => i === 0 || top[i - 1] >= d), `${top.length} notes`);
  const vpx = await box(page, '.viewport');
  await pen(cdp, [[vpx.x + vpx.width - 200, vpx.y + 300], [vpx.x + vpx.width - 150, vpx.y + 310]]);
  check('starting to write puts the list away', (await page.locator('.sidebar').count()) === 0);
  await page.keyboard.press('Control+z');
  await page.click('[data-notes-toggle]');
  await page.locator('.drawer .sidebar .row .main').first().click();
  await page.waitForTimeout(300);
  check('picking a note closes the list', (await page.locator('.sidebar').count()) === 0);
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(700);

  // ---------------------------------------------------------- pen dot cursor
  await page.click('button[title^="Pen –"] >> nth=1'); // blue pen
  const cursor = await page.evaluate(() => document.querySelector('.viewport').style.cursor);
  check('pen shows a small dot instead of a cross', cursor.startsWith('url("data:image/svg+xml') && cursor.includes('circle'), cursor.slice(0, 60));

  // ---------------------------------------------------------- black paper, bright ink
  await page.click('button[title="Page lines & paper"]');
  await page.click('.pagemenu button:has-text("Black")');
  await page.keyboard.press('Escape');
  const vp = await box(page, '.viewport');
  await page.click('button[title^="Pen –"] >> nth=0'); // black pen
  await pen(cdp, Array.from({ length: 30 }, (_, i) => [vp.x + 60 + i * 8, vp.y + 100 + Math.sin(i / 2) * 10]));
  await page.waitForTimeout(150);
  const ink = await page.evaluate(() => {
    const c = document.querySelectorAll('canvas.ink')[0];
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0,
      lum = 0;
    for (let i = 0; i < d.length; i += 4)
      if (d[i + 3] > 200) {
        n++;
        lum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      }
    return { n, lum: n ? lum / n : 0, bg: getComputedStyle(document.querySelector('.viewport')).backgroundColor };
  });
  check('paper is black', ink.bg === 'rgb(0, 0, 0)', ink.bg);
  check('black ink is shown bright on black paper', ink.n > 50 && ink.lum > 0.85, `${ink.n} px, brightness ${ink.lum.toFixed(2)}`);

  // typed text is light on black paper
  await page.click('button[title^="Type text"]');
  await page.mouse.click(vp.x + 60, vp.y + 200);
  await page.keyboard.type('Light text on black paper');
  await page.keyboard.press('Escape');
  const filter = await page.evaluate(() => getComputedStyle(document.querySelector('.item-text')).filter);
  check('typed text is shown light on black paper', filter.includes('invert'), filter);

  // ---------------------------------------------------------- the pen writes over verse blocks; the lasso moves them
  await page.click('button[title^="Pen –"] >> nth=0');
  await page.fill('input[aria-label="Go to reference"]', 'Psalm 23:1');
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  await page.click('button:has-text("Insert into note")');
  await placeVerse(page);
  await page.waitForSelector('.item-text.verse');
  const inkPixels = () =>
    page.evaluate(() => {
      const c = document.querySelectorAll('canvas.ink')[0];
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      return n;
    });
  const v0 = await box(page, '.item-text.verse');
  const ref = await box(page, '.item-text.verse .vref');
  const inkBefore = await inkPixels();
  const dragPath = Array.from({ length: 12 }, (_, i) => [ref.x + 60 + i * 10, ref.y + ref.height / 2 + i * 15]);
  const grip = await box(page, '.item-text.verse .vgrip');
  const gripPath = Array.from({ length: 12 }, (_, i) => [grip.x + grip.width / 2 + i * 10, grip.y + grip.height / 2 + i * 15]);
  await pen(cdp, dragPath);
  await page.waitForTimeout(150);
  await pen(cdp, gripPath);
  await page.waitForTimeout(150);
  const v1 = await box(page, '.item-text.verse');
  check('the pen does not move a verse block (pen tool)', Math.abs(v1.y - v0.y) < 1 && Math.abs(v1.x - v0.x) < 1, `(${v0.x},${v0.y}) -> (${v1.x},${v1.y})`);
  check('…it writes over it instead', (await inkPixels()) > inkBefore + 50);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ref.x + 50, y: ref.y + ref.height / 2, button: 'none', buttons: 0, pointerType: 'pen' });
  const hoverCursor = await page.evaluate(() => getComputedStyle(document.querySelector('.item-text.verse .vref')).cursor);
  check('the pen keeps its dot cursor over a verse block', hoverCursor.includes('data:image/svg'), hoverCursor.slice(0, 40));
  const wg = await box(page, '.item-text.verse .wgrip');
  await pen(cdp, Array.from({ length: 8 }, (_, i) => [wg.x + 7 + i * 15, wg.y + 7]));
  check('the pen does not resize a verse block (pen tool)', Math.abs((await box(page, '.item-text.verse')).width - v0.width) < 1);
  await pen(cdp, [[ref.x + 40, ref.y + ref.height / 2], [ref.x + 41, ref.y + ref.height / 2]]);
  await page.waitForTimeout(150);
  check('a pen tap on the reference makes a dot, not a selection', (await page.locator('.viewport .selbar').count()) === 0);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  check('the ink can be undone', (await inkPixels()) === inkBefore);

  // pen side button = lasso: moves the block by its dots, not from anywhere else
  await pen(cdp, dragPath, 2, 'right');
  await page.waitForTimeout(150);
  const v1a = await box(page, '.item-text.verse');
  check('the side button does not move the block from its text', Math.abs(v1a.y - v0.y) < 1, `${v0.y} -> ${v1a.y}`);
  await page.keyboard.press('Escape');
  await pen(cdp, gripPath, 2, 'right');
  await page.waitForTimeout(150);
  const v1b = await box(page, '.item-text.verse');
  check('pen with the side button moves the block', v1b.y > v0.y + 120 && v1b.x > v0.x + 80, `(${v0.x},${v0.y}) -> (${v1b.x},${v1b.y})`);
  check('pen tool is still active afterwards', (await page.locator('button.on[title^="Pen –"]').count()) === 1);
  check('moving does not draw ink', (await inkPixels()) === inkBefore);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  const v2 = await box(page, '.item-text.verse');
  check('moving can be undone', Math.abs(v2.y - v0.y) < 2, `${v2.y} vs ${v0.y}`);

  // lasso tool: the pen moves, resizes and selects
  await page.click('button[title="Select / lasso"]');
  await pen(cdp, dragPath);
  await page.waitForTimeout(150);
  check('with the lasso tool, dragging the text does not move the block', Math.abs((await box(page, '.item-text.verse')).y - v0.y) < 1);
  await page.keyboard.press('Escape');
  await pen(cdp, gripPath);
  await page.waitForTimeout(150);
  const v1c = await box(page, '.item-text.verse');
  check('with the lasso tool the pen moves the block by its dots', v1c.y > v0.y + 120, `${v0.y} -> ${v1c.y}`);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  const g = await box(page, '.item-text.verse .wgrip');
  await pen(cdp, Array.from({ length: 8 }, (_, i) => [g.x + 7 + i * 15, g.y + 7]));
  const v3 = await box(page, '.item-text.verse');
  check('with the lasso tool the pen changes the width', v3.width > v2.width + 80, `${Math.round(v2.width)} -> ${Math.round(v3.width)}`);

  // tapping the reference (lasso) selects the block; its toolbar opens the passage
  await page.fill('input[aria-label="Go to reference"]', 'John 1');
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  const r2 = await box(page, '.item-text.verse .vref');
  await pen(cdp, [[r2.x + 40, r2.y + r2.height / 2], [r2.x + 41, r2.y + r2.height / 2]]);
  await page.waitForTimeout(200);
  check('tapping the reference bar selects the block', (await page.locator('.viewport .selbar').count()) === 1);
  await page.click('.viewport .selbar button[title="Open in Bible"]');
  await page.waitForTimeout(200);
  const where = (await page.locator('.where').textContent()).trim();
  check('"Open in Bible" shows the passage', where === 'Psalms 23', where);
  await page.click('button[title^="Pen –"] >> nth=0');

  // ---------------------------------------------------------- copy verses as text
  await page.fill('input[aria-label="Go to reference"]', 'John 3:16-17');
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  await page.waitForSelector('.selbar');
  await page.click('.selbar button:has-text("Copy text")');
  await page.waitForTimeout(300);
  let clipText = await page.evaluate(() => navigator.clipboard.readText());
  check('"Copy text" puts the verses on the clipboard', /^John 3:16–17 \(KJV\)\n16 For God so loved the world/.test(clipText) && /17 For God sent/.test(clipText), JSON.stringify(clipText.slice(0, 70)));
  const html = await page.evaluate(async () => {
    const it = (await navigator.clipboard.read())[0];
    return it.types.includes('text/html') ? await (await it.getType('text/html')).text() : '';
  });
  check('formatted version for OneNote/Word is included', html.includes('<b>John 3:16–17 (KJV)</b>') && html.includes('<sup>16</sup>'));
  await page.click('.selbar button:has-text("Copy all")');
  await page.waitForTimeout(300);
  clipText = await page.evaluate(() => navigator.clipboard.readText());
  check('"Copy all" copies every open version', /\(KJV\)/.test(clipText) && /\(SCH51\)/.test(clipText) && /Denn Gott hat die Welt so geliebt/.test(clipText), JSON.stringify(clipText));
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.locator('.pane >> nth=0 >> .v[data-v="16"]').click(); // deselect 16 -> only 17 stays selected
  await page.mouse.click(vp.x + vp.width / 2, vp.y + 5); // focus away from inputs (pen tool: just a dot)
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+c');
  await page.waitForTimeout(300);
  clipText = await page.evaluate(() => navigator.clipboard.readText());
  check('Ctrl+C copies the selected verses', /^John 3:17 \(KJV\)\nFor God sent not his Son/.test(clipText), JSON.stringify(clipText.slice(0, 50)));
  await page.locator('.pane >> nth=0 >> .v[data-v="18"]').click({ button: 'right' });
  await page.click('.wordmenu button:has-text("Copy verse 18 as text")');
  await page.waitForTimeout(300);
  clipText = await page.evaluate(() => navigator.clipboard.readText());
  check('right-click → "Copy verse as text"', /^John 3:18 \(KJV\)\nHe that believeth on him/.test(clipText), JSON.stringify(clipText.slice(0, 40)));

  // ---------------------------------------------------------- export
  await page.click('button[title^="Export"]');
  await page.click('button:has-text("Copy page as picture")');
  await page.waitForTimeout(1500);
  const clip = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    const t = items[0]?.types ?? [];
    if (!t.includes('image/png')) return { types: t };
    const blob = await items[0].getType('image/png');
    const bmp = await createImageBitmap(blob);
    return { types: t, w: bmp.width, h: bmp.height };
  });
  check('page copied to the clipboard as a picture (for OneNote Ctrl+V)', clip.types.includes('image/png') && clip.w > 800, JSON.stringify(clip));

  await page.click('button[title^="Export"]');
  const [pdfDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save as PDF")')]);
  const pdfPath = path.join(OUT, 'export-test.pdf');
  await pdfDl.saveAs(pdfPath);
  const pdf = fs.readFileSync(pdfPath);
  check('PDF export', pdf.subarray(0, 8).toString() === '%PDF-1.4' && pdf.length > 20_000, `${pdfDl.suggestedFilename()} ${pdf.length} bytes`);

  await page.click('button[title^="Export"]');
  const [pngDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save as picture")')]);
  const pngPath = path.join(OUT, 'export-test.png');
  await pngDl.saveAs(pngPath);
  const png = fs.readFileSync(pngPath);
  check('PNG export', png.subarray(1, 4).toString() === 'PNG', `${png.length} bytes`);

  if (OUT) await page.screenshot({ path: path.join(OUT, 'onenote-black.png') });
  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
