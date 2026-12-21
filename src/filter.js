// One Euro filter (Casiez et al. 2012): smooths jitter when still, stays quick when moving.
const alpha = (cutoff, dt) => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

export class OneEuro {
  constructor({ minCutoff = 1, beta = 0, dCutoff = 1 } = {}) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.x = null; this.dx = 0;
  }
  reset() { this.x = null; this.dx = 0; }
  filter(value, dt) {
    if (this.x === null || !(dt > 0)) { this.x = value; this.dx = 0; return value; }
    const d = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (d - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

export class OneEuro3 {
  constructor(opts) { this.f = [new OneEuro(opts), new OneEuro(opts), new OneEuro(opts)]; }
  set(opts) { for (const f of this.f) Object.assign(f, opts); }
  reset() { for (const f of this.f) f.reset(); }
  filter(v, dt) {
    return { x: this.f[0].filter(v.x, dt), y: this.f[1].filter(v.y, dt), z: this.f[2].filter(v.z, dt) };
  }
}

// Tracking results arrive ~15-30 times a second while the screen redraws ~60. Between results
// the position is extrapolated from its recent velocity (capped), so motion has no steps.
export class Predictor {
  constructor(maxLeadMs = 90) { this.maxLeadMs = maxLeadMs; this.reset(); }
  reset() { this.last = null; this.tLast = 0; this.vel = { x: 0, y: 0, z: 0 }; this.interval = 50; }
  push(p, now) {
    const gap = now - this.tLast;
    if (this.last && gap > 0 && gap < 300) {
      const d = gap / 1000;
      for (const k of ['x', 'y', 'z']) this.vel[k] += ((p[k] - this.last[k]) / d - this.vel[k]) * 0.5;
      this.interval += (gap - this.interval) * 0.2;
    } else {
      this.vel = { x: 0, y: 0, z: 0 };
    }
    this.last = { x: p.x, y: p.y, z: p.z };
    this.tLast = now;
  }
  sample(now) {
    if (!this.last) return null;
    const lead = Math.min(Math.max(0, now - this.tLast), this.interval * 1.5, this.maxLeadMs) / 1000;
    return { x: this.last.x + this.vel.x * lead, y: this.last.y + this.vel.y * lead, z: this.last.z + this.vel.z * lead };
  }
}
