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
