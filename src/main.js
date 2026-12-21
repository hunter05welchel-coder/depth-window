import * as THREE from 'three';
import { CFG } from './config.js';
import { frameCorners } from '../lib/addons/CameraUtils.js';
import { IrisEye, cameraOffset, eyeToScreen, clamp } from './headmath.js';
import { OneEuro3, Predictor } from './filter.js';
import { createGridScene } from './scenes/grid.js';
import { pickTarget, GazeSelector, GazeModel, CALIB_POINTS } from './gaze.js';
import { eyeFeatures, eyeOpenness, headFrame, anglesTo, gazeOnScreen } from './gazefeatures.js';

const $ = (id) => document.getElementById(id);
const TEST = new URLSearchParams(location.search).has('test');
const KIND = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 700 ? 'phone' : 'desktop';

// ---------- settings (remembered per browser) ----------
const saved = (() => { try { return JSON.parse(localStorage.getItem('depthwin') || '{}'); } catch { return {}; } })();
const settings = {
  strength: saved.strength ?? CFG.strength,
  cmPerPx: saved.cmPerPx ?? CFG.cmPerPx,
  smooth: saved.smooth ?? 0.5,
  gazeDot: saved.gazeDot ?? true,
};
const saveSettings = () => { try { localStorage.setItem('depthwin', JSON.stringify(settings)); } catch {} };

// ---------- state ----------
const defaultDist = CFG.defaultDistCm[KIND];
const state = {
  mode: 'start',          // start | camera | manual | test
  status: 'idle',         // idle | loading | tracking | searching | manual | error
  eye: { x: 0, y: 0, z: defaultDist },  // eye relative to screen centre, cm
  camEye: null,           // filtered eye in camera space
  center: { x: 0, y: 0 }, // recenter offset
  manual: { x: 0, y: 0 },
  t: 0,
  W: 1, H: 1,
  faceSeen: false,
  reacquireAt: 0,
  fps: 0,
  gazeTarget: null,       // index of the shape being looked at
};
// Gaze: screen point (px) from the tracker, eased per frame; enabled after calibration (or skip).
const gz = { x: 0, y: 0, tx: 0, ty: 0, has: false, seenAt: 0, enabled: false, calibrated: 0, forced: false, feat: null, E: null, H: null, featAt: 0, open: null };
const gazeModel = new GazeModel({ lambda: 1 });
// Pointer smoothing (One Euro): heavy while your eyes rest on one spot, near-instant
// when they jump somewhere else (eye jumps are hundreds of px in a few frames).
const gazeFilt = new OneEuro3({ minCutoff: 0.5, beta: 0.004, dCutoff: 1 });
let lastGazeAt = 0;
const selector = new GazeSelector({ dwellMs: 200, releaseMs: 350 });

// ---------- three.js ----------
const canvas = $('view');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  // No WebGL (graphics turned off, or a browser without a GPU): say so instead of dead buttons.
  $('start').querySelector('p').textContent = "This browser can't run 3D graphics (WebGL is turned off or unavailable). Try Chrome on your phone or computer.";
  $('startCam').disabled = $('startManual').disabled = true;
  $('startCam').style.opacity = $('startManual').style.opacity = 0.4;
  throw err;
}
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const camera = new THREE.PerspectiveCamera();
const scenes = [createGridScene(renderer)];
let active = scenes[0];

// Adaptive quality: start at a sensible resolution, step down if the frame rate is low.
let dpr = Math.min(devicePixelRatio || 1, CFG.maxDpr[KIND]);
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  state.W = w * settings.cmPerPx;
  state.H = h * settings.cmPerPx;
  active.build(state.W, state.H);
}

