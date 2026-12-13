// Finger use on the note page: tapping a verse block keeps its toolbar, touch-and-hold
// offers Paste, and the highlighter keeps the words under it readable.
//   node tests/e2e/touch.cjs [http://127.0.0.1:1499] [screenshot-dir]

const { chromium } = require('playwright');
const { placeVerse } = require('./helpers.cjs');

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
  await placeVerse(page);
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
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/touch-highlight-black.png` });
  await page.click('.pagemenu button:has-text("White")').catch(() => {});

  // ---------------------------------------------------------- pictures and blocks: the finger moves and resizes, the pen writes
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(700);
  await page.click('button[title^="Pen –"] >> nth=0');
  const pngBytes = await page.evaluate(async () => {
    const c = new OffscreenCanvas(400, 300);
    const x = c.getContext('2d');
    x.fillStyle = '#4a7bd0';
    x.fillRect(0, 0, 400, 300);
    x.fillStyle = '#f2c94c';
    x.fillRect(100, 80, 200, 140);
    return Array.from(new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()));
  });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('button[title="Insert picture"]')]);
  await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(pngBytes) });
  await page.waitForSelector('.item-image');
  const imgPos = () => page.evaluate(() => {
    const el = document.querySelector('.item-image');
    return { x: parseFloat(el.style.left), y: parseFloat(el.style.top), w: parseFloat(el.style.width), h: parseFloat(el.style.height) };
  });
  const i0 = await imgPos();
  let ib = await box(page, '.item-image');

  // the pen writes over a picture without moving it
  await page.click('.titlebox input');
  await page.keyboard.press('Escape');
  await pen(cdp, Array.from({ length: 12 }, (_, i) => [ib.x + 40 + i * 12, ib.y + 40 + i * 8]));
  await page.waitForTimeout(150);
  const i1 = await imgPos();
  check('the pen does not move a picture', i1.x === i0.x && i1.y === i0.y);
  check('…no selection appears either', (await page.locator('.viewport .selbar').count()) === 0);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(800);

  // a finger drag on a picture that is not selected scrolls the page
  const fingerDrag = async (from, to, steps = 10) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from[0], y: from[1], id: 1 }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from[0] + ((to[0] - from[0]) * i) / steps, y: from[1] + ((to[1] - from[1]) * i) / steps, id: 1 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(150);
  };
  ib = await box(page, '.item-image');
  await fingerDrag([ib.x + 50, ib.y + 50], [ib.x + 50, ib.y + 20]);
  const i2 = await imgPos();
  check('a finger drag on an unselected picture scrolls instead of moving it', i2.x === i0.x && i2.y === i0.y);

  // tap selects; drag moves; the round handle resizes (keeping its shape)
  ib = await box(page, '.item-image');
  await fingerTap(cdp, ib.x + 60, ib.y + 60);
  await page.waitForTimeout(300);
  check('finger tap selects the picture', (await page.locator('.viewport .selbar').count()) === 1);
  await fingerDrag([ib.x + 60, ib.y + 60], [ib.x + 180, ib.y + 140]);
  const i3 = await imgPos();
  check('the finger moves a selected picture', Math.abs(i3.x - i0.x - 120) < 3 && Math.abs(i3.y - i0.y - 80) < 3, `moved by ${Math.round(i3.x - i0.x)},${Math.round(i3.y - i0.y)}`);
  ib = await box(page, '.item-image');
  await fingerDrag([ib.x + ib.width - 4, ib.y + ib.height - 4], [ib.x + ib.width + 116, ib.y + ib.height - 4]);
  const i4 = await imgPos();
  check('the finger resizes a selected picture by its corner', i4.w > i3.w + 100, `${Math.round(i3.w)} -> ${Math.round(i4.w)} px wide`);
  check('…keeping its shape', Math.abs(i4.w / i4.h - i3.w / i3.h) < 0.01, `${(i3.w / i3.h).toFixed(3)} vs ${(i4.w / i4.h).toFixed(3)}`);
  check('…and its top-left corner', Math.abs(i4.x - i3.x) < 1 && Math.abs(i4.y - i3.y) < 1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/touch-picture-resized.png` });
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  check('resizing can be undone', Math.abs((await imgPos()).w - i3.w) < 0.5);
  await page.keyboard.press('Escape');

  // verse blocks: only the dots in the top-left corner move them; the width handle still works
  await page.fill('input[aria-label="Go to reference"]', 'Psalm 23:1-6');
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  await page.waitForSelector('.pane >> nth=0 >> .v[data-v="6"].sel');
  await page.click('button:has-text("Insert into note")');
  await placeVerse(page);
  await page.waitForSelector('.item-text.verse');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  const vpos = () => page.evaluate(() => {
    const el = document.querySelector('.item-text.verse');
    return { x: parseFloat(el.style.left), y: parseFloat(el.style.top), w: parseFloat(el.style.width) };
  });
  const q0 = await vpos();
  const vr = await box(page, '.item-text.verse .vref');
  await fingerDrag([vr.x + 40, vr.y + vr.height / 2], [vr.x + 40, vr.y + vr.height / 2 + 150]);
  const qa = await vpos();
  check('dragging the reference with a finger does not move the block', qa.x === q0.x && qa.y === q0.y);
  let vbody = await box(page, '.item-text.verse .body');
  await fingerTap(cdp, vbody.x + 60, vbody.y + 20);
  await page.waitForTimeout(300);
  check('a finger tap selects it', (await page.locator('.viewport .selbar').count()) === 1);
  vbody = await box(page, '.item-text.verse .body');
  await fingerDrag([vbody.x + 60, vbody.y + 20], [vbody.x + 60, vbody.y + 170]);
  const qb = await vpos();
  check('even selected, dragging its text does not move it', qb.x === q0.x && qb.y === q0.y);
  await page.keyboard.press('Escape');
  const wgb = await box(page, '.item-text.verse .wgrip');
  await fingerDrag([wgb.x + 7, wgb.y + 7], [wgb.x + 127, wgb.y + 7]);
  const qw = await vpos();
  check('the finger changes the width of a verse block', qw.w > q0.w + 100, `${Math.round(q0.w)} -> ${Math.round(qw.w)}`);
  const grip = await box(page, '.item-text.verse .vgrip');
  check('the dots are in the top-left corner', grip && Math.abs(grip.x - (await box(page, '.item-text.verse')).x) < 4);
  await fingerDrag([grip.x + grip.width / 2, grip.y + grip.height / 2], [grip.x + grip.width / 2, grip.y + grip.height / 2 + 150]);
  const q1 = await vpos();
  check('the finger moves a verse block by its dots', Math.abs(q1.y - q0.y - 150) < 3, `moved by ${Math.round(q1.y - q0.y)}`);
  const q2 = q1;

  // two fingers while moving: the move is dropped and the page zooms
  const gp2 = await box(page, ".item-text.verse .vgrip");
  const gx = gp2.x + gp2.width / 2,
    gy = gp2.y + gp2.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: gx, y: gy, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: gx, y: gy + 50, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: gx, y: gy + 50, id: 1 }, { x: gx + 160, y: gy + 50, id: 2 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: gx - 20, y: gy + 50, id: 1 }, { x: gx + 200, y: gy + 50, id: 2 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(200);
  const q3 = await vpos();
  check('a second finger cancels the move (the page zooms instead)', Math.abs(q3.y - q2.y) < 1 && Math.abs(q3.x - q2.x) < 1, `${q2.x},${q2.y} -> ${q3.x},${q3.y}`);
  await page.click('button[title^="Zoom"] >> nth=0').catch(() => {});
  await page.evaluate(() => document.querySelector('.titlebox input')?.focus());
  await page.keyboard.press('Control+Home');
  await page.waitForTimeout(800);

  // ---------------------------------------------------------- open / shrink / close a verse block
  const vstate = () => page.evaluate(() => {
    const el = document.querySelector('.item-text.verse');
    return { h: el.getBoundingClientRect().height, short: el.classList.contains('short'), closed: el.classList.contains('closed') };
  });
  const tapOn = async (sel) => {
    const b = await box(page, sel);
    await fingerTap(cdp, b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(250);
  };
  const s0 = await vstate();
  await tapOn('.item-text.verse .vbtn[aria-label="Shrink to a few lines"]');
  const s1 = await vstate();
  check('a verse block can be shrunk to a few lines', s1.short && s1.h < s0.h - 60, `${Math.round(s0.h)} -> ${Math.round(s1.h)} px`);
  await tapOn('.item-text.verse .vbtn[aria-label="Close"]');
  const s2 = await vstate();
  check('…and closed to just its reference', s2.closed && s2.h < s1.h - 20 && s2.h < 50, `${Math.round(s2.h)} px`);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  check('closing can be undone', (await vstate()).short);
  await tapOn('.item-text.verse .vbtn[aria-label="Show the whole passage"]');
  const s3 = await vstate();
  check('…and opened again', !s3.short && !s3.closed && Math.abs(s3.h - s0.h) < 2, `${Math.round(s3.h)} px`);

  // the selection toolbar has the same buttons
  vbody = await box(page, '.item-text.verse .body');
  await fingerTap(cdp, vbody.x + 60, vbody.y + 20);
  await page.waitForTimeout(300);
  await page.locator('.viewport .selbar button[title="Close (show only the reference)"]').tap();
  await page.waitForTimeout(250);
  check('the toolbar can close it', (await vstate()).closed);
  const selBox = await box(page, '.viewport .selbar');
  check('the toolbar stays with the closed block', !!selBox);

  // the pen writes over the buttons instead of pressing them
  await page.keyboard.press('Escape');
  await tapOn('.titlebox input').catch(() => {});
  const ob = await box(page, '.item-text.verse .vbtn[aria-label="Open"]');
  await pen(cdp, [[ob.x + ob.width / 2, ob.y + ob.height / 2], [ob.x + ob.width / 2 + 1, ob.y + ob.height / 2]]);
  await page.waitForTimeout(200);
  check('a pen tap on the buttons does not open it', (await vstate()).closed);
  await page.keyboard.press('Control+z');

  // the state is saved with the note
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(1200);
  await page.reload();
  await page.waitForSelector('.item-text.verse');
  await page.waitForTimeout(500);
  check('a closed verse stays closed after reopening the note', (await vstate()).closed);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/touch-verse-closed.png` });

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})();
