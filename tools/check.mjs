// Browser checks. Run: npm run check  (exits non-zero on any failure)
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const SHOTS = path.join(ROOT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const file = p.endsWith('/') ? path.join(p, 'index.html') : p;
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const URL0 = `http://localhost:${server.address().port}/`;

const GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const VPS = [
  { n: 'chromebook', w: 1366, h: 768 },
  { n: 'phone-app', w: 590, h: 262, t: true },
  { n: 'phone-portrait', w: 412, h: 915, t: true },
];
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null; // e.g. ONLY=6,7
const want = (n) => !ONLY || ONLY.includes(String(n));
const failures = [];
const fail = (m) => { failures.push(m); console.log('FAIL -', m); };
const ok = (m) => console.log('ok -', m);

function watch(page, tag) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag} console: ${m.text()}`); });
  return errors;
}
const text = async (page) => JSON.parse(await page.evaluate(() => render_game_to_text()));
const differs = (a, b) => { if (a.length !== b.length) return true; let d = 0; for (let i = 0; i < a.length; i += 97) if (a[i] !== b[i]) d++; return d > 50; };

// 1) Start screen + no-camera mode with forced head positions, on all viewports.
if (want(1)) {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: GL });
  for (const vp of VPS) {
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, hasTouch: !!vp.t, isMobile: !!vp.t, deviceScaleFactor: vp.t ? 2 : 1 });
    const page = await ctx.newPage();
    const errors = watch(page, vp.n);
    await page.goto(URL0 + '?test');
    await page.waitForFunction(() => typeof render_game_to_text === 'function');
    await page.evaluate(() => advanceTime(1500));
    await page.screenshot({ path: `${SHOTS}/${vp.n}-start.png` });
    const btn = page.locator('#startManual');
    const box = await btn.boundingBox();
    if (!box || box.height < 44) fail(`${vp.n}: "Try without camera" button missing or under 44px`);
    if (box && box.y + box.height > vp.h) fail(`${vp.n}: start card overflows the screen`);
    if (vp.t) await btn.tap(); else await btn.click();
    let s = await text(page);
    if (s.mode !== 'manual' || s.status !== 'manual') fail(`${vp.n}: no-camera mode did not start (${s.mode}/${s.status})`);
    const W = s.screenCm.W, H = s.screenCm.H, z = vp.t ? 32 : 55;
    const shots = {};
    for (const [name, x, y] of [['center', 0, 0], ['left', -W * 0.6, 0], ['right', W * 0.6, 0], ['up', 0, H * 0.6]]) {
      await page.evaluate(([x, y, z]) => __test.setHead(x, y, z), [x, y, z]);
      await page.evaluate(() => advanceTime(16));
      shots[name] = await page.locator('#view').screenshot({ path: `${SHOTS}/${vp.n}-${name}.png` });
    }
    // Settings panel opens, sliders work, closes again.
    await page.locator('#settingsBtn').click({ force: true });
    await page.locator('#strength').fill('2');
    await page.locator('#size').fill('0.02');
    await page.evaluate(() => advanceTime(16));
    await page.screenshot({ path: `${SHOTS}/${vp.n}-settings.png` });
    const st = await page.evaluate(() => [document.getElementById('strengthVal').textContent, document.getElementById('sizeVal').textContent]);
    if (st[0] !== '2.0×') fail(`${vp.n}: strength slider did not apply (${st[0]})`);
    await page.locator('#closeSettings').click();
    if (!differs(shots.left, shots.right)) fail(`${vp.n}: view does not change between left and right head positions`);
    else ok(`${vp.n}: view shifts with head position`);
    if (errors.length) fail(errors.join(' | ')); else ok(`${vp.n}: no console errors`);
    await ctx.close();
  }
  await browser.close();
}

// 2) Full chain in the page: synthetic landmarks -> eye position.
if (want(2)) {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: GL });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = watch(page, 'ingest');
  await page.goto(URL0 + '?test');
  const e = await page.evaluate(async () => {
    const { focalPx, IRIS_DIAMETER_CM } = await import('./src/headmath.js');
    const vw = 640, vh = 480, f = focalPx(vw, vh, 70), X = -8, Y = 3, Z = 50, r = IRIS_DIAMETER_CM / 2;
    const P = (x, y) => ({ x: (vw / 2 - (x * f) / Z) / vw, y: (vh / 2 - (y * f) / Z) / vh, z: 0 });
    const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    for (const [i, s] of [[468, -1], [473, 1]]) {
      const cx = X + s * 3.15;
      lm[i] = P(cx, Y); lm[i + 1] = P(cx + r, Y); lm[i + 2] = P(cx, Y + r); lm[i + 3] = P(cx - r, Y); lm[i + 4] = P(cx, Y - r);
    }
    return __test.ingest(lm, vw, vh);
  });
  if (Math.abs(e.x + 8) > 0.3 || Math.abs(e.y - 3) > 0.3 || Math.abs(e.z - 50) > 0.6) fail(`landmark chain wrong: ${JSON.stringify(e)}`);
  else ok(`landmark chain: eye at ${e.x.toFixed(2)}, ${e.y.toFixed(2)}, ${e.z.toFixed(2)} cm (expected -8, 3, 50)`);
  // three.js frameCorners: the physical screen corners must land exactly on the viewport corners.
  let worst = 0;
  for (const [x, y, z] of [[0, 0, 55], [-20, 8, 40], [25, -10, 80], [3, 2, 15]]) {
    await page.evaluate(([x, y, z]) => __test.setHead(x, y, z), [x, y, z]);
    const c = await page.evaluate(() => __test.projectCorners());
    const want = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    c.forEach((p, i) => { worst = Math.max(worst, Math.abs(p[0] - want[i][0]), Math.abs(p[1] - want[i][1])); });
  }
  if (worst > 1e-4) fail(`off-axis corners miss the viewport by ${worst}`); else ok(`off-axis (frameCorners): screen corners land on the viewport edges (max error ${worst})`);
  if (errors.length) fail(errors.join(' | '));
  await browser.close();
}

// 3) Real camera path with Chrome's fake webcam: camera opens, MediaPipe loads from local files.
if (want(3)) {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: [...GL, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await ctx.grantPermissions(['camera']);
  const page = await ctx.newPage();
  const errors = watch(page, 'camera');
  const t0 = Date.now();
  await page.goto(URL0);
  await page.click('#startCam');
  try {
    await page.waitForFunction(() => ['searching', 'tracking'].includes(JSON.parse(render_game_to_text()).status), null, { timeout: 120000 });
    const s = await text(page);
    ok(`camera path: tracker running (${s.status}, ${s.delegate} delegate) after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await page.keyboard.press('c'); // bar may have faded by now; C toggles the preview
    await page.waitForTimeout(1500);
    const frames = await page.evaluate(() => __test.state.mode === 'camera' && document.getElementById('cam').videoWidth);
    if (!frames) fail('camera path: no video frames');
    await page.screenshot({ path: `${SHOTS}/camera-fake.png` });
  } catch (err) {
    fail(`camera path did not reach tracking: ${(await text(page)).status} ${err.message.split('\n')[0]}`);
  }
  // Chrome logs MediaPipe/TFLite info lines as errors on some builds; only real failures count.
  const real = errors.filter((m) => !/INFO:|Created TensorFlow Lite|gl_context|OpenGL error checking|Graph successfully/.test(m));
  if (real.length) fail(real.join(' | ')); else ok('camera path: no console errors');
  await browser.close();
}