// The screen is a W x H rectangle at z = 0. three.js's own frameCorners (Kooima's
// generalized perspective projection) builds the off-axis frustum through it from the eye.
const BL = new THREE.Vector3(), BR = new THREE.Vector3(), TL = new THREE.Vector3();
function applyCamera() {
  const e = state.eye;
  camera.position.set(e.x, e.y, Math.max(e.z, CFG.minDistCm * 0.5));
  camera.near = CFG.near; camera.far = CFG.far;
  BL.set(-state.W / 2, -state.H / 2, 0);
  BR.set(state.W / 2, -state.H / 2, 0);
  TL.set(-state.W / 2, state.H / 2, 0);
  frameCorners(camera, BL, BR, TL);
  camera.updateMatrixWorld(true);
}

// ---------- tracking ----------
let tracker = null;
const filt = new OneEuro3(CFG.filter);
const irisEye = new IrisEye();
const track = new Predictor(CFG.predictMaxMs);
let lastDetect = 0;
const video = $('cam');

function applySmoothing() {
  // smooth 0 = raw and twitchy, 1 = very steady but slower
  filt.set({ minCutoff: 3 - settings.smooth * 2.6, beta: CFG.filter.beta });
}
applySmoothing();

function camOffset() {
  const angle = (screen.orientation && screen.orientation.angle) || 0;
  return cameraOffset(KIND, angle, state.W, state.H, CFG.camGapCm[KIND]);
}

function ingestLandmarks(lm, vw, vh, now) {
  const dt = lastDetect ? (now - lastDetect) / 1000 : 0;
  const raw = irisEye.update(lm, vw, vh, CFG.dfovDeg[KIND], dt * 1000);
  if (!raw) return false;
  raw.z = clamp(raw.z, CFG.minDistCm, CFG.maxDistCm);
  lastDetect = now;
  state.camEye = filt.filter(raw, dt);
  return true;
}

const lerp = (a, b, k) => a + (b - a) * k;
function easeEye(target, k) {
  state.eye.x = lerp(state.eye.x, target.x, k);
  state.eye.y = lerp(state.eye.y, target.y, k);
  state.eye.z = lerp(state.eye.z, target.z, k);
}

function updateHead(now, dt) {
  if (state.mode === 'camera' && tracker) {
    if (tracker.update()) {
      if (tracker.landmarks) {
        if (!state.faceSeen) { state.faceSeen = true; state.reacquireAt = now; filt.reset(); irisEye.reset(); lastDetect = 0; track.reset(); }
        if (ingestLandmarks(tracker.landmarks, video.videoWidth, video.videoHeight, now)) {
          track.push(eyeToScreen(state.camEye, camOffset(), state.center, settings.strength), now);
        }
        gz.open = eyeOpenness(tracker.landmarks, video.videoWidth / video.videoHeight);
        const f = eyeFeatures(tracker.landmarks, tracker.look, video.videoWidth, video.videoHeight);
        const H = headFrame(tracker.pose);
        // Eye position in the screen frame (true geometry: no recenter, no depth strength).
        const e = state.camEye ? eyeToScreen(state.camEye, camOffset(), { x: 0, y: 0 }, 1) : null;
        if (f && H && e) { gz.feat = f; gz.H = H; gz.E = [e.x, e.y, e.z]; gz.featAt = now; }
        const ab = f && H && e && gazeModel.ready && !gz.forced ? gazeModel.predict(f) : null;
        const hit = ab ? gazeOnScreen(gz.E, H, ab[0], ab[1]) : null;
        if (hit) {
          // Screen cm -> px, keep it on (or just past) the screen, then smooth it.
          const x = clamp(hit[0] / state.W + 0.5, -0.05, 1.05) * innerWidth;
          const y = clamp(0.5 - hit[1] / state.H, -0.05, 1.05) * innerHeight;
          if (!gz.has) gazeFilt.reset();
          const sm = gazeFilt.filter({ x, y, z: 0 }, lastGazeAt ? (now - lastGazeAt) / 1000 : 0);
          lastGazeAt = now;
          gz.tx = sm.x; gz.ty = sm.y;
          if (!gz.has) { gz.x = gz.tx; gz.y = gz.ty; }
          gz.has = true; gz.seenAt = now;
        }
      } else if (now - tracker.lastSeen > CFG.lostFaceMs) {
        state.faceSeen = false;
      }
    }
    const target = state.faceSeen ? track.sample(now) : null;
    if (target) {
      target.z = clamp(target.z, CFG.minDistCm, CFG.maxDistCm);
      // Glide in for a quarter second after the face is (re)found, then follow closely.
      const r = Math.min(1, (now - state.reacquireAt) / 250);
      const follow = 1 - Math.exp(-dt * CFG.followRate);
      easeEye(target, r < 1 ? r * 0.35 * follow : follow);
      setStatus('tracking');
    } else {
      easeEye({ x: 0, y: 0, z: defaultDist }, 1 - Math.exp(-dt * CFG.returnRate));
      setStatus('searching');
    }
    if (!gz.forced && gz.has && now - gz.seenAt > 500) gz.has = false; // eyes closed / face lost
    drawDots();
  } else if (state.mode === 'start') {
    // Behind the start card the view sways on its own, so the depth shows before any tap.
    const sway = { x: Math.sin(state.t * 0.6) * state.W * 0.35, y: Math.sin(state.t * 0.37) * state.H * 0.15, z: defaultDist };
    easeEye(sway, 1 - Math.exp(-dt * 4));
  } else if (state.mode === 'manual') {
    const target = { x: state.manual.x * settings.strength, y: state.manual.y * settings.strength, z: defaultDist };
    easeEye(target, 1 - Math.exp(-dt * 12));
  }
}

