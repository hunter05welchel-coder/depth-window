// Gaze features from MediaPipe face landmarks + head pose. Pure, no DOM.
//
// On a phone the eyes move only a few pixels in the camera image, so the pointer
// leans on where the HEAD points (Google Project Gameface's idea: the face is a
// steady pointer) and the iris position inside each eye fine-tunes it (the
// eye-feature approach WebGazer uses). A per-person calibration (ridge
// regression in gaze.js) learns how these map to the screen, so exact signs and
// scales here don't matter, only that each feature moves consistently.

// MediaPipe face mesh indices. "Right" = the person's right eye.
const RIGHT = { outer: 33, inner: 133, top: 159, bottom: 145, iris: 468 };
const LEFT = { outer: 263, inner: 362, top: 386, bottom: 374, iris: 473 };

// Landmarks are normalised per axis; aspect (= frame width / height) makes x and y
// the same unit so ratios aren't skewed by a portrait or landscape frame.
const P = (p, a) => [p.x * a, p.y];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const len = (a) => Math.hypot(a[0], a[1]);

// Eye openness: lid gap / eye width, averaged over both eyes (~0.25-0.35 open, <0.12 closed).
export function eyeOpenness(lm, aspect) {
  const one = (e) => len(sub(P(lm[e.top], aspect), P(lm[e.bottom], aspect))) / len(sub(P(lm[e.outer], aspect), P(lm[e.inner], aspect)));
  return [one(LEFT), one(RIGHT)];
}

// Iris offset from the eye centre, in eye widths, along the face's own
// left-right axis (gx, + = toward image right) and up-down axis (gy, + = down).
export function irisInEye(lm, aspect) {
  const axis = sub(P(lm[LEFT.outer], aspect), P(lm[RIGHT.outer], aspect));
  const ax = [axis[0] / len(axis), axis[1] / len(axis)];
  const ay = [-ax[1], ax[0]];
  let gx = 0, gy = 0;
  for (const e of [LEFT, RIGHT]) {
    const inner = P(lm[e.inner], aspect), outer = P(lm[e.outer], aspect);
    const c = [(inner[0] + outer[0]) / 2, (inner[1] + outer[1]) / 2];
    const w = len(sub(outer, inner));
    const d = sub(P(lm[e.iris], aspect), c);
    gx += dot(d, ax) / w / 2;
    gy += dot(d, ay) / w / 2;
  }
  return { gx, gy };
}

// Head pose from MediaPipe's facial transformation matrix (column-major 4x4):
// the face's forward axis is column 2, its position (cm) is column 3.
// Head aim = where that forward ray crosses the camera/screen plane.
export function headAim(pose) {
  const fx = pose[8], fy = pose[9], fz = pose[10];
  const tx = pose[12], ty = pose[13], tz = pose[14];
  if (!(Math.abs(fz) > 1e-3)) return null;
  const s = -tz / fz;
  return { aimX: tx + fx * s, aimY: ty + fy * s, dist: Math.abs(tz) };
}

// Feature vector for the regression (or null when the face/eyes aren't usable).
// Eye offsets are scaled by distance: the same eye turn covers more screen when farther away.
export function gazeFeatures(lm, pose, vw, vh) {
  if (!lm || !pose) return null;
  const aspect = vw / vh;
  const open = eyeOpenness(lm, aspect);
  if (open[0] < 0.1 && open[1] < 0.1) return null; // blink
  const h = headAim(pose);
  if (!h) return null;
  const { gx, gy } = irisInEye(lm, aspect);
  const lid = (open[0] + open[1]) / 2;
  return [h.aimX, h.aimY, gx * h.dist, gy * h.dist, lid];
}