// 4) Camera refused (like inside a Claude artifact): must fall back to no-camera mode.
if (want(4)) {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: GL });
  const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
  });
  await page.goto(URL0);
  await page.click('#startCam');
  await page.waitForTimeout(1500);
  const s = await text(page);
  if (s.mode !== 'manual') fail(`camera refused: expected fallback, got ${s.mode}/${s.status}`);
  else ok('camera refused: falls back to drag mode');
  await page.screenshot({ path: `${SHOTS}/camera-refused.png` });
  await browser.close();
}

// 5) No WebGL at all: the start card explains instead of leaving dead buttons.
if (want(5)) {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: GL });
  const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : orig.call(this, t, ...a); };
  });
  await page.goto(URL0);
  await page.waitForTimeout(1000);
  const msg = await page.locator('#start p').textContent();
  const dis = await page.locator('#startManual').isDisabled();
  if (!/WebGL/.test(msg) || !dis) fail(`no-WebGL message missing (${msg})`); else ok('no WebGL: start card explains it');
  await browser.close();
}

// 6) Forced gaze point: the shape under it is picked, glows and reacts.
if (want(6)) {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: GL });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = watch(page, 'gaze');
  await page.goto(URL0 + '?test');
  await page.click('#startManual');
  await page.evaluate(() => { __test.setHead(0, 0, 55); });
  const T = await page.evaluate(() => __test.screenTargets());
  const t = T[1]; // red crystal
  await page.evaluate(([x, y]) => __test.setGaze(x, y), [t.x, t.y]);
  await page.evaluate(() => advanceTime(800));
  const s1 = await text(page);
  const glow = await page.evaluate(() => __test.state && document.getElementById('gazeDot').hidden);
  await page.locator('#view').screenshot({ path: `${SHOTS}/gaze-forced.png` });
  if (!s1.lookingAt || !/crystal/.test(s1.lookingAt)) fail(`forced gaze did not pick the crystal (${s1.lookingAt})`);
  else ok(`forced gaze picks "${s1.lookingAt}"`);
  if (glow) fail('gaze dot hidden while gaze is on');
  await page.evaluate(() => { __test.setGaze(5, 5); advanceTime(800); });
  const s2 = await text(page);
  if (s2.lookingAt !== null) fail(`looking at empty corner should release (${s2.lookingAt})`); else ok('looking away releases the highlight');
  if (errors.length) fail(errors.join(' | '));
  await browser.close();
}