// ---------- camera preview dots ----------
const dots = $('dots');
const dctx = dots.getContext('2d');
function drawDots() {
  if ($('preview').hidden) return;
  const w = dots.width = dots.clientWidth * 2, h = dots.height = dots.clientHeight * 2;
  dctx.clearRect(0, 0, w, h);
  const lm = tracker && state.faceSeen ? tracker.landmarks : null;
  if (!lm) return;
  const pts = [lm[468], lm[473]];
  dctx.fillStyle = '#2a6bff';
  for (const p of pts) { dctx.beginPath(); dctx.arc(p.x * w, p.y * h, 5, 0, 7); dctx.fill(); }
  dctx.fillStyle = '#ff3b4e';
  dctx.beginPath(); dctx.arc((pts[0].x + pts[1].x) / 2 * w, (pts[0].y + pts[1].y) / 2 * h, 6, 0, 7); dctx.fill();
}

// ---------- UI ----------
const STATUS_TEXT = {
  idle: '', loading: 'Loading face tracker…', tracking: 'Tracking your eyes',
  searching: 'Looking for your face…', manual: '', error: '',
};
const TOUCH = matchMedia('(pointer: coarse)').matches;
const LOOK_HINT = TOUCH ? 'drag to look around' : 'move the mouse to look around';
STATUS_TEXT.manual = 'No camera: ' + LOOK_HINT;
const ON_PAGES = /github\.io$/.test(location.hostname);
const PAGES_URL = 'https://hunter05welchel-coder.github.io/depth-window/';
function setStatus(s, text) {
  if (state.status === s && !text) return;
  state.status = s;
  $('status').textContent = text || STATUS_TEXT[s];
  $('status').dataset.s = s;
}

function recenter() {
  if (state.mode === 'camera' && state.camEye && state.faceSeen) {
    const o = camOffset();
    state.center = { x: state.camEye.x + o.x, y: state.camEye.y + o.y };
    track.reset();
    toast('Centered: this spot is now straight ahead');
  } else {
    state.manual = { x: 0, y: 0 };
    state.center = { x: 0, y: 0 };
    toast('Centered');
  }
}

// The button bar fades after a few seconds so nothing sits in front of the window.
let idleTimer = 0;
function wake() {
  const b = $('bar');
  b.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if ($('settings').hidden) b.classList.add('idle'); }, 4000);
}
addEventListener('pointerdown', wake, true);
addEventListener('keydown', wake, true);
addEventListener('mousemove', (e) => { if (innerHeight - e.clientY < 140) wake(); });

