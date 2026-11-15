// Pen input filtering for smooth ink without lag.
//
// A "One Euro" filter (Casiez et al.) adapts to the pen's speed: when the pen moves
// slowly it smooths strongly (hiding the tiny jitter of the digitizer), when it moves
// fast it hardly smooths at all (so the ink stays right at the pen tip).
// Coordinates are in screen pixels, time in milliseconds.

function alpha(cutoffHz: number, dtSec: number) {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dtSec);
}

export interface InkFilterOptions {
  /** smoothing at very low speed (Hz) – lower = smoother */
  minCutoff: number;
  /** how quickly smoothing fades as the pen speeds up (per px/s) */
  beta: number;
  /** time window for measuring the pen's speed (ms) – long enough that jitter cannot fake speed */
  speedWindow: number;
}

/** Settings → Ink smoothing: 0 off (raw pen), 1 light (default), 2 strong */
export const SMOOTHING: (InkFilterOptions | null)[] = [
  null,
  { minCutoff: 3.5, beta: 0.08, speedWindow: 24 },
  { minCutoff: 1.5, beta: 0.04, speedWindow: 32 },
];

export const DEFAULT_FILTER = SMOOTHING[1]!;

export class InkFilter {
  private x = 0;
  private y = 0;
  private p = 0.5;
  private t = -1;
  /** recent raw samples: t, x, y */
  private recent: number[] = [];

  /** `null` = no position smoothing (the raw pen samples are used) */
  constructor(private o: InkFilterOptions | null = DEFAULT_FILTER) {}

  /** feed one raw sample, get the filtered position and pressure back */
  next(rx: number, ry: number, rp: number, tMs: number): [number, number, number] {
    const r = this.recent;
    r.push(tMs, rx, ry);
    // keep one sample older than the window, so speed is always measured over >= the window
    const win = this.o?.speedWindow ?? 24;
    while (r.length > 6 && tMs - r[3] >= win) r.splice(0, 3);
    if (this.t < 0) {
      this.t = tMs;
      this.x = rx;
      this.y = ry;
      this.p = rp;
      return [rx, ry, rp];
    }
    const dt = Math.min(0.05, Math.max(0.001, (tMs - this.t) / 1000));
    this.t = tMs;
    this.p += 0.35 * (rp - this.p);
    if (!this.o) return [rx, ry, this.p];
    const span = Math.max(1, tMs - r[0]) / 1000;
    const speed = Math.hypot(rx - r[1], ry - r[2]) / span;
    const a = alpha(this.o.minCutoff + this.o.beta * speed, dt);
    // (pressure is smoothed above so the line width does not flicker)
    this.x += a * (rx - this.x);
    this.y += a * (ry - this.y);
    return [this.x, this.y, this.p];
  }
}
