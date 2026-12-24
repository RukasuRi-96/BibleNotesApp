// Verse blocks can show one verse per line: a button on each block switches it, and a setting
// makes it the default for new blocks.
//   node tests/e2e/verselines.cjs [http://127.0.0.1:1499] [screenshot-dir]

const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { placeVerse } = require('./helpers.cjs');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const SHOTS = process.argv[3] || '';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const center = (b) => [b.x + b.width / 2, b.y + b.height / 2];

async function penTap(cdp, [x, y]) {
  const ev = (type, buttons) =>
    cdp.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons,
      clickCount: type === 'mouseMoved' ? 0 : 1,
      pointerType: 'pen',
      force: 0.5,
    });
  await ev('mouseMoved', 0);
  await ev('mousePressed', 1);
  await ev('mouseReleased', 0);
}
async function fingerTap(cdp, x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await sleep(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** where each verse number of block `i` sits, relative to the block's text */
const layout = (page, i = 0) =>
  page.evaluate((i) => {
    const el = document.querySelectorAll('.item-text.verse')[i];
    const body = el.querySelector('.body').getBoundingClientRect();
    const sups = [...el.querySelectorAll('.body sup')].map((s) => {
      const r = s.getClientRects()[s.getClientRects().length - 1];
      return { v: s.textContent, left: Math.round(r.left - body.left), top: Math.round(r.top - body.top) };
    });
    return {
      lines: el.classList.contains('lines'),
      pressed: el.querySelector('.vlines')?.getAttribute('aria-pressed'),
      sups,
      height: Math.round(el.getBoundingClientRect().height),
      ver: el.querySelector('.vver')?.textContent.trim(),
    };
  }, i);
/** every verse starts at the left edge, each on a line further down */
const oneVersePerLine = (l) => l.sups.length > 1 && l.sups.every((s, k) => s.left < 12 && (k === 0 || s.top > l.sups[k - 1].top + 8));
/** at least one verse continues on the line of the verse before it */
const runsOn = (l) => l.sups.some((s) => s.left > 40);

async function gotoRef(page, ref, lastVerse) {
  await page.fill('input[aria-label="Go to reference"]', ref);
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  await page.waitForSelector(`.pane >> nth=0 >> .v[data-v="${lastVerse}"].sel`, { timeout: 5000 });
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, hasTouch: true, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector('canvas.ink');
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(700);
  await page.locator('.titlebox input').fill('Verse lines test');
  await page.keyboard.press('Enter');
  await page.click('button[title^="Pen –"] >> nth=0');
  const cdp = await context.newCDPSession(page);

  // ---------------------------------------------------------- a block starts as a paragraph
  await gotoRef(page, 'Psalm 23:1-4', 4);
  await page.click('button:has-text("Insert into note")');
  await placeVerse(page);
  await page.waitForSelector('.item-text.verse');
  await page.waitForTimeout(200);
  let l = await layout(page);
  check('a new block runs the verses on as a paragraph', !l.lines && runsOn(l) && l.pressed === 'false', JSON.stringify(l.sups));
  const paraHeight = l.height;

  // ---------------------------------------------------------- the block's button: one verse per line
  await page.click('.item-text.verse .vlines');
  await page.waitForTimeout(150);
  l = await layout(page);
  check('the button puts each verse on its own line', l.lines && oneVersePerLine(l), JSON.stringify(l.sups));
  check('the button shows it is on', l.pressed === 'true');
  check('the block grows to fit', l.height > paraHeight, `${paraHeight} → ${l.height}`);
  check('the verse numbers and text stay the same', l.sups.map((s) => s.v).join(',') === '1,2,3,4');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/verse-lines.png`, clip: { x: 520, y: 60, width: 880, height: 420 } });

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  check('undo goes back to a paragraph', !(await layout(page)).lines);
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(100);
  check('redo shows one verse per line again', oneVersePerLine(await layout(page)));

  // ---------------------------------------------------------- it stays when the version changes
  await page.click('.item-text.verse .vver');
  await page.waitForSelector('.vermenu');
  await page.click('.vermenu button:has(b:text-is("SCH51"))');
  await page.waitForFunction(() => document.querySelector('.item-text.verse .vver')?.textContent.trim() === 'SCH51');
  await page.waitForTimeout(100);
  l = await layout(page);
  check('another version keeps one verse per line', l.lines && oneVersePerLine(l), l.ver);

  // ---------------------------------------------------------- a pen tap on the button writes instead
  await page.waitForTimeout(300);
  await penTap(cdp, center(await page.locator('.item-text.verse .vlines').boundingBox()));
  await page.waitForTimeout(150);
  check('a pen tap on the button does not switch it', (await layout(page)).lines);
  await page.keyboard.press('Control+z'); // the dot

  // ---------------------------------------------------------- by finger: the toolbar button
  await page.waitForTimeout(800); // palm rejection right after the pen
  const body = await page.locator('.item-text.verse .body').boundingBox();
  await fingerTap(cdp, body.x + body.width / 2, body.y + 10);
  await page.waitForSelector('.viewport .selbar button.vlinestb');
  check('the toolbar button shows it is on', (await page.getAttribute('.selbar button.vlinestb', 'aria-pressed')) === 'true');
  await page.locator('.selbar button.vlinestb').tap();
  await page.waitForTimeout(150);
  l = await layout(page);
  check('the toolbar switches back to a paragraph', !l.lines && runsOn(l), JSON.stringify(l.sups));
  await page.locator('.selbar button.vlinestb').tap();
  await page.waitForTimeout(150);
  check('… and to one verse per line again', oneVersePerLine(await layout(page)));
  await page.keyboard.press('Escape');

  // ---------------------------------------------------------- it is kept in the note
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(800);
  await page.reload();
  await page.waitForSelector('.item-text.verse');
  await page.waitForTimeout(400);
  check('the note keeps one verse per line after opening it again', oneVersePerLine(await layout(page)));

  // ---------------------------------------------------------- … and in a saved picture
  await page.click('button[title^="Export"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save as picture")')]);
  const png = path.join(SHOTS || os.tmpdir(), 'verse-lines-export.png');
  await dl.saveAs(png);
  check('the note can be saved as a picture', fs.readFileSync(png).subarray(1, 4).toString() === 'PNG');
  await page.keyboard.press('Escape');

  // ---------------------------------------------------------- the setting: new blocks start with one verse per line
  await page.click('button[title="Settings"]');
  const box = page.locator('label:has-text("One verse per line") input');
  check('Settings has "One verse per line", off at first', (await box.count()) === 1 && !(await box.isChecked()));
  await box.check();
  await page.click('.dialog button[title="Close"]');
  await page.waitForTimeout(200);
  await gotoRef(page, 'John 3:16-18', 18);
  await page.click('button:has-text("Insert into note")');
  await placeVerse(page);
  await page.waitForFunction(() => document.querySelectorAll('.item-text.verse').length === 2);
  await page.waitForTimeout(200);
  l = await layout(page, 1);
  check('with the setting on, a new block shows one verse per line', l.lines && oneVersePerLine(l), JSON.stringify(l.sups));
  check('the setting does not change blocks already on the page', (await layout(page, 0)).lines);

  await page.click('button[title="Settings"]');
  await page.locator('label:has-text("One verse per line") input').uncheck();
  await page.click('.dialog button[title="Close"]');
  await gotoRef(page, 'Romans 8:28-29', 29);
  await page.click('button:has-text("Insert into note")');
  await placeVerse(page);
  await page.waitForFunction(() => document.querySelectorAll('.item-text.verse').length === 3);
  await page.waitForTimeout(200);
  check('with the setting off, new blocks are paragraphs again', !(await layout(page, 2)).lines);

  check('no page errors', !errors.length, errors.join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})();