let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

async function startCamera() {
  $('start').hidden = true;
  $('hud').hidden = false;
  wake();
  setStatus('loading');
  try {
    const { Tracker } = await import('./tracker.js');
    tracker = new Tracker(video);
    await tracker.startCamera();
    await tracker.loadModel(() => setStatus('loading'));
    state.mode = 'camera';
    state.faceSeen = false;
    setStatus('searching');
    $('calibBtn').hidden = false;
    runCalibration();
  } catch (err) {
    tracker?.stop();
    tracker = null;
    const blocked = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.message === 'no-camera-api');
    startManual(blocked
      ? `Camera blocked here, so ${LOOK_HINT}.`
      : `Face tracker could not start, so ${LOOK_HINT}.`);
    if (blocked && !ON_PAGES) $('pagesLink').hidden = false;
    console.warn('camera start failed:', err && (err.name || err.message));
  }
}

function startManual(msg) {
  $('start').hidden = true;
  $('hud').hidden = false;
  wake();
  state.mode = 'manual';
  setStatus('manual', msg);
  $('previewBtn').hidden = true;
}

// Pointer: in no-camera mode, mouse hover or touch drag moves the virtual head.
let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, mx: state.manual.x, my: state.manual.y }; });
addEventListener('pointerup', () => { drag = null; });
addEventListener('pointercancel', () => { drag = null; });
canvas.addEventListener('pointermove', (e) => {
  if (state.mode !== 'manual') return;
  const lim = { x: state.W * 1.2, y: state.H * 1.2 };
  if (e.pointerType === 'mouse' && !drag) {
    // Hover: the pointer position is the head position (no click needed).
    const r = canvas.getBoundingClientRect();
    state.manual.x = clamp(((e.clientX - r.left) / r.width - 0.5) * 2 * lim.x * 0.6, -lim.x, lim.x);
    state.manual.y = clamp(-((e.clientY - r.top) / r.height - 0.5) * 2 * lim.y * 0.6, -lim.y, lim.y);
  } else if (drag) {
    state.manual.x = clamp(drag.mx + (e.clientX - drag.x) * CFG.dragCmPerPx, -lim.x, lim.x);
    state.manual.y = clamp(drag.my - (e.clientY - drag.y) * CFG.dragCmPerPx, -lim.y, lim.y);
  }
});

addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'r') recenter();
  else if (k === 'c' && state.mode === 'camera') togglePreview();
  else if (k === 's') toggleSettings();
  else if (state.mode === 'manual' && k.startsWith('arrow')) {
    const step = 1.5;
    if (k === 'arrowleft') state.manual.x -= step;
    if (k === 'arrowright') state.manual.x += step;
    if (k === 'arrowup') state.manual.y += step;
    if (k === 'arrowdown') state.manual.y -= step;
  }
});

function togglePreview() { $('preview').hidden = !$('preview').hidden; }
function toggleSettings() { $('settings').hidden = !$('settings').hidden; syncSettingsUI(); wake(); }

function syncSettingsUI() {
  $('strength').value = settings.strength;
  $('strengthVal').textContent = settings.strength.toFixed(1) + '×';
  $('size').value = settings.cmPerPx;
  $('sizeVal').textContent = (innerWidth * settings.cmPerPx).toFixed(1) + ' cm wide';
  $('smooth').value = settings.smooth;
  $('smoothVal').textContent = settings.smooth < 0.34 ? 'Snappy' : settings.smooth < 0.67 ? 'Balanced' : 'Steady';
  $('gazeDotToggle').checked = settings.gazeDot;
}

