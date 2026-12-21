// Pure math, no DOM: runs in the browser and in Node tests.

// MediaPipe Face Landmarker (478 points): iris centres are 468 and 473, each
// followed by 4 points around the iris (right, top, left, bottom).
export const IRIS_A = 468;
export const IRIS_B = 473;
// Distance method from True3D Labs' Window Mode (MIT, github.com/True3DLabs/WindowMode):
// the human iris is ~11.7 mm across for nearly everyone, so its size in the image
// gives the distance. Their code averages the two diameter *vectors*, which shrinks
// the size by ~1.4x; here each diameter is measured as a length and the larger one
// is used (turning or tilting the head only ever makes an iris look smaller).
export const IRIS_DIAMETER_CM = 1.17;

export function irisSizePx(lm, idx, vw, vh) {
  const e = [lm[idx + 1], lm[idx + 2], lm[idx + 3], lm[idx + 4]];
  if (e.some((p) => !p)) return 0;
  const d1 = Math.hypot((e[0].x - e[2].x) * vw, (e[0].y - e[2].y) * vh);
  const d2 = Math.hypot((e[1].x - e[3].x) * vw, (e[1].y - e[3].y) * vh);
  return Math.max(d1, d2);
}

// Eye midpoint in cm, camera space but in SCREEN axes (+x = screen right, +y = up,
// z = distance from the camera), given a distance for the eyes.
export function eyeAtDistance(lm, vw, vh, f, z) {
  const a = lm[IRIS_A], b = lm[IRIS_B];
  const cx = ((a.x + b.x) / 2) * vw, cy = ((a.y + b.y) / 2) * vh;
  // Front camera image is unmirrored: moving to your right moves you to image-left.
  return { x: (-(cx - vw / 2) * z) / f, y: (-(cy - vh / 2) * z) / f, z };
}

// Per-eye iris distance, each smoothed with True3D's exponential decay
// (1 - 0.99^dt per ms, ~100 ms time constant), then the nearer eye wins
// because the farther-looking one is the one turned away.
export class IrisEye {
  constructor() { this.da = null; this.db = null; }
  reset() { this.da = this.db = null; }
  update(lm, vw, vh, dfovDeg, dtMs) {
    if (!lm || !lm[IRIS_A] || !lm[IRIS_B]) return null;
    const f = focalPx(vw, vh, dfovDeg);
    const sa = irisSizePx(lm, IRIS_A, vw, vh), sb = irisSizePx(lm, IRIS_B, vw, vh);
    if (!(sa > 0.5) || !(sb > 0.5)) return null;
    const ta = (f * IRIS_DIAMETER_CM) / sa, tb = (f * IRIS_DIAMETER_CM) / sb;
    const k = this.da === null || !(dtMs > 0) ? 1 : 1 - Math.pow(0.99, dtMs);
    this.da = this.da === null ? ta : this.da + (ta - this.da) * k;
    this.db = this.db === null ? tb : this.db + (tb - this.db) * k;
    return eyeAtDistance(lm, vw, vh, f, Math.min(this.da, this.db));
  }
}

export function focalPx(vw, vh, dfovDeg) {
  return Math.hypot(vw, vh) / 2 / Math.tan((dfovDeg * Math.PI) / 360);
}

// Where the camera sits relative to the screen centre (cm, screen axes).
// angle = screen.orientation.angle on phones; desktop webcams sit above the top edge.
export function cameraOffset(kind, angle, W, H, gap) {
  if (kind === 'phone') {
    if (angle === 90) return { x: -W / 2 - gap, y: 0 };
    if (angle === 270) return { x: W / 2 + gap, y: 0 };
    if (angle === 180) return { x: 0, y: -H / 2 - gap };
  }
  return { x: 0, y: H / 2 + gap };
}

// Eye in camera space -> eye relative to the screen centre, with recenter offset and strength.
export function eyeToScreen(eyeCam, camOff, center, strength) {
  const x = eyeCam.x + camOff.x - center.x;
  const y = eyeCam.y + camOff.y - center.y;
  return { x: x * strength, y: y * strength, z: eyeCam.z };
}

// Off-axis frustum through a W x H screen centred at the origin in plane z = 0,
// seen from an eye at (x, y, z), z > 0. Values are at the near plane.
export function frustum(eye, W, H, near) {
  const s = near / eye.z;
  return {
    left: (-W / 2 - eye.x) * s,
    right: (W / 2 - eye.x) * s,
    bottom: (-H / 2 - eye.y) * s,
    top: (H / 2 - eye.y) * s,
  };
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
