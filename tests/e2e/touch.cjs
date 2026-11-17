// Finger use on the note page: tapping a verse block keeps its toolbar, touch-and-hold
// offers Paste, and the highlighter keeps the words under it readable.
//   node tests/e2e/touch.cjs [http://127.0.0.1:1499] [screenshot-dir]

const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const SHOTS = process.argv[3] || '';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
};

async function pen(cdp, pts) {
  const ev = (type, [x, y], buttons) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen', force: 0.5 });
  await ev('mouseMoved', pts[0], 0);
  await ev('mousePressed', pts[0], 1);
  for (const p of pts.slice(1)) await ev('mouseMoved', p, 1);
  await ev('mouseReleased', pts[pts.length - 1], 0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fingerTap(cdp, x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await sleep(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function fingerHold(cdp, x, y, ms = 800) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const box = (page, sel) => page.locator(sel).first().boundingBox();
const center = (b) => [b.x + b.width / 2, b.y + b.height / 2];

/** darkest pixel (luminance 0..255) in a screen rectangle */
async function darkest(page, clip) {
  const png = await page.screenshot({ clip });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    let min = 255;
    for (let i = 0; i < d.length; i += 4) min = Math.min(min, 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
    return Math.round(min);
  }, png.toString('base64'));
}

/** colour of one screen pixel */
async function pixel(page, x, y) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(1, 1);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, png.toString('base64'));
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, hasTouch: true });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  await page.goto(BASE);
  await page.waitForSelector('.v[data-v="1"]');
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(700);
  await page.click('button[title^="Pen –"] >> nth=0');

  // a verse block to tap on
  await page.fill('input[aria-label="Go to reference"]', 'John 3:16');
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  await page.waitForSelector('.pane >> nth=0 >> .v[data-v="16"].sel');
  await page.click('button:has-text("Insert into note")');
  await page.waitForSelector('.item-text.verse');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800); // a touch right after pen or mouse use counts as the resting palm

  // ---------------------------------------------------------- finger tap selects, toolbar stays
  const body = await box(page, '.item-text.verse .body');
  await fingerTap(cdp, body.x + body.width / 2, body.y + body.height / 2);
  await page.waitForTimeout(700);
  check('finger tap on a verse block shows its toolbar', (await page.locator('.viewport .selbar').count()) === 1);
  check('the toolbar stays after lifting the finger', (await page.locator('.viewport .selbar button[title="Open in Bible"]').count()) === 1);

  await page.waitForTimeout(800);
  const ref = await box(page, '.item-text.verse .vref');
  await fingerTap(cdp, ref.x + 40, ref.y + ref.height / 2);
  await page.waitForTimeout(700);
  check('finger tap on the reference bar also keeps the toolbar', (await page.locator('.viewport .selbar').count()) === 1);
  const vAfterTap = await box(page, '.item-text.verse');
  check('a tap does not move the block', Math.abs(vAfterTap.y - body.y) < 40);

  // the toolbar buttons work with a finger
  await page.fill('input[aria-label="Go to reference"]', 'Genesis 1');
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  await page.waitForTimeout(300);
  await page.locator('.viewport .selbar button[title="Open in Bible"]').tap();
  await page.waitForTimeout(300);
  const where = (await page.locator('.where').textContent()).trim();
  check('"Open in Bible" works by finger', where === 'John 3', where);
  await page.waitForTimeout(800);
  await page.locator('.viewport .selbar button[title^="Duplicate"]').tap();
  await page.waitForTimeout(200);
  check('"Duplicate" works by finger', (await page.locator('.item-text.verse').count()) === 2);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(800);

  // tapping empty paper puts the toolbar away
  const vp = await box(page, '.viewport');
  await fingerTap(cdp, vp.x + vp.width - 120, vp.y + vp.height - 120);
  await page.waitForTimeout(300);
  check('tapping empty paper puts the toolbar away', (await page.locator('.viewport .selbar').count()) === 0);
  await page.waitForTimeout(800);

  // ---------------------------------------------------------- touch and hold: Paste
  await page.evaluate(() => navigator.clipboard.writeText('Pasted with a finger'));
  const hx = Math.round(vp.x + vp.width * 0.55),
    hy = vp.y + 420;
  await fingerHold(cdp, hx, hy);
  await page.waitForTimeout(150);
  check('touch and hold on paper shows a Paste menu', (await page.locator('.ctxmenu button:has-text("Paste")').count()) === 1);
  const t0 = await page.evaluate(() => document.querySelector('.world').style.transform);
  await page.locator('.ctxmenu button:has-text("Paste")').tap();
  await page.waitForTimeout(400);
  const texts = await page.locator('.item-text:not(.verse) .body').allTextContents();
  check('Paste puts the clipboard text on the page', texts.some((t) => t.includes('Pasted with a finger')), JSON.stringify(texts));
  const tb = await box(page, '.item-text:not(.verse)');
  check('…where the finger was held', tb && Math.abs(tb.x - hx) < 40 && Math.abs(tb.y - hy) < 60, tb ? `${Math.round(tb.x)},${Math.round(tb.y)} vs ${hx},${hy}` : '');
  check('holding does not scroll the page', t0 === (await page.evaluate(() => document.querySelector('.world').style.transform)));
  check('the menu closes after pasting', (await page.locator('.ctxmenu').count()) === 0);
  await page.keyboard.press('Escape');
  await page.locator('.titlebox input').click();

  // ink copied in the app is pasted where the finger is held
  await page.click('button[title^="Pen –"] >> nth=0');
  await pen(cdp, Array.from({ length: 16 }, (_, i) => [vp.x + 120 + i * 6, vp.y + 700 + Math.sin(i) * 6]));
  await page.click('button[title="Select / lasso"]');
  await pen(cdp, [[vp.x + 100, vp.y + 680], [vp.x + 230, vp.y + 680], [vp.x + 230, vp.y + 725], [vp.x + 100, vp.y + 725], [vp.x + 100, vp.y + 680]]);
  await page.waitForSelector('.viewport .selbar');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900);
  const px = vp.x + vp.width - 260,
    py = vp.y + 250;
  await fingerHold(cdp, px, py);
  await page.waitForTimeout(150);
  await page.locator('.ctxmenu button:has-text("Paste")').tap();
  await page.waitForTimeout(300);
  const sel = await box(page, '.viewport .selbar');
  check('copied ink is pasted where the finger was held', sel && Math.abs(sel.x - px) < 60 && Math.abs(sel.y - py) < 90, sel ? `toolbar at ${Math.round(sel.x)},${Math.round(sel.y)}` : 'nothing selected');
  await page.keyboard.press('Escape');

  // ---------------------------------------------------------- highlighter: words stay readable, strength can be changed
  await page.click('button[title^="Highlighter –"] >> nth=0');
  await page.click('button[title^="Highlighter –"] >> nth=0'); // again: its settings
  const slider = page.locator('.popover label:has-text("Strength") input[type="range"]');
  check('highlighter has a Strength slider', (await slider.count()) === 1);
  await slider.fill('0.2');
  await page.waitForTimeout(400);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('biblenotes.prefs.v1')).highlighters[0].opacity);
  check('strength is remembered', Math.abs(stored - 0.2) < 0.001, String(stored));
  await page.keyboard.press('Escape');
  await page.mouse.click(vp.x + 10, vp.y + 10).catch(() => {}); // close the popover
  await page.click('button[title^="Highlighter –"] >> nth=0').catch(() => {});

  // highlight across the verse text and over empty paper
  const vb = await box(page, '.item-text.verse .body');
  const ly = vb.y + 12;
  await pen(cdp, Array.from({ length: 30 }, (_, i) => [vb.x + 4 + i * 10, ly]));
  await page.waitForTimeout(300);
  const blend = await page.evaluate(() => getComputedStyle(document.querySelector('canvas.hl-ink')).mixBlendMode);
  check('highlights are blended like a real highlighter', blend === 'multiply', blend);
  const dark = await darkest(page, { x: vb.x + 10, y: ly - 6, width: 260, height: 12 });
  check('words under the highlight stay dark and readable', dark < 60, `darkest pixel ${dark}`);
  const ex = vp.x + vp.width - 260;
  await pen(cdp, Array.from({ length: 20 }, (_, i) => [ex + i * 10, vp.y + 600]));
  await page.waitForTimeout(300);
  const [r, g, b] = await pixel(page, ex + 90, vp.y + 600);
  check('a weaker strength gives a lighter colour', r > 240 && g > 235 && b > 185 && b < 240, `rgb(${r},${g},${b})`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/touch-highlight.png` });

  // the strength is saved with the stroke
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(1200);
  await page.reload();
  await page.waitForSelector('.item-text.verse');
  await page.waitForTimeout(600);
  const [r2, g2, b2] = await pixel(page, ex + 90, vp.y + 600);
  check('strength is kept after reopening the note', Math.abs(b2 - b) < 6, `rgb(${r2},${g2},${b2}) vs rgb(${r},${g},${b})`);

  // on black paper the highlight lightens instead of darkening
  await page.click('button[title="Page lines & paper"]');
  await page.click('.pagemenu button:has-text("Black")');
  await page.waitForTimeout(300);
  const blend2 = await page.evaluate(() => getComputedStyle(document.querySelector('canvas.hl-ink')).mixBlendMode);
  check('on black paper highlights use a light blend', blend2 === 'screen', blend2);
  const darkText = await darkest(page, { x: vb.x + 10, y: ly - 6, width: 260, height: 12 });
  void darkText;
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/touch-highlight-black.png` });
  await page.click('.pagemenu button:has-text("White")').catch(() => {});

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})();