$('startCam').addEventListener('click', startCamera);
$('startManual').addEventListener('click', () => startManual());
$('recenterBtn').addEventListener('click', recenter);
$('previewBtn').addEventListener('click', togglePreview);
$('settingsBtn').addEventListener('click', toggleSettings);
$('closeSettings').addEventListener('click', toggleSettings);
$('fullBtn').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { toast('Fullscreen is not allowed here'); }
});
$('strength').addEventListener('input', (e) => { settings.strength = +e.target.value; saveSettings(); syncSettingsUI(); });
$('size').addEventListener('input', (e) => { settings.cmPerPx = +e.target.value; saveSettings(); resize(); syncSettingsUI(); });
$('smooth').addEventListener('input', (e) => { settings.smooth = +e.target.value; applySmoothing(); saveSettings(); syncSettingsUI(); });
$('resetSettings').addEventListener('click', () => {
  settings.strength = CFG.strength; settings.cmPerPx = CFG.cmPerPx; settings.smooth = 0.5; settings.gazeDot = true;
  applySmoothing(); saveSettings(); resize(); syncSettingsUI();
});

// ---------- gaze calibration (9 dots) ----------
// Tap each dot, then keep looking at it while it shrinks (~1 s). Every tracking
// frame in that window becomes a "you were looking here" sample (~20 per dot),
// and the gaze model (ridge regression, gaze.js) is fitted on all of them.
let calibrating = false;
function waitTap(el) { return new Promise((r) => el.addEventListener('click', r, { once: true })); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A point given as screen fractions (0..1, y down) in screen-frame cm.
const screenCm = (fx, fy) => [(fx - 0.5) * state.W, (0.5 - fy) * state.H, 0];
// Average miss on the calibration samples, as a fraction of the screen's longer side.
function calibError() {
  if (!gazeModel.ready || !gazeModel.calib.length) return null;
  let sum = 0, n = 0;
  for (const c of gazeModel.calib) {
    const ab = gazeModel.predict(c.f), p = gazeOnScreen(c.x.E, c.x.H, ab[0], ab[1]);
    if (!p) continue;
    const q = screenCm(...c.x.at);
    sum += Math.hypot(p[0] - q[0], p[1] - q[1]) / Math.max(state.W, state.H); n++;
  }
  return n ? sum / n : null;
}
async function collectAt(fx, fy) {
  // Wait out the eye jump to the dot, then take every fresh frame with open eyes:
  // about a second on a quick phone, longer (up to 2.5 s) if tracking is slow.
  await sleep(250);
  const t0 = performance.now();
  let last = gz.featAt, n = 0;
  for (;;) {
    await sleep(16);
    if (gz.featAt !== last && gz.feat) {
      last = gz.featAt;
      const t = anglesTo(gz.E, screenCm(fx, fy), gz.H);
      if (t) { gazeModel.addCalib(gz.feat.slice(), t, { E: gz.E, H: gz.H, at: [fx, fy] }); n++; }
    }
    const t = performance.now() - t0;
    if ((n >= 15 && t >= 900) || t >= 2500) return n;
  }
}
async function runCalibration() {
  if (!tracker || calibrating) return;
  calibrating = true;
  const box = $('calib'), intro = $('calIntro'), dot = $('calDot'), msg = $('calMsg');
  box.hidden = false; intro.hidden = false; dot.hidden = true; msg.textContent = '';
  const choice = await Promise.race([waitTap($('calStart')).then(() => 'start'), waitTap($('calSkip')).then(() => 'skip')]);
  intro.hidden = true;
  if (choice === 'skip') {
    box.hidden = true; calibrating = false;
    if (!gazeModel.ready) toast('Gaze is off until you calibrate (Settings). Close one eye for the strongest 3D');
    return;
  }
  gazeModel.reset();
  gz.enabled = false; gz.has = false; gz.calibrated = 0;
  for (let i = 0; i < CALIB_POINTS.length; i++) {
    const [fx, fy] = CALIB_POINTS[i];
    dot.style.left = `${fx * 100}%`; dot.style.top = `${fy * 100}%`;
    dot.classList.remove('collect');
    dot.hidden = false;
    msg.textContent = `Tap the dot, then keep looking at it (${i + 1} of ${CALIB_POINTS.length})`;
    for (;;) {
      await waitTap(dot);
      dot.classList.add('collect');
      msg.textContent = 'Keep looking at the dot…';
      const before = gazeModel.calib.length;
      const n = await collectAt(fx, fy);
      dot.classList.remove('collect');
      if (n >= 3) { gz.calibrated = i + 1; break; }
      gazeModel.calib.length = before; // drop a partial set
      msg.textContent = performance.now() - tracker.lastSeen > 800
        ? "Can't see your face: hold the phone up in front of you and tap the dot again"
        : 'Lost your eyes for a moment (blink?): tap the dot again and keep looking';
    }
  }
  dot.hidden = true; box.hidden = true; calibrating = false;
  gazeModel.fit();
  gz.enabled = gazeModel.ready;
  gz.error = calibError();
  selector.reset();
  const pct = gz.error === null ? '' : ` (off by about ${Math.round(gz.error * 100)}% of the screen)`;
  toast(`Gaze ready${pct}. Tap shapes you look at to make it sharper`);
}

// Learning from use: when you tap a shape, you're looking at it. That tap becomes a sample.
canvas.addEventListener('pointerdown', (e) => {
  if (state.mode !== 'camera' || !gazeModel.ready || !gz.feat || performance.now() - gz.featAt > 300) return;
  const at = [e.clientX / innerWidth, e.clientY / innerHeight];
  const t = anglesTo(gz.E, screenCm(...at), gz.H);
  if (!t) return;
  gazeModel.addTap(gz.feat.slice(), t, { E: gz.E, H: gz.H, at });
  gz.error = calibError();
  toast('Got it: gaze tuned to that spot');
});

$('calibBtn').addEventListener('click', () => { $('settings').hidden = true; runCalibration(); });
$('gazeDotToggle').addEventListener('change', (e) => { settings.gazeDot = e.target.checked; saveSettings(); });

addEventListener('resize', resize);
screen.orientation?.addEventListener?.('change', resize);
document.addEventListener('visibilitychange', () => { if (!document.hidden) last = performance.now(); });

function adapt() {
  if (document.hidden || state.mode === 'test') return;
  if (state.fps < CFG.targetFps) {
    if (dpr > 1) { dpr = Math.max(1, dpr - 0.25); resize(); }
    else if (renderer.shadowMap.enabled) {
      renderer.shadowMap.enabled = false;
      active.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    } else if (dpr > CFG.minDpr) { dpr = Math.max(CFG.minDpr, dpr - 0.25); resize(); }
  }
  const el = $('stats');
  if (el && !$('settings').hidden) {
    const ear = gz.open ? ` · eyes ${gz.open.map((v) => v.toFixed(2)).join('/')}` : '';
    const g = gazeModel.ready ? ` · gaze ${gazeModel.count} samples, ~${Math.round((gz.error || 0) * 100)}% off` : ' · gaze not calibrated';
    const err = tracker?.error ? ` · error: ${tracker.error}` : '';
    el.textContent = `Screen ${state.fps} fps · tracking ${tracker ? tracker.rate : 0} fps (${tracker?.delegate || 'off'}) · quality ${dpr}x${renderer.shadowMap.enabled ? '' : ', no shadows'}${g}${ear}${err}`;
  }
}

// ---------- loop ----------
const STEP = 1 / 60;
let acc = 0, last = performance.now(), manualClock = TEST, fpsAcc = 0, fpsN = 0;
const gazeDot = $('gazeDot');
function updateGaze(dt, now) {
  const on = gz.enabled && gz.has;
  if (on) {
    const k = 1 - Math.exp(-dt * 15);
    gz.x += (gz.tx - gz.x) * k; gz.y += (gz.ty - gz.y) * k;
    // Forgiving pick: nearest shape outline within ~12% of the screen.
    const hit = pickTarget(active.screenTargets(camera, innerWidth, innerHeight), gz.x, gz.y, Math.min(innerWidth, innerHeight) * 0.12);
    state.gazeTarget = selector.update(hit, now);
  } else {
    state.gazeTarget = selector.update(null, now);
  }
  const show = on && settings.gazeDot;
  gazeDot.hidden = !show;
  if (show) gazeDot.style.transform = `translate(${gz.x.toFixed(1)}px, ${gz.y.toFixed(1)}px)`;
}
function render(dt = 0, now = performance.now()) {
  active.update(state.t, state.eye, dt, state.gazeTarget);
  applyCamera();
  if (dt > 0) updateGaze(dt, now);
  renderer.render(active.scene, camera);
}
function frame(now) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (!manualClock) {
    acc += dt;
    while (acc >= STEP) { state.t += STEP; acc -= STEP; }
    updateHead(now, dt);
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 1) { state.fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; adapt(); }
  }
  render(manualClock ? 0 : dt, now);
  requestAnimationFrame(frame);
}

