// Eye gaze, model-based: gaze ray = head pose (MediaPipe's face transform) turned by
// the eye-in-head angle, cast from the eye position (cm) onto the screen plane.
// Only the eye-in-head angle is learned per person (ridge regression in gaze.js),
// from iris-in-eye offsets, eyelid opening and Google's eyeLook* blendshape scores.
// So: head still + eyes move = pointer moves; head moves = geometry handles it.
// Pure functions, no DOM. Screen frame: origin at screen centre, cm, +x right,
// +y up, +z out of the screen toward the viewer.

// MediaPipe face mesh indices. "Right" = the person's right eye.
const RIGHT = { outer: 33, inner: 133, top: 159, bottom: 145, iris: 468 };
const LEFT = { outer: 263, inner: 362, top: 386, bottom: 374, iris: 473 };

// Landmarks are normalised per axis; aspect (= frame width / height) puts x and y in
// the same unit so ratios aren't skewed by a portrait or landscape frame.
const P = (p, a) => [p.x * a, p.y];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
const len2 = (a) => Math.hypot(a[0], a[1]);
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Eye openness: lid gap / eye width per eye (~0.25-0.35 open, < 0.1 closed). [left, right]
export function eyeOpenness(lm, aspect) {
  const one = (e) => len2(sub(P(lm[e.top], aspect), P(lm[e.bottom], aspect))) / len2(sub(P(lm[e.outer], aspect), P(lm[e.inner], aspect)));
  return [one(LEFT), one(RIGHT)];
}

// Iris offset from the eye centre in eye widths, along the face's own left-right
// axis (gx, + = toward image right) and up-down axis (gy, + = image down).
export function irisInEye(lm, aspect) {
  const axis = sub(P(lm[LEFT.outer], aspect), P(lm[RIGHT.outer], aspect));
  const ax = [axis[0] / len2(axis), axis[1] / len2(axis)];
  const ay = [-ax[1], ax[0]];
  let gx = 0, gy = 0;
  for (const e of [LEFT, RIGHT]) {
    const inner = P(lm[e.inner], aspect), outer = P(lm[e.outer], aspect);
    const c = [(inner[0] + outer[0]) / 2, (inner[1] + outer[1]) / 2];
    const w = len2(sub(outer, inner));
    const d = sub(P(lm[e.iris], aspect), c);
    gx += dot2(d, ax) / w / 2;
    gy += dot2(d, ay) / w / 2;
  }
  return { gx, gy };
}

// Eye-direction features (or null during a blink). Same unit-free features for any
// head pose: the regression turns them into eye-in-head angles.
export function eyeFeatures(lm, look, vw, vh) {
  if (!lm) return null;
  const aspect = vw / vh;
  const open = eyeOpenness(lm, aspect);
  if (open[0] < 0.1 && open[1] < 0.1) return null;
  const { gx, gy } = irisInEye(lm, aspect);
  const lid = (open[0] + open[1]) / 2;
  const L = look || {};
  const s = (k) => L[k] || 0;
  // Blendshapes: In/Out per eye are mirror images, so combine them into one left-right
  // score and one up-down score (signs don't matter: the regression learns them).
  const hx = s('eyeLookOutLeft') + s('eyeLookInRight') - s('eyeLookInLeft') - s('eyeLookOutRight');
  const vy = s('eyeLookUpLeft') + s('eyeLookUpRight') - s('eyeLookDownLeft') - s('eyeLookDownRight');
  return [gx, gy, lid, hx, vy];
}

// Head axes in the screen frame from MediaPipe's facial transform (column-major 4x4,
// camera space: x = image right, y up, camera looking down -z). The front camera image
// is unmirrored, so screen x = -camera x and screen z = -camera z (a 180° turn about y).
// r = face's right-hand axis as seen, u = up, f = forward (toward the screen when facing it).
export function headFrame(pose) {
  if (!pose) return null;
  const col = (i) => [-pose[i * 4], pose[i * 4 + 1], -pose[i * 4 + 2]];
  const n = (v) => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const r = n(col(0)), u = n(col(1)), f0 = n(col(2));
  // The face's z axis lies along the line the face points; whatever its sign in the face
  // model, someone looking at the screen faces it, so take the direction into the screen.
  const f = f0[2] < 0 ? f0 : [-f0[0], -f0[1], -f0[2]];
  return { r, u, f };
}

// The eye-in-head "angles" (tangents a = sideways, b = up) for looking from eye E at
// screen point T (both cm, screen frame). This is the calibration target.
export function anglesTo(E, T, H) {
  const D = [T[0] - E[0], T[1] - E[1], T[2] - E[2]];
  const df = dot3(D, H.f);
  if (!(df > 1e-6)) return null;
  return [dot3(D, H.r) / df, dot3(D, H.u) / df];
}

// Where the gaze ray from E with eye-in-head tangents (a, b) meets the screen (z = 0).
export function gazeOnScreen(E, H, a, b) {
  const d = [H.f[0] + a * H.r[0] + b * H.u[0], H.f[1] + a * H.r[1] + b * H.u[1], H.f[2] + a * H.r[2] + b * H.u[2]];
  if (!(d[2] < -1e-6)) return null; // must head into the screen
  const t = -E[2] / d[2];
  return [E[0] + t * d[0], E[1] + t * d[1]];
}
