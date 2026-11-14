import { describe, expect, it } from 'vitest';
import { InkFilter } from '../../src/lib/ink/smooth';

// deterministic noise
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
}

describe('pen input filter', () => {
  it('removes digitizer jitter when the pen moves slowly', () => {
    const f = new InkFilter();
    const r = rng(3);
    let rawDev = 0,
      outDev = 0;
    for (let i = 0; i < 480; i++) {
      // 240 Hz, 30 px/s horizontal line with ±0.5 px jitter
      const t = (i * 1000) / 240;
      const x = (30 * t) / 1000;
      const y = 100 + r();
      const [, fy] = f.next(x, y, 0.5, t);
      if (i > 20) {
        rawDev += Math.abs(y - 100);
        outDev += Math.abs(fy - 100);
      }
    }
    expect(outDev).toBeLessThan(rawDev * 0.45);
  });

  it('keeps up with a fast stroke (little lag)', () => {
    const f = new InkFilter();
    let lag = 0;
    for (let i = 0; i < 120; i++) {
      const t = (i * 1000) / 240;
      const x = (600 * t) / 1000; // 600 px/s – quick handwriting
      const [fx] = f.next(x, 0, 0.5, t);
      lag = x - fx;
    }
    expect(lag).toBeLessThan(2.5);
  });

  it('first sample passes through unchanged', () => {
    expect(new InkFilter().next(10, 20, 0.7, 0)).toEqual([10, 20, 0.7]);
  });
});