// ---------- test hooks ----------
window.advanceTime = (ms) => {
  manualClock = true;
  const n = Math.max(1, Math.round(ms / (STEP * 1000)));
  let now = performance.now();
  for (let i = 0; i < n; i++) {
    state.t += STEP; now += STEP * 1000; updateHead(now, STEP);
    if (i < n - 1) { active.update(state.t, state.eye, STEP, state.gazeTarget); applyCamera(); updateGaze(STEP, now); }
  }
  render(STEP, now);
};
window.render_game_to_text = () => JSON.stringify({
  mode: state.mode, status: state.status, scene: active.name, kind: KIND, delegate: tracker?.delegate || '', trackFps: tracker?.rate || 0, dpr, shadows: renderer.shadowMap.enabled,
  eye: { x: +state.eye.x.toFixed(2), y: +state.eye.y.toFixed(2), z: +state.eye.z.toFixed(2) },
  gaze: { on: gz.enabled && gz.has, x: Math.round(gz.x), y: Math.round(gz.y), ready: gazeModel.ready, calibrated: gz.calibrated, samples: gazeModel.count, error: gz.error ?? null, open: gz.open, trackFps: tracker?.rate || 0, blendshapes: tracker?.look ? Object.keys(tracker.look).length : 0 },
  lookingAt: state.gazeTarget === null ? null : active.objects[state.gazeTarget].name,
  screenCm: { W: +state.W.toFixed(2), H: +state.H.toFixed(2) }, t: +state.t.toFixed(2), fps: state.fps,
});
window.__test = {
  get state() { return state; },
  setHead(x, y, z) { state.mode = 'test'; state.eye = { x, y, z }; render(); },
  ingest(lm, vw, vh) { lastDetect = 0; filt.reset(); irisEye.reset(); return ingestLandmarks(lm, vw, vh, performance.now()) && state.camEye; },
  // Where the physical screen corners land on the viewport (should be exactly ±1).
  projectCorners() {
    applyCamera();
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const p = new THREE.Vector3(sx * state.W / 2, sy * state.H / 2, 0).project(camera);
      return [+p.x.toFixed(6), +p.y.toFixed(6)];
    });
  },
  startManual, recenter,
  // Force a gaze point in screen px (tests); null releases it.
  setGaze(x, y) {
    if (x === null) { gz.forced = false; gz.has = false; return; }
    gz.forced = true; gz.enabled = true; gz.has = true; gz.x = gz.tx = x; gz.y = gz.ty = y;
  },
  screenTargets() { applyCamera(); return active.screenTargets(camera, innerWidth, innerHeight); },
  runCalibration: () => runCalibration(),
  get tracker() { return tracker; },
};

// Artifact hosts may reload the page on a new version: keep settings across it.
window.claude?.hot?.snapshot?.(() => ({ ...settings }));

resize();
syncSettingsUI();
requestAnimationFrame(frame);
