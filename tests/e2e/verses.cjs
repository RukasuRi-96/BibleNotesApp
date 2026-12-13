// Verse blocks: "Insert into note" lets you tap where the verses go, verses that are not next
// to each other get "....." between them, and a placed block can switch to another version.
//   node tests/e2e/verses.cjs [http://127.0.0.1:1499] [screenshot-dir]

const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const SHOTS = process.argv[3] || '';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const box = (page, sel) => page.locator(sel).first().boundingBox();
const center = (b) => [b.x + b.width / 2, b.y + b.height / 2];

async function penEvent(cdp, type, [x, y], buttons) {
  await cdp.send('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
    buttons,
    clickCount: type === 'mouseMoved' ? 0 : 1,
    pointerType: 'pen',
    force: 0.5,
  });
}
async function penHover(cdp, pt) {
  await penEvent(cdp, 'mouseMoved', pt, 0);
}
async function penTap(cdp, pt) {
  await penEvent(cdp, 'mouseMoved', pt, 0);
  await penEvent(cdp, 'mousePressed', pt, 1);
  await penEvent(cdp, 'mouseReleased', pt, 0);
}
async function fingerTap(cdp, x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await sleep(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function fingerDrag(cdp, [x0, y0], [x1, y1]) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
  for (let i = 1; i <= 8; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / 8, y: y0 + ((y1 - y0) * i) / 8, id: 1 }] });
    await sleep(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const inkPixels = (page) =>
  page.evaluate(() => {
    const c = document.querySelectorAll('canvas.ink')[0];
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n;
  });

const blocks = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.item-text.verse')].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        ref: el.querySelector('.vref')?.textContent.trim(),
        ver: el.querySelector('.vver')?.textContent.trim(),
        text: el.querySelector('.body').textContent,
        gaps: [...el.querySelectorAll('.body p.gap')].map((p) => p.textContent),
        sups: [...el.querySelectorAll('.body sup')].map((s) => s.textContent),
        left: r.left,
        top: r.top,
        bottom: r.bottom,
      };
    }),
  );

