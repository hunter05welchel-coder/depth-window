// Node unit tests for the pure math. Run: node tools/unit.mjs
import assert from 'node:assert/strict';
import * as THREE from '../lib/three.core.js';
import { IrisEye, irisSizePx, focalPx, cameraOffset, eyeToScreen, frustum, IRIS_DIAMETER_CM } from '../src/headmath.js';
import { OneEuro, Predictor } from '../src/filter.js';
import { pickTarget, GazeSelector, CALIB_POINTS, ridgeFit, ridgePredict, GazeModel } from '../src/gaze.js';
import { irisInEye, eyeOpenness, eyeFeatures, headFrame, anglesTo, gazeOnScreen } from '../src/gazefeatures.js';

let n = 0;
const near = (a, b, eps, msg) => { assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`); };
const test = (name, fn) => { fn(); n++; console.log('ok -', name); };

// The whole trick: from ANY eye position the physical screen rectangle must land
// exactly on the viewport edges (NDC ±1), and points behind it must stay inside.
test('screen corners map to viewport corners from any eye', () => {
  const W = 24.6, H = 13.8, nearP = 0.5, far = 3000;
  for (const eye of [{ x: 0, y: 0, z: 55 }, { x: -18, y: 6, z: 40 }, { x: 30, y: -12, z: 90 }, { x: 2, y: 1, z: 15 }]) {
    const cam = new THREE.PerspectiveCamera();
    const f = frustum(eye, W, H, nearP);
    cam.position.set(eye.x, eye.y, eye.z);
    cam.projectionMatrix.makePerspective(f.left, f.right, f.top, f.bottom, nearP, far);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld(true);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = new THREE.Vector3(sx * W / 2, sy * H / 2, 0).project(cam);
      near(p.x, sx, 1e-9, `corner x eye ${JSON.stringify(eye)}`);
      near(p.y, sy, 1e-9, `corner y eye ${JSON.stringify(eye)}`);
    }
    // A point on the back wall edge is inside the window only from the matching side.
    const back = new THREE.Vector3(-W / 2, 0, -30).project(cam);
    if (eye.x > W / 2) assert.ok(back.x > -1, 'from the right you see the left back edge');
  }
});

test('centered eye gives a symmetric frustum', () => {
  const f = frustum({ x: 0, y: 0, z: 50 }, 20, 10, 1);
  near(f.left, -f.right, 1e-12, 'lr'); near(f.bottom, -f.top, 1e-12, 'tb');
  near(f.right, 0.2, 1e-12, 'right = (W/2)*near/z');
});

// Build a synthetic face: two irises (11.7 mm across, 6.3 cm apart) at a known eye
// position, projected through a pinhole camera, then recover the position.
// MediaPipe order around each iris: right, top, left, bottom.
export function fakeFace(X, Y, Z, vw, vh, dfov, yawDeg = 0) {
  const f = focalPx(vw, vh, dfov), half = 6.3 / 2, r = IRIS_DIAMETER_CM / 2, yaw = (yawDeg * Math.PI) / 180;
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const proj = (x, y, z) => ({ x: (vw / 2 - (x * f) / z) / vw, y: (vh / 2 - (y * f) / z) / vh, z: 0 });
  for (const [idx, side] of [[468, -1], [473, 1]]) {
    const cx = X + side * half * Math.cos(yaw), cz = Z + side * half * Math.sin(yaw);
    lm[idx] = proj(cx, Y, cz);
    // Turning the head foreshortens the iris horizontally (cos yaw), not vertically.
    const rx = r * Math.cos(yaw), rz = r * Math.sin(yaw);
    lm[idx + 1] = proj(cx + rx, Y, cz + rz);
    lm[idx + 2] = proj(cx, Y + r, cz);
    lm[idx + 3] = proj(cx - rx, Y, cz - rz);
    lm[idx + 4] = proj(cx, Y - r, cz);
  }
  return lm;
}

test('eye position recovered from iris size (laptop + phone portrait)', () => {
  for (const [vw, vh, dfov] of [[640, 480, 70], [480, 640, 78]]) {
    for (const [X, Y, Z] of [[0, 0, 55], [-10, 4, 45], [12, -6, 70], [3, 8, 30]]) {
      const e = new IrisEye().update(fakeFace(X, Y, Z, vw, vh, dfov), vw, vh, dfov, 0);
      near(e.z, Z, 0.01 * Z, `z ${vw}x${vh}`);
      near(e.x, X, 0.35, `x ${vw}x${vh}`);
      near(e.y, Y, 0.35, `y ${vw}x${vh}`);
    }
  }
});

test('iris size: diameter measured as a length (no 1.4x shrink from averaging vectors)', () => {
  const lm = fakeFace(0, 0, 50, 640, 480, 70);
  const expected = (focalPx(640, 480, 70) * IRIS_DIAMETER_CM) / 50;
  near(irisSizePx(lm, 468, 640, 480), expected, expected * 0.02, 'iris px');
});

test('turning the head 35 deg barely changes the distance estimate', () => {
  const e = new IrisEye().update(fakeFace(0, 0, 50, 640, 480, 70, 35), 640, 480, 70, 0);
  near(e.z, 50, 2.5, 'z with yaw');
});

test('distance is smoothed (~100 ms), position follows', () => {
  const ie = new IrisEye();
  ie.update(fakeFace(0, 0, 50, 640, 480, 70), 640, 480, 70, 0);
  const e = ie.update(fakeFace(0, 0, 40, 640, 480, 70), 640, 480, 70, 33);
  assert.ok(e.z < 50 && e.z > 44, `one frame later z moved part way (${e.z})`);
  let z = e.z;
  for (let i = 0; i < 20; i++) z = ie.update(fakeFace(0, 0, 40, 640, 480, 70), 640, 480, 70, 33).z;
  near(z, 40, 0.3, 'settles');
});

test('moving right in front of the camera = +x on screen', () => {
  const lm = fakeFace(10, 0, 50, 640, 480, 70);
  const e = new IrisEye().update(lm, 640, 480, 70, 0);
  assert.ok(e.x > 9, 'positive x');
  assert.ok(lm[468].x < 0.5, 'appears on image-left (unmirrored)');
});

test('camera offset per device and rotation', () => {
  assert.deepEqual(cameraOffset('desktop', 0, 24, 14, 0.8), { x: 0, y: 7.8 });
  assert.deepEqual(cameraOffset('phone', 0, 7, 16, 0.6), { x: 0, y: 8.6 });
  assert.deepEqual(cameraOffset('phone', 90, 16, 7, 0.6), { x: -8.6, y: 0 });
  assert.deepEqual(cameraOffset('phone', 270, 16, 7, 0.6), { x: 8.6, y: 0 });
});

test('recenter makes the current spot straight ahead; strength scales offsets', () => {
  const cam = { x: 3, y: -2, z: 50 }, off = { x: 0, y: 7.8 };
  const center = { x: cam.x + off.x, y: cam.y + off.y };
  const e = eyeToScreen(cam, off, center, 1);
  near(e.x, 0, 1e-12, 'x'); near(e.y, 0, 1e-12, 'y'); near(e.z, 50, 1e-12, 'z');
  const s = eyeToScreen({ x: 4, y: 0, z: 50 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 2);
  near(s.x, 8, 1e-12, 'strength');
});

test('One Euro filter: steady when still, follows a real move', () => {
  const f = new OneEuro({ minCutoff: 1.2, beta: 0.05 });
  let v = 0;
  for (let i = 0; i < 60; i++) v = f.filter(10 + (i % 2 ? 0.3 : -0.3), 1 / 30); // jitter ±0.3
  assert.ok(Math.abs(v - 10) < 0.15, `jitter damped (${v})`);
  for (let i = 0; i < 15; i++) v = f.filter(20, 1 / 30); // half a second after a 10 cm move
  assert.ok(v > 19, `caught up (${v})`);
});

test('tracking at 20 Hz still moves smoothly at 60 fps (prediction + easing)', () => {
  // Head sweeps at 20 cm/s. Results every 50 ms, screen every 16.7 ms.
  const run = (smooth) => {
    const pr = new Predictor(90);
    let eye = 0, lastStep = 0; const steps = [];
    for (let f = 0; f < 120; f++) {
      const now = f * (1000 / 60);
      if (f % 3 === 0) { pr.push({ x: 20 * now / 1000, y: 0, z: 50 }, now); lastStep = 20 * now / 1000; }
      const prev = eye;
      if (smooth) eye += (pr.sample(now).x - eye) * (1 - Math.exp(-(1 / 60) * 30));
      else eye = lastStep;
      if (f > 30) steps.push(eye - prev);
    }
    const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
    return Math.sqrt(steps.reduce((a, b) => a + (b - mean) ** 2, 0) / steps.length) / mean;
  };
  const raw = run(false), smoothed = run(true);
  assert.ok(raw > 1, `raw stepping is choppy (${raw.toFixed(2)})`);
  assert.ok(smoothed < 0.1, `smoothed motion is even frame to frame (${smoothed.toFixed(3)})`);
});

test('gaze picks the nearest shape outline, within tolerance only', () => {
  const T = [{ id: 0, x: 100, y: 100, r: 30 }, { id: 1, x: 300, y: 100, r: 60 }];
  assert.equal(pickTarget(T, 110, 105, 40).id, 0, 'inside shape 0');
  assert.equal(pickTarget(T, 230, 100, 40).id, 1, 'near the big outline of shape 1');
  assert.equal(pickTarget(T, 200, 400, 40), null, 'nothing near');
});

test('gaze selector: dwell before switching, brief miss keeps the highlight', () => {
  const s = new GazeSelector({ dwellMs: 200, releaseMs: 350 });
  assert.equal(s.update({ id: 2 }, 0), null);
  assert.equal(s.update({ id: 2 }, 150), null, 'not yet');
  assert.equal(s.update({ id: 2 }, 210), 2, 'after dwell');
  assert.equal(s.update({ id: 5 }, 260), 2, 'single noisy sample elsewhere does not flip');
  assert.equal(s.update({ id: 2 }, 280), 2);
  assert.equal(s.update(null, 300), 2, 'brief miss keeps it');
  assert.equal(s.update(null, 700), null, 'released after looking away');
});

test('9 calibration points, all on screen and distinct', () => {
  assert.equal(CALIB_POINTS.length, 9);
  assert.equal(new Set(CALIB_POINTS.map((p) => p.join())).size, 9);
  for (const [x, y] of CALIB_POINTS) assert.ok(x > 0 && x < 1 && y > 0 && y < 1);
});

test('ridge regression recovers a known linear map', () => {
  const X = [], Y = [];
  for (let i = 0; i < 60; i++) {
    const a = Math.sin(i), b = Math.cos(i * 1.3), c = (i % 7) / 7;
    X.push([a, b, c]); Y.push([0.5 + 0.3 * a - 0.1 * c, 0.2 + 0.4 * b]);
  }
  const m = ridgeFit(X, Y, 1e-6);
  const p = ridgePredict(m, [0.2, -0.5, 0.3]);
  near(p[0], 0.5 + 0.06 - 0.03, 1e-4, 'x'); near(p[1], 0.2 - 0.2, 1e-4, 'y');
});

// Face for feature tests: eye corners/lids/irises in image space (unmirrored camera).
function eyesFace(irisShift = 0, lift = 0) {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const put = (i, x, y) => { lm[i] = { x, y, z: 0 }; };
  // Person's right eye is on image-left.
  put(33, 0.36, 0.45); put(133, 0.44, 0.45); put(159, 0.40, 0.435); put(145, 0.40, 0.465);
  put(362, 0.56, 0.45); put(263, 0.64, 0.45); put(386, 0.60, 0.435); put(374, 0.60, 0.465);
  put(468, 0.40 + irisShift, 0.45 + lift); put(473, 0.60 + irisShift, 0.45 + lift);
  return lm;
}

test('iris in eye: looking to image-right gives +gx, looking down +gy; openness measured', () => {
  const c = irisInEye(eyesFace(0), 4 / 3), r = irisInEye(eyesFace(0.01), 4 / 3), d = irisInEye(eyesFace(0, 0.008), 4 / 3);
  near(c.gx, 0, 1e-9, 'centred'); assert.ok(r.gx > 0.05, `right shift ${r.gx}`); assert.ok(d.gy > 0.05, `down shift ${d.gy}`);
  const o = eyeOpenness(eyesFace(0), 4 / 3);
  assert.ok(o[0] > 0.2 && o[0] < 0.5, `openness ${o}`);
});

// MediaPipe-style pose (column-major 4x4, camera space: x image-right, y up, looking down -z)
// for a head turned by yaw/pitch (radians) at camera-space position t (cm).
function mpPose(yaw, pitch, t) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  // R = Ry(yaw) * Rx(pitch); columns are the face axes in camera space (+z out of the face).
  const R = [[cy, sy * sp, sy * cp], [0, cp, -sp], [-sy, cy * sp, cy * cp]];
  return [R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, t[0], t[1], t[2], 1];
}

test('head frame: a face looking at the camera looks into the screen', () => {
  const H = headFrame(mpPose(0, 0, [0, 0, -40]));
  near(H.f[2], -1, 1e-9, 'f into screen'); near(Math.abs(H.r[0]), 1, 1e-9, 'r sideways'); near(H.u[1], 1, 1e-9, 'u up');
});

test('gaze geometry round trip: angles to a point and back land on the point', () => {
  for (const [yaw, pitch] of [[0, 0], [0.2, -0.1], [-0.3, 0.25]]) {
    const H = headFrame(mpPose(yaw, pitch, [0, 0, -35]));
    const E = [1.5, -2, 30], T = [2.2, 4.1, 0];
    const [a, b] = anglesTo(E, T, H);
    const p = gazeOnScreen(E, H, a, b);
    near(p[0], T[0], 1e-9, 'x'); near(p[1], T[1], 1e-9, 'y');
  }
});

test('eyes only: head still, eye features alone move the pointer; head turns are handled by geometry', () => {
  // Pretend eye features are linear in the true eye-in-head angles (+ noise),
  // the way iris offset and eyeLook scores behave for small eye turns.
  const feats = (a, b, noise) => { const j = () => (Math.random() - 0.5) * noise; return [a * 0.9 + j(), -b * 0.7 + j(), 0.3 + b * 0.15 + j(), a * 3 + j(), b * 3 + j()]; };
  const W = 6.9, Hs = 15;
  const gm = new GazeModel({ lambda: 0.01 });
  // Calibrate with the head held still.
  const H0 = headFrame(mpPose(0, 0, [0, 0, -30])), E0 = [0, 8, 30];
  for (const [fx, fy] of CALIB_POINTS) {
    const T = [(fx - 0.5) * W, (0.5 - fy) * Hs, 0];
    for (let k = 0; k < 15; k++) { const [a, b] = anglesTo(E0, T, H0); gm.addCalib(feats(a, b, 0.004), [a, b]); }
  }
  gm.fit();
  // Same head, eyes moved to two different spots: the pointer follows the eyes.
  const T1 = [-2, 4, 0], T2 = [2, -5, 0];
  const p1 = gazeOnScreen(E0, H0, ...gm.predict(feats(...anglesTo(E0, T1, H0), 0)));
  const p2 = gazeOnScreen(E0, H0, ...gm.predict(feats(...anglesTo(E0, T2, H0), 0)));
  near(p1[0], T1[0], 0.2, 'eyes-only x1'); near(p1[1], T1[1], 0.2, 'eyes-only y1');
  near(p2[0], T2[0], 0.2, 'eyes-only x2'); near(p2[1], T2[1], 0.2, 'eyes-only y2');
  // Head turned 8 deg and moved, looking at T1: still lands on T1.
  const H1 = headFrame(mpPose(0.14, -0.05, [3, -1, -34])), E1 = [-3, 7, 34];
  const p3 = gazeOnScreen(E1, H1, ...gm.predict(feats(...anglesTo(E1, T1, H1), 0)));
  near(p3[0], T1[0], 0.3, 'head moved x'); near(p3[1], T1[1], 0.3, 'head moved y');
});

test('eye features: 5 numbers, null during a blink', () => {
  assert.equal(eyeFeatures(eyesFace(0), null, 640, 480).length, 5);
  const shut = eyesFace(0); shut[159] = { x: 0.40, y: 0.449, z: 0 }; shut[145] = { x: 0.40, y: 0.451, z: 0 };
  shut[386] = { x: 0.60, y: 0.449, z: 0 }; shut[374] = { x: 0.60, y: 0.451, z: 0 };
  assert.equal(eyeFeatures(shut, null, 640, 480), null);
});

test('gaze model: fits calibration samples and predicts the right dot', () => {
  const gm = new GazeModel({ lambda: 0.01 });
  for (const [fx, fy] of CALIB_POINTS) for (let k = 0; k < 15; k++) {
    const jit = () => (Math.random() - 0.5) * 0.02;
    gm.addCalib([fx * 20 - 10 + jit(), fy * 12 - 6 + jit(), jit(), jit(), 0.3], [fx, fy]);
  }
  assert.ok(gm.fit(), 'fitted');
  const p = gm.predict([0.9 * 20 - 10, 0.12 * 12 - 6, 0, 0, 0.3]);
  near(p[0], 0.9, 0.02, 'x'); near(p[1], 0.12, 0.02, 'y');
  assert.ok(gm.error < 0.02, `error ${gm.error}`);
});

console.log(`${n} unit tests passed`);
