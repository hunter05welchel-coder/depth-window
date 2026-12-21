// Webcam + face/gaze tracking in a Web Worker.
// Preferred: WebEyeTrack's worker (lib/webeyetrack/gaze-worker.js), which gives the
// face landmarks for the 3D window AND a gaze point, from one face model.
// Fallback: landmark-worker.js (head tracking only) if the gaze model can't start.

const LIB = new URL('../lib/', import.meta.url).href;
const WASM = LIB + 'mediapipe/wasm';
const MODEL = new URL('../models/face_landmarker.task', import.meta.url).href;
const GAZE_INIT_TIMEOUT_MS = 30000;

export class Tracker {
  constructor(video) {
    this.video = video;
    this.worker = null;
    this.stream = null;
    this.ready = false;
    this.inFlight = false;
    this.lastVideoTime = -1;
    this.lastTs = 0;
    this.landmarks = null;   // latest face (array of {x,y,z}) or null
    this.gaze = null;        // latest gaze point [x, y] in [-0.5, 0.5], +y down; null if none
    this.hasGaze = false;    // true when the gaze model is running
    this.fresh = false;      // a new result arrived since the last update()
    this.lastSeen = 0;       // performance.now() of the last result with a face
    this.delegate = '';
    this.backend = '';
    this.rate = 0;           // tracking results per second
    this._n = 0; this._t0 = performance.now();
    this._calib = null;      // resolver for a pending calibration sample
  }

  // Ask for the camera first so the permission prompt shows right away.
  async startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-camera-api');
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();
  }

  async loadModel() {
    try {
      await this._start(LIB + 'webeyetrack/gaze-worker.js', { baseUrl: LIB + 'webeyetrack', wasmPath: WASM, modelPath: MODEL }, GAZE_INIT_TIMEOUT_MS);
      this.hasGaze = true;
    } catch (err) {
      console.warn('gaze model unavailable, head tracking only:', err && err.message);
      this.worker?.terminate();
      await this._start(new URL('./landmark-worker.js', import.meta.url).href, { wasmPath: WASM, modelPath: MODEL }, GAZE_INIT_TIMEOUT_MS);
      this.hasGaze = false;
    }
  }

  _start(url, payload, timeoutMs) {
    return new Promise((resolve, reject) => {
      const w = new Worker(url, { type: 'module' });
      this.worker = w;
      const timer = setTimeout(() => reject(new Error('worker init timed out')), timeoutMs);
      w.onerror = (e) => { clearTimeout(timer); reject(new Error(e.message || 'worker failed')); };
      w.onmessage = (e) => {
        const d = e.data;
        if (d.type === 'ready') {
          clearTimeout(timer);
          this.ready = true; this.delegate = d.delegate || ''; this.backend = d.backend || '';
          resolve();
        } else if (d.type === 'error') { clearTimeout(timer); reject(new Error(d.message)); }
        else if (d.type === 'result' || d.type === 'landmarks') this._onResult(d);
        else if (d.type === 'skipped') this.inFlight = false;
        else if (d.type === 'calibrated') { const r = this._calib; this._calib = null; r?.(d); }
      };
      w.postMessage({ type: 'init', payload });
    });
  }

  _onResult(d) {
    this.inFlight = false;
    this._n++;
    const now = performance.now();
    if (now - this._t0 >= 1000) { this.rate = Math.round((this._n * 1000) / (now - this._t0)); this._n = 0; this._t0 = now; }
    this.landmarks = d.landmarks && d.landmarks.length >= 478 ? d.landmarks : null;
    this.gaze = this.landmarks && d.gaze ? d.gaze : null;
    this.eyes = d.eyes || (this.landmarks ? 'open' : 'none'); // 'open' | 'closed' | 'none'
    this.ear = d.ear || null;                                  // eye openness [left, right]
    this.error = d.error || '';
    this.fresh = true;
    if (this.landmarks) this.lastSeen = now;
  }

  // Call every animation frame. Sends the newest camera frame when the worker is free;
  // returns true when a new result has arrived since the last call.
  update() {
    const v = this.video;
    if (this.ready && !this.inFlight && v.readyState >= 2 && v.videoWidth && v.currentTime !== this.lastVideoTime) {
      this.inFlight = true;
      this.lastVideoTime = v.currentTime;
      const ts = Math.max(this.lastTs + 1, Math.round(performance.now()));
      this.lastTs = ts;
      createImageBitmap(v).then(
        (bitmap) => this.worker.postMessage({ type: 'frame', payload: { bitmap, timestamp: ts } }, [bitmap]),
        () => { this.inFlight = false; },
      );
    }
    const f = this.fresh;
    this.fresh = false;
    return f;
  }

  // Calibration sample: the person is looking at (x, y) in [-0.5, 0.5], +y down.
  // Resolves with { n: samples stored, reason?: 'eyes' | 'error' | 'timeout', error? }.
  calibrate(x, y) {
    if (!this.hasGaze) return Promise.resolve({ n: -1, reason: 'error', error: 'no gaze model' });
    return new Promise((resolve) => {
      this._calib = resolve;
      this.worker.postMessage({ type: 'calib', payload: { x, y } });
      setTimeout(() => { if (this._calib === resolve) { this._calib = null; resolve({ n: -1, reason: 'timeout' }); } }, 8000);
    });
  }

  resetCalibration() { if (this.hasGaze) this.worker.postMessage({ type: 'resetCalib' }); }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.worker?.terminate();
    this.worker = null;
  }
}
