// More end-to-end checks: module catalogue, pictures, touch gestures, moving a selection.
//   node tests/e2e/features.cjs [http://127.0.0.1:1499] [screenshot-dir]

const { chromium } = require('playwright');
const zlib = require('zlib');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const SHOTS = process.argv[3] || null;
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
};

/** a real PNG (w×h gradient) so the picture pipeline has something to decode */
function makePng(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = (x * 255) / w;
      raw[o + 1] = (y * 255) / h;
      raw[o + 2] = 160;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function pen(cdp, pts) {
  const ev = (type, [x, y], buttons) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen', force: 0.5 });
  await ev('mousePressed', pts[0], 1);
  for (const p of pts.slice(1)) await ev('mouseMoved', p, 1);
  await ev('mouseReleased', pts[pts.length - 1], 0);
}

const transform = (page) => page.evaluate(() => document.querySelector('.world').style.transform);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  await page.goto(BASE);
  await page.waitForSelector('.v[data-v="1"]');
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(600);
  const vp = await page.locator('.viewport').boundingBox();

  // ---------------------------------------------------------- module catalogue
  await page.click('button[title^="Bible modules"]');
  await page.click('.tabs button:has-text("Download from MySword")');
  await page.waitForSelector('.dialog h3:has-text("Bibles –")', { timeout: 30000 }).catch(() => {});
  const groups = await page.locator('.dialog h3').allTextContents();
  check('MySword catalogue loads and groups by language', groups.some((g) => g.includes('German')), `${groups.length} groups`);
  const neu = page.locator('.mod:has-text("NeÜ")').first();
  check('NeÜ is offered in the recommended list', (await neu.count()) > 0);
  await page.fill('.dialog .filter', 'Luther');
  const lutherRows = await page.locator('.dialog .mod').count();
  check('catalogue filter works', lutherRows >= 1, `${lutherRows} rows for "Luther"`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/f-modules.png` });
  await page.click('.dialog button[title="Close"]');

  // ---------------------------------------------------------- pictures
  const png = makePng(2400, 1600);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('button[title="Insert picture"]')]);
  await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
  await page.waitForSelector('.item-image', { timeout: 5000 });
  const img = await page.locator('.item-image').boundingBox();
  check('picture inserted and scaled to fit', img && img.width <= 521 && img.width > 100, img ? `${Math.round(img.width)}×${Math.round(img.height)}` : '');
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(800);
  const listing = await page.evaluate(async () => (await fetch('/api/call/notes_list', { method: 'POST', body: '{}' })).json());
  const newest = listing.entries.filter((e) => !e.isDir).sort((a, b) => b.modified - a.modified)[0];
  check('large photo is compressed in the note', newest.size < png.length / 3, `PNG ${png.length} bytes -> note ${newest.size} bytes`);

  // ---------------------------------------------------------- moving a selection
  await page.click('button[title^="Pen –"] >> nth=0');
  await pen(cdp, Array.from({ length: 20 }, (_, i) => [vp.x + 600 + i * 6, vp.y + 600 + Math.sin(i) * 8]));
  await page.click('button[title="Select / lasso"]');
  await pen(cdp, [[vp.x + 580, vp.y + 570], [vp.x + 740, vp.y + 570], [vp.x + 740, vp.y + 640], [vp.x + 580, vp.y + 640], [vp.x + 580, vp.y + 570]]);
  await page.waitForSelector('.selbar');
  const selBefore = await page.locator('.selbar').boundingBox();
  await pen(cdp, Array.from({ length: 10 }, (_, i) => [vp.x + 650, vp.y + 605 + i * 10]));
  await page.waitForTimeout(100);
  const selAfter = await page.locator('.selbar').boundingBox();
  check('dragging a selection moves it', selAfter.y > selBefore.y + 60, `${Math.round(selBefore.y)} -> ${Math.round(selAfter.y)}`);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');

  // ---------------------------------------------------------- touch: one finger scrolls, two fingers zoom
  await page.click('button[title^="Pen –"] >> nth=0');
  await page.waitForTimeout(700); // touches right after pen use are treated as the resting palm
  const t0 = await transform(page);
  const cx = vp.x + 300,
    cy = vp.y + 500;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx, y: cy - i * 25, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const t1 = await transform(page);
  check('one finger scrolls the page (does not draw)', t1 !== t0, `${t0} -> ${t1}`);
  // palm rejection: a touch while the pen is near the screen is ignored
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy, button: 'none', buttons: 0, pointerType: 'pen' });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 3 }] });
  for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx, y: cy - i * 25, id: 3 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('palm is ignored while the pen hovers', (await transform(page)) === t1);
  await page.waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 50, y: cy, id: 1 }, { x: cx + 50, y: cy, id: 2 }] });
  for (let i = 1; i <= 8; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 50 - i * 12, y: cy, id: 1 }, { x: cx + 50 + i * 12, y: cy, id: 2 }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const pct = (await page.locator('.zoombox .pct').textContent()).trim();
  check('two-finger pinch zooms', parseInt(pct, 10) > 150, pct);

  // ---------------------------------------------------------- Ctrl+wheel zoom and wheel scroll
  await page.click('.zoombox .pct');
  await page.mouse.move(vp.x + 300, vp.y + 300);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  const pct2 = (await page.locator('.zoombox .pct').textContent()).trim();
  check('Ctrl + mouse wheel zooms', parseInt(pct2, 10) > 100, pct2);

  // ---------------------------------------------------------- dictionary in a narrow pane
  await page.click('button[title="Show Strong’s numbers"]');
  await page.locator('.pane >> nth=0 >> .sn').first().click();
  await page.waitForSelector('.dict .entry');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/f-dict.png` });

  // ---------------------------------------------------------- dark theme renders
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/f-dark.png` });

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