async function gotoRef(page, ref, lastVerse) {
  await page.fill('input[aria-label="Go to reference"]', ref);
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  await page.waitForSelector(`.pane >> nth=0 >> .v[data-v="${lastVerse}"].sel`, { timeout: 5000 });
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector('canvas.ink');
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(700);
  await page.click('button[title^="Pen –"] >> nth=0');
  const cdp = await context.newCDPSession(page);
  const vp = await box(page, '.viewport');

  // ---------------------------------------------------------- verses 3 and 20: "....." between them
  await gotoRef(page, 'John 3:3', 3);
  await page.locator('.pane >> nth=0 >> .v[data-v="20"]').click();
  const bar = (await page.locator('.bible .what').textContent()).trim();
  check('verses 3 and 20 are selected', bar.startsWith('John 3:3,20'), bar);

  // ---------------------------------------------------------- Insert waits for a tap; Esc and Cancel put it away
  await page.click('button:has-text("Insert into note")');
  await page.waitForSelector('.placebar');
  check('Insert asks where the verse should go', (await page.locator('.placebar').textContent()).includes('John 3:3,20'));
  check('nothing is inserted before tapping', (await blocks(page)).length === 0);
  await page.keyboard.press('Escape');
  check('Esc cancels', (await page.locator('.placebar').count()) === 0 && (await blocks(page)).length === 0);
  check('the Bible selection stays after cancelling', (await page.locator('.pane >> nth=0 >> .v[data-v="20"].sel').count()) === 1);
  await page.click('button:has-text("Insert into note")');
  await page.click('.placebar button:has-text("Cancel")');
  check('Cancel cancels', (await page.locator('.placebar').count()) === 0 && (await blocks(page)).length === 0);

  // ---------------------------------------------------------- the pen shows where it goes and puts it there
  await page.click('button:has-text("Insert into note")');
  await page.waitForSelector('.placebar');
  const spot = [vp.x + 320, vp.y + 220];
  await penHover(cdp, spot);
  await page.waitForSelector('.ghost');
  const gb = await box(page, '.ghost');
  check('a preview follows the pen', Math.abs(gb.x - spot[0]) < 3 && Math.abs(gb.y - (spot[1] - 12)) < 4, `${Math.round(gb.x)},${Math.round(gb.y)}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/place-preview.png` });
  const ink0 = await inkPixels(page);
  await penTap(cdp, spot);
  await page.waitForSelector('.item-text.verse');
  let b = (await blocks(page))[0];
  check('the pen tap puts the block where it tapped', Math.abs(b.left - spot[0]) < 4 && Math.abs(b.top - (spot[1] - 12)) < 4, `${Math.round(b.left)},${Math.round(b.top)}`);
  check('placing does not draw a dot', (await inkPixels(page)) === ink0);
  const cleared = await page
    .waitForFunction(() => !document.querySelector('.pane .v.sel'), null, { timeout: 2000 })
    .then(() => true, () => false);
  check('the Bible selection is cleared once placed', cleared);
  check('the reference lists both verses', b.ref === 'John 3:3,20', b.ref);
  check('"....." between verse 3 and verse 20', b.gaps.length === 1 && b.gaps[0] === '.....', JSON.stringify(b.gaps));
  check('both verse numbers are shown', b.sups.join(',') === '3,20', b.sups.join(','));
  check('the KJV text is shown', /Verily/.test(b.text) && /doeth evil/.test(b.text), b.text.slice(0, 60));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gap-block.png` });

  // ---------------------------------------------------------- change the version from the block's header
  check('the header shows the version', b.ver === 'KJV', b.ver);
  await page.click('.item-text.verse .vver');
  await page.waitForSelector('.vermenu');
  const items = await page.locator('.vermenu button b').allTextContents();
  check('the menu lists the Bible versions', ['KJV', 'SCH51', 'BSB', 'NET'].every((a) => items.includes(a)), items.join(' '));
  check('the current version is ticked', (await page.locator('.vermenu button[aria-checked="true"] b').textContent()) === 'KJV');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/version-menu.png` });
  await page.click('.vermenu button:has(b:text-is("SCH51"))');
  await page.waitForFunction(() => document.querySelector('.item-text.verse .vver')?.textContent.trim() === 'SCH51');
  b = (await blocks(page))[0];
  check('the block now shows Schlachter', /[Ww]ahrlich/.test(b.text), b.text.slice(0, 70));
  check('the same verses and the gap stay', b.sups.join(',') === '3,20' && b.gaps.length === 1, b.sups.join(','));
  check('the menu closes', (await page.locator('.vermenu').count()) === 0);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  b = (await blocks(page))[0];
  check('undo brings KJV back', b.ver === 'KJV' && /Verily/.test(b.text), b.ver);
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(100);
  check('redo shows Schlachter again', (await blocks(page))[0].ver === 'SCH51');

  // the pen writes over the version button instead of opening the menu
  await page.waitForTimeout(300);
  await penTap(cdp, center(await box(page, '.item-text.verse .vver')));
  await page.waitForTimeout(150);
  check('a pen tap on the version does not open the menu', (await page.locator('.vermenu').count()) === 0);
  await page.keyboard.press('Control+z'); // the dot

  // ---------------------------------------------------------- by finger: tap the block, then the toolbar
  await page.waitForTimeout(800); // palm rejection right after the pen
  const body = await box(page, '.item-text.verse .body');
  await fingerTap(cdp, body.x + body.width / 2, body.y + 10);
  await page.waitForSelector('.viewport .selbar button.vertxt');
  check('the toolbar shows the version', (await page.locator('.selbar button.vertxt').textContent()).trim() === 'SCH51');
  await page.locator('.selbar button.vertxt').tap();
  await page.waitForSelector('.vermenu');
  await page.locator('.vermenu button:has(b:text-is("BSB"))').tap();
  await page.waitForFunction(() => document.querySelector('.item-text.verse .vver')?.textContent.trim() === 'BSB');
  check('the toolbar changes the version', /Truly, truly/.test((await blocks(page))[0].text), (await blocks(page))[0].text.slice(0, 50));
  await page.keyboard.press('Escape');

  // ---------------------------------------------------------- by finger: scroll first, then tap the spot
  await gotoRef(page, 'John 3:16', 16);
  await page.click('button:has-text("Insert into note")');
  await page.waitForSelector('.placebar');
  await page.waitForTimeout(800);
  const before = await blocks(page);
  await fingerDrag(cdp, [vp.x + 500, vp.y + 600], [vp.x + 500, vp.y + 400]);
  await page.waitForTimeout(200);
  const scrolled = (await blocks(page))[0];
  check('a finger drag still scrolls while choosing', Math.abs(scrolled.top - before[0].top + 200) < 10, `${Math.round(before[0].top)} → ${Math.round(scrolled.top)}`);
  check('… and does not place the verse', (await blocks(page)).length === 1 && (await page.locator('.placebar').count()) === 1);
  const fspot = [vp.x + 120, scrolled.bottom + 80];
  await fingerTap(cdp, ...fspot);
  await page.waitForSelector('.placebar', { state: 'detached' });
  const placed = (await blocks(page))[1];
  check('a finger tap places it', placed && Math.abs(placed.left - fspot[0]) < 4 && Math.abs(placed.top - (fspot[1] - 12)) < 4, placed && `${Math.round(placed.left)},${Math.round(placed.top)}`);
  await page.waitForTimeout(300);
  check('… with no toolbar or menu left open', (await page.locator('.viewport .selbar, .viewport .ctxmenu, .vermenu').count()) === 0);

  // ---------------------------------------------------------- "All versions": stacked from the tapped spot
  await gotoRef(page, 'Psalm 23:1', 1);
  await page.click('button:has-text("All versions")');
  await page.waitForSelector('.placebar');
  const aspot = [vp.x + 400, vp.y + 120];
  await page.mouse.click(...aspot);
  await page.waitForFunction(() => document.querySelectorAll('.item-text.verse').length === 4);
  await page.waitForTimeout(200);
  const all = (await blocks(page)).slice(2);
  check('"All versions" starts at the tapped spot', Math.abs(all[0].left - aspot[0]) < 4 && Math.abs(all[0].top - (aspot[1] - 12)) < 4, `${Math.round(all[0].left)},${Math.round(all[0].top)}`);
  check('… and stacks the versions below each other', all[1].left === all[0].left && all[1].top >= all[0].bottom, `${Math.round(all[0].bottom)} / ${Math.round(all[1].top)}`);
  check('… one per open version', all.map((x) => x.ver).join(',') === 'KJV,SCH51', all.map((x) => x.ver).join(','));

  // tapped near the right edge: the block is moved left so it is not cut off
  await gotoRef(page, 'Psalm 23:2', 2);
  await page.click('button:has-text("Insert into note")');
  await page.waitForSelector('.placebar');
  const espot = [vp.x + vp.width - 60, vp.y + 500];
  await page.mouse.click(...espot);
  await page.waitForFunction(() => document.querySelectorAll('.item-text.verse').length === 5);
  const edge = await page.evaluate(() => [...document.querySelectorAll('.item-text.verse')].pop().getBoundingClientRect().toJSON());
  check('near the right edge the block stays on screen', edge.right <= vp.x + vp.width && Math.abs(edge.top - (espot[1] - 12)) < 4, `${Math.round(edge.left)}–${Math.round(edge.right)}`);

  // ---------------------------------------------------------- kept in the note
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(800);
  await page.reload();
  await page.waitForSelector('.item-text.verse');
  await page.waitForTimeout(300);
  const again = (await blocks(page))[0];
  check('the changed version and the gap are saved', again.ver === 'BSB' && again.gaps.length === 1 && /Truly, truly/.test(again.text), `${again.ver} ${again.gaps.length}`);

  check('no page errors', !errors.length, errors.join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})();
