// Compare: tap a verse, then "Compare", to see it in other Bible versions. The versions shown
// can be chosen in the pop-out and in Settings.
//   node tests/e2e/compare.cjs [http://127.0.0.1:1499] [screenshot-dir]

const { chromium } = require('playwright');
const { placeVerse } = require('./helpers.cjs');

const BASE = process.argv[2] || 'http://127.0.0.1:1499';
const SHOTS = process.argv[3] || '';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  – ' + detail : ''}`);
  if (!ok) failures++;
};

/** what the pop-out shows: the reference, the chips that are on, and each version's text */
const popout = (page) =>
  page.evaluate(() => {
    const c = document.querySelector('.compare');
    if (!c) return null;
    return {
      ref: c.querySelector('.ref')?.textContent.trim(),
      chips: [...c.querySelectorAll('.chip')].map((b) => ({ name: b.textContent.trim(), on: b.getAttribute('aria-pressed') === 'true' })),
      versions: [...c.querySelectorAll('.ver')].map((v) => ({
        name: v.querySelector('.vhead b').textContent.trim(),
        text: v.querySelector('.text').textContent.replace(/\s+/g, ' ').trim(),
        sups: [...v.querySelectorAll('.text sup')].map((s) => s.textContent),
        gaps: v.querySelectorAll('.text p.gap').length,
      })),
    };
  });
const shownNames = async (page) => (await popout(page)).versions.map((v) => v.name);
const savedChoice = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('biblenotes.prefs.v1') || '{}').compareVersions ?? null);

