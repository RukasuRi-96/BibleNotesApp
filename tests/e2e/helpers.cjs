// Shared steps for the end-to-end tests.

/**
 * After "Insert into note" (or "All versions"): tap a free spot on the page with the mouse,
 * near the top left, below any blocks already there. Returns the page point that was tapped.
 */
async function placeVerse(page, opts = {}) {
  await page.waitForSelector('.placebar');
  const pt = await page.evaluate(({ dx, dy }) => {
    const vp = document.querySelector('.viewport').getBoundingClientRect();
    const boxes = [...document.querySelectorAll('.world .item')].map((e) => e.getBoundingClientRect());
    const x = vp.left + dx;
    let y = vp.top + dy;
    for (let i = 0; i < 40; i++) {
      const hit = boxes.find((b) => x < b.right && x + 460 > b.left && y - 12 < b.bottom && y + 90 > b.top);
      if (!hit) break;
      y = hit.bottom + 30;
    }
    return { x, y };
  }, { dx: opts.dx ?? 40, dy: opts.dy ?? 70 });
  await page.mouse.click(pt.x, pt.y);
  await page.waitForSelector('.placebar', { state: 'detached' });
  return pt;
}

module.exports = { placeVerse };
