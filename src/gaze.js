// Gaze -> which shape you're looking at. Pure logic, no DOM (unit-tested in Node).
// Webcam gaze is rough (a few cm on screen), so instead of an exact ray hit the
// shape whose on-screen outline is nearest to the gaze point wins, with a short
// dwell so a single noisy sample doesn't flip the highlight.

// targets: [{ id, x, y, r }] in screen px (centre + on-screen radius).
// Returns { id, score } of the best target within tolerance, or null.
export function pickTarget(targets, gx, gy, tolerancePx) {
  let best = null;
  for (const t of targets) {
    const score = Math.hypot(t.x - gx, t.y - gy) - t.r; // <= 0 means inside the outline
    if (score <= tolerancePx && (!best || score < best.score)) best = { id: t.id, score };
  }
  return best;
}

export class GazeSelector {
  constructor({ dwellMs = 200, releaseMs = 350 } = {}) {
    this.dwellMs = dwellMs; this.releaseMs = releaseMs;
    this.target = null;      // current highlighted id
    this.candidate = null;   // id waiting out the dwell
    this.since = 0;          // when the candidate (or the miss) started
    this.missSince = 0;
  }
  reset() { this.target = this.candidate = null; this.since = this.missSince = 0; }
  update(hit, now) {
    const id = hit ? hit.id : null;
    if (id === this.target) { this.candidate = null; this.missSince = 0; return this.target; }
    if (id === null) {
      // Looking at nothing: keep the highlight a moment, then let go.
      this.candidate = null;
      if (this.target !== null) {
        if (!this.missSince) this.missSince = now;
        if (now - this.missSince >= this.releaseMs) { this.target = null; this.missSince = 0; }
      }
      return this.target;
    }
    this.missSince = 0;
    if (id !== this.candidate) { this.candidate = id; this.since = now; }
    if (now - this.since >= this.dwellMs) { this.target = id; this.candidate = null; }
    return this.target;
  }
}

// The 9 calibration dots, as fractions of the screen. Center first, then around.
export const CALIB_POINTS = [
  [0.5, 0.5], [0.1, 0.12], [0.5, 0.12], [0.9, 0.12], [0.9, 0.5],
  [0.9, 0.88], [0.5, 0.88], [0.1, 0.88], [0.1, 0.5],
];

// ---------- per-person gaze model ----------
// Ridge regression from gaze features to a screen point (0..1 in x and y),
// fitted on calibration samples plus taps during use. Features are standardised
// so one ridge strength works for all of them.
function solve(A, B) {
  // Gauss-Jordan on a small d x d system with k right-hand sides.
  const d = A.length, k = B[0].length;
  const M = A.map((row, i) => [...row, ...B[i]]);
  for (let c = 0; c < d; c++) {
    let p = c;
    for (let r = c + 1; r < d; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const piv = M[c][c] || 1e-12;
    for (let j = c; j < d + k; j++) M[c][j] /= piv;
    for (let r = 0; r < d; r++) {
      if (r === c) continue;
      const f = M[r][c];
      if (f) for (let j = c; j < d + k; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map((row) => row.slice(d));
}

export function ridgeFit(X, Y, lambda = 1) {
  const n = X.length, d = X[0].length, k = Y[0].length;
  const mean = Array(d).fill(0), std = Array(d).fill(0), my = Array(k).fill(0);
  for (const x of X) x.forEach((v, j) => { mean[j] += v / n; });
  for (const x of X) x.forEach((v, j) => { std[j] += (v - mean[j]) ** 2 / n; });
  for (let j = 0; j < d; j++) std[j] = Math.sqrt(std[j]) || 1;
  for (const y of Y) y.forEach((v, j) => { my[j] += v / n; });
  const A = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => (i === j ? lambda : 0)));
  const B = Array.from({ length: d }, () => Array(k).fill(0));
  for (let s = 0; s < n; s++) {
    const z = X[s].map((v, j) => (v - mean[j]) / std[j]);
    for (let i = 0; i < d; i++) {
      for (let j = 0; j < d; j++) A[i][j] += z[i] * z[j];
      for (let j = 0; j < k; j++) B[i][j] += z[i] * (Y[s][j] - my[j]);
    }
  }
  return { mean, std, my, W: solve(A, B) };
}

export function ridgePredict(m, x) {
  const z = x.map((v, j) => (v - m.mean[j]) / m.std[j]);
  return m.my.map((b, j) => b + z.reduce((s, zi, i) => s + zi * m.W[i][j], 0));
}

export class GazeModel {
  constructor({ lambda = 1, maxTaps = 40 } = {}) {
    this.lambda = lambda; this.maxTaps = maxTaps;
    this.calib = []; this.taps = []; this.m = null; this.error = null;
  }
  reset() { this.calib = []; this.taps = []; this.m = null; this.error = null; }
  get ready() { return !!this.m; }
  get count() { return this.calib.length + this.taps.length; }
  // f = features, t = target outputs, x = anything the caller wants kept with the sample.
  addCalib(f, t, x = null) { this.calib.push({ f, t, x }); }
  // A tap is a strong hint (you look where you tap): it counts three times.
  addTap(f, t, x = null) {
    this.taps.push({ f, t, x });
    if (this.taps.length > this.maxTaps) this.taps.shift();
    if (this.m) this.fit();
  }
  fit() {
    const rows = [...this.calib, ...this.taps.flatMap((s) => [s, s, s])];
    if (rows.length < 12) return false;
    this.m = ridgeFit(rows.map((r) => r.f), rows.map((r) => r.t), this.lambda);
    // Average miss on the calibration samples, in output units.
    let e = 0;
    for (const r of this.calib) { const p = ridgePredict(this.m, r.f); e += Math.hypot(p[0] - r.t[0], p[1] - r.t[1]); }
    this.error = this.calib.length ? e / this.calib.length : null;
    return true;
  }
  predict(f) { return this.m ? ridgePredict(this.m, f) : null; }
}