async function gotoRef(page, ref, lastVerse) {
  await page.fill('input[aria-label="Go to reference"]', ref);
  await page.press('input[aria-label="Go to reference"]', 'Enter');
  await page.waitForSelector(`.pane >> nth=0 >> .v[data-v="${lastVerse}"].sel`, { timeout: 5000 });
}
/** tap a verse in the first pane, scrolled to the top so the pop-out does not cover it */
async function tapVerse(page, v) {
  await page.evaluate((v) => document.querySelector(`.pane .v[data-v="${v}"]`).scrollIntoView({ block: 'start' }), v);
  await page.waitForTimeout(150);
  await page.locator(`.pane >> nth=0 >> .v[data-v="${v}"]`).click();
}
const textOf = (page, name) => page.evaluate((n) => [...document.querySelectorAll('.compare .ver')].find((v) => v.querySelector('.vhead b').textContent.trim() === n)?.querySelector('.text').textContent ?? '', name);
const waitLoaded = (page) => page.waitForFunction(() => document.querySelector('.compare') && ![...document.querySelectorAll('.compare .ver .text')].some((t) => /Loading/.test(t.textContent)));

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector('canvas.ink');
  await page.keyboard.press('Control+n');
  await page.waitForTimeout(700);

  // ---------------------------------------------------------- tap a verse, then Compare
  await gotoRef(page, 'John 3:16', 16);
  check('the selection bar has a Compare button', (await page.locator('.selbar button:has-text("Compare")').count()) === 1);
  await page.click('.selbar button:has-text("Compare")');
  await page.waitForSelector('.compare');
  await waitLoaded(page);
  let c = await popout(page);
  check('the pop-out names the verse', c.ref === 'John 3:16', c.ref);
  const names = c.versions.map((v) => v.name);
  check('at first it shows every installed version', ['KJV', 'SCH51', 'BSB', 'NET'].every((n) => names.includes(n)) && c.chips.every((x) => x.on), names.join(' '));
  check('KJV text', /For God so loved the world/.test(await textOf(page, 'KJV')));
  check('Schlachter text', /Denn Gott hat die Welt so geliebt/.test(await textOf(page, 'SCH51')), (await textOf(page, 'SCH51')).slice(0, 50));
  check('BSB text', /one and only Son/.test(await textOf(page, 'BSB')));
  check('one verse is shown without a verse number', c.versions.every((v) => v.sups.length === 0));
  check('the Compare button shows it is open', (await page.getAttribute('.selbar button:has-text("Compare")', 'aria-pressed')) === 'true');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/compare.png`, clip: { x: 0, y: 0, width: 700, height: 900 } });

  // ---------------------------------------------------------- choosing versions in the pop-out
  await page.click('.compare .chip:text-is("NET")');
  await page.waitForTimeout(150);
  check('tapping a version hides it', !(await shownNames(page)).includes('NET'));
  check('… and the chip shows it is off', (await popout(page)).chips.find((x) => x.name === 'NET').on === false);
  await page.waitForTimeout(600); // preferences are saved shortly after a change
  const saved = await savedChoice(page);
  check('the choice is remembered', Array.isArray(saved) && !saved.includes('net.bbl.mybible') && saved.includes('kjv.bbl.mybible'), JSON.stringify(saved));
  await page.click('.compare .chip:text-is("NET")');
  await page.waitForTimeout(150);
  await waitLoaded(page);
  check('tapping it again shows it again', (await shownNames(page)).includes('NET') && /God loved the world/.test(await textOf(page, 'NET')));

  // ---------------------------------------------------------- choosing versions in Settings
  await page.click('button[title="Settings"]');
  const sec = page.locator('section.compare-set');
  check('Settings has "Compare versions"', (await sec.count()) === 1);
  const bsb = sec.locator('label:has(b:text-is("BSB")) input');
  check('Settings shows which versions are compared', (await bsb.isChecked()) === true);
  await bsb.uncheck();
  await page.click('.dialog button[title="Close"]');
  await page.waitForTimeout(150);
  check('a version switched off in Settings is not shown', !(await shownNames(page)).includes('BSB'), (await shownNames(page)).join(' '));
  check('… and its chip is off', (await popout(page)).chips.find((x) => x.name === 'BSB').on === false);

  // ---------------------------------------------------------- more verses follow the selection
  await tapVerse(page, 17);
  await waitLoaded(page);
  c = await popout(page);
  check('selecting another verse adds it', c.ref === 'John 3:16–17' && c.versions.every((v) => v.sups.join(',') === '16,17'), c.ref);
  await tapVerse(page, 18);
  await tapVerse(page, 17);
  await waitLoaded(page);
  c = await popout(page);
  check('verses that are not next to each other get "....."', c.ref === 'John 3:16,18' && c.versions.every((v) => v.gaps === 1 && v.sups.join(',') === '16,18'), c.ref);

  // ---------------------------------------------------------- copy and insert one version
  await page.click('.compare .ver[data-source="gersch.bbl.mybible"] button[aria-label="Copy SCH51"]');
  await page.waitForTimeout(200);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check('copy puts that version on the clipboard', /^John 3:16,18 \(SCH51\)\n16 Denn/.test(clip) && clip.includes('.....'), JSON.stringify(clip.slice(0, 50)));
  await page.click('.compare .ver[data-source="kjv.bbl.mybible"] button[aria-label="Insert KJV"]');
  await placeVerse(page);
  await page.waitForSelector('.item-text.verse');
  const block = await page.evaluate(() => {
    const el = document.querySelector('.item-text.verse');
    return { ref: el.querySelector('.vref').textContent.trim(), ver: el.querySelector('.vver').textContent.trim() };
  });
  check('insert puts that version into the note', block.ref === 'John 3:16,18' && block.ver === 'KJV', JSON.stringify(block));
  await page.waitForTimeout(300);
  check('the pop-out closes with the selection once placed', (await page.locator('.compare').count()) === 0);

  // ---------------------------------------------------------- insert every version shown
  await gotoRef(page, 'Psalm 23:1', 1);
  check('Compare stays closed for the next verse until asked', (await page.locator('.compare').count()) === 0);
  await page.click('.selbar button:has-text("Compare")');
  await waitLoaded(page);
  const count = (await shownNames(page)).length;
  await page.click('.compare button:has-text("Insert all")');
  await placeVerse(page);
  await page.waitForFunction((n) => document.querySelectorAll('.item-text.verse').length === 1 + n, count);
  const vers = await page.locator('.item-text.verse .vver').allTextContents();
  check('"Insert all" adds one block per version shown', vers.length === 1 + count, vers.map((v) => v.trim()).join(' '));

  // ---------------------------------------------------------- from the word menu, Esc and closing
  await gotoRef(page, 'John 3:5', 5);
  await page.locator('.selbar button[title="Clear selection"]').click();
  await page.locator('.pane >> nth=0 >> .v[data-v="5"]').click({ button: 'right' });
  await page.click('.wordmenu button:has-text("Compare verse 5")');
  await waitLoaded(page);
  check('the word menu opens Compare for that verse', (await popout(page)).ref === 'John 3:5');
  await page.keyboard.press('Escape');
  check('Esc closes the pop-out', (await page.locator('.compare').count()) === 0);
  await page.click('.selbar button:has-text("Compare")');
  await page.click('.compare button[title="Close"]');
  check('the close button closes it', (await page.locator('.compare').count()) === 0);

  check('no page errors', !errors.length, errors.join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})();