// 7) Real pipeline with a synthetic face video (if available): head tracking + gaze + 9-dot calibration.
const FACE = process.env.FACE_Y4M || '/home/claude/testmedia/face.y4m';
if (want(7) && fs.existsSync(FACE)) {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: [...GL, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${FACE}`] });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  await ctx.grantPermissions(['camera']);
  const page = await ctx.newPage();
  const errors = watch(page, 'face');
  const t0 = Date.now();
  await page.goto(URL0);
  await page.click('#startCam');
  try {
    await page.waitForSelector('#calIntro:not([hidden])', { timeout: 150000 });
    ok(`face tracker loaded, calibration offered after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await page.waitForFunction(() => JSON.parse(render_game_to_text()).status === 'tracking', null, { timeout: 60000 });
    await page.waitForTimeout(1500);
    const g0 = (await text(page)).gaze;
    ok(`synthetic face: status tracking (eye openness ${g0.open && g0.open.map((v) => v.toFixed(2)).join('/')}, ${g0.trackFps} tracking fps, ${g0.blendshapes} eye blendshapes)`);
    if (g0.blendshapes < 8) fail(`eye blendshapes missing (${g0.blendshapes})`);
    await page.screenshot({ path: `${SHOTS}/calib-intro.png` });
    await page.tap('#calStart');
    for (let i = 1; i <= 9; i++) {
      const dot = page.locator('#calDot');
      await dot.waitFor({ state: 'visible' });
      if (i === 2) await page.screenshot({ path: `${SHOTS}/calib-dot.png` });
      await dot.tap({ force: true }); // the dot pulses, so it never counts as 'stable'
      try {
        await page.waitForFunction((n) => JSON.parse(render_game_to_text()).gaze.calibrated >= n, i, { timeout: 6000 });
      } catch {
        // Too few frames in the window (slow headless GPU): tap again, like a person would.
        await dot.tap({ force: true });
        await page.waitForFunction((n) => JSON.parse(render_game_to_text()).gaze.calibrated >= n, i, { timeout: 8000 });
      }
    }
    const gc = (await text(page)).gaze;
    if (!gc.ready) fail(`gaze model not ready after calibration (${gc.samples} samples)`);
    else ok(`9-dot calibration: gaze model fitted on ${gc.samples} samples`);
    // Head moves left/right in the video: the eye position must follow.
    const xs = [];
    for (let i = 0; i < 16; i++) { xs.push((await text(page)).eye.x); await page.waitForTimeout(250); }
    const range = Math.max(...xs) - Math.min(...xs);
    if (range < 2) fail(`head tracking from gaze worker barely moves (${range.toFixed(2)} cm)`);
    else ok(`head tracking follows the face: eye x swings ${range.toFixed(1)} cm`);
    const s = await text(page);
    if (!s.gaze.on) fail('gaze not on after calibration'); else ok(`gaze on at (${s.gaze.x}, ${s.gaze.y}) px, looking at ${s.lookingAt}`);
    await page.screenshot({ path: `${SHOTS}/face-gaze.png` });
    await page.evaluate(() => document.getElementById('settingsBtn').click());
    await page.waitForTimeout(1200);
    console.log('   stats:', await page.locator('#stats').textContent());
  } catch (err) {
    fail(`synthetic face run: ${err.message.split('\n')[0]} | state ${JSON.stringify(await text(page).catch(() => ({})))}`);
  }
  const real = errors.filter((m) => !/INFO:|Created TensorFlow Lite|gl_context|OpenGL error checking|Graph successfully|was not found in|tfjs|Hi there|platform browser/.test(m));
  if (real.length) fail(real.join(' | ')); else ok('synthetic face run: no console errors');
  await browser.close();
} else {
  console.log('skip - synthetic face video not found');
}

server.close();
if (failures.length) { console.log(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log('\nall browser checks passed');
