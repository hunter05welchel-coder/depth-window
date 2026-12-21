// Node unit tests for the pure math. Run: node tools/unit.mjs
import assert from 'node:assert/strict';
import * as THREE from '../lib/three.core.js';
import { IrisEye, irisSizePx, focalPx, cameraOffset, eyeToScreen, frustum, IRIS_DIAMETER_CM } from '../src/headmath.js';
import { OneEuro, Predictor } from '../src/filter.js';
import { pickTarget, GazeSelector, CALIB_POINTS } from '../src/gaze.js';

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

console.log(`${n} unit tests passed`);
