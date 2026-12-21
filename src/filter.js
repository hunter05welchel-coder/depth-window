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
