// Webcam + MediaPipe Face Landmarker in a Web Worker (landmark-worker.js).
// One light model at full camera speed: landmarks drive the 3D window, and the
// same landmarks + head pose drive the gaze pointer (see gazefeatures.js).

const LIB = new URL('../lib/', import.meta.url).href;
const WASM = LIB + 'mediapipe/wasm';
const MODEL = new URL('../models/face_landmarker.task', import.meta.url).href;
const INIT_TIMEOUT_MS = 30000;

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
    this.pose = null;        // latest 4x4 face transform (column-major, 16 numbers) or null
    this.look = null;        // latest eye blendshape scores
    this.fresh = false;      // a new result arrived since the last update()
    this.lastSeen = 0;       // performance.now() of the last result with a face
    this.delegate = '';
    this.error = '';
    this.rate = 0;           // tracking results per second
    this._n = 0; this._t0 = performance.now();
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

  loadModel() {
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL('./landmark-worker.js', import.meta.url), { type: 'module' });
      this.worker = w;
      const timer = setTimeout(() => reject(new Error('face tracker took too long to start')), INIT_TIMEOUT_MS);
      w.onerror = (e) => { clearTimeout(timer); reject(new Error(e.message || 'worker failed')); };
      w.onmessage = (e) => {
        const d = e.data;
        if (d.type === 'ready') { clearTimeout(timer); this.ready = true; this.delegate = d.delegate || ''; resolve(); }
        else if (d.type === 'error') { clearTimeout(timer); reject(new Error(d.message)); }
        else if (d.type === 'landmarks') this._onResult(d);
      };
      w.postMessage({ type: 'init', payload: { wasmPath: WASM, modelPath: MODEL } });
    });
  }

  _onResult(d) {
    this.inFlight = false;
    this._n++;
    const now = performance.now();
    if (now - this._t0 >= 1000) { this.rate = Math.round((this._n * 1000) / (now - this._t0)); this._n = 0; this._t0 = now; }
    this.landmarks = d.landmarks && d.landmarks.length >= 478 ? d.landmarks : null;
    this.pose = this.landmarks ? d.pose : null;
    this.look = this.landmarks ? d.look : null; // eyeLook*/eyeBlink* scores 0..1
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

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.worker?.terminate();
    this.worker = null;
  }
}
