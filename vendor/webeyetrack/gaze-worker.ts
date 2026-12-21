// Depth Window gaze worker: one camera frame in, head landmarks + gaze point out.
// Runs WebEyeTrack (MIT, github.com/RedForestAI/WebEyeTrack): MediaPipe Face
// Landmarker for the face, then the BlazeGaze CNN on the eye patch, personalised
// by a few calibration samples. The same landmarks drive the 3D window.
import * as tf from '@tensorflow/tfjs';
import WebEyeTrack from './WebEyeTrack';
import { OPTIMIZED_OPTIONS } from './config';

let tracker: WebEyeTrack | null = null;
let busy = false;
let lastError = '';
let lastOpenAt = -Infinity;

self.onmessage = async (e: MessageEvent) => {
  const { type, payload } = e.data;
  if (type === 'init') {
    try {
      // 9 calibration points are kept (Hunter picked 9-dot calibration).
      tracker = new WebEyeTrack(9, 1e9, { ...OPTIMIZED_OPTIONS, slimResults: false });
      let delegate: 'GPU' | 'CPU' = 'GPU';
      try {
        await tracker.initialize(payload.baseUrl, true, { wasmPath: payload.wasmPath, modelPath: payload.modelPath, moduleWasm: true, delegate });
      } catch (err) {
        delegate = 'CPU';
        tracker = new WebEyeTrack(9, 1e9, { ...OPTIMIZED_OPTIONS, slimResults: false });
        await tracker.initialize(payload.baseUrl, true, { wasmPath: payload.wasmPath, modelPath: payload.modelPath, moduleWasm: true, delegate });
      }
      (self as any).postMessage({ type: 'ready', delegate, backend: tf.getBackend() });
    } catch (err: any) {
      (self as any).postMessage({ type: 'error', message: String(err?.message || err) });
    }
  } else if (type === 'frame') {
    const { bitmap, timestamp } = payload;
    if (!tracker || busy) { bitmap.close(); (self as any).postMessage({ type: 'skipped' }); return; }
    busy = true;
    try {
      const r = await tracker.step(bitmap, timestamp); // closes the bitmap
      if (r.gazeState === 'open' && r.facialLandmarks?.length) { lastOpenAt = performance.now(); lastError = ''; }
      const lm = r.facialLandmarks && r.facialLandmarks.length >= 478
        ? (r.facialLandmarks as any[]).map((p) => ({ x: p.x, y: p.y, z: p.z }))
        : null;
      (self as any).postMessage({ type: 'result', landmarks: lm, gaze: lm && r.gazeState === 'open' ? r.normPog : null, eyes: lm ? r.gazeState : 'none', ear: tracker.lastEAR, timestamp });
    } catch (err: any) {
      lastError = String(err?.message || err);
      (self as any).postMessage({ type: 'result', landmarks: null, gaze: null, error: lastError, timestamp });
    } finally {
      busy = false;
    }
  } else if (type === 'calib') {
    // The person is looking at (x, y), normalised to [-0.5, 0.5] with +y down.
    // Uses the newest open-eye frame directly (WebEyeTrack's handleClick would
    // ignore a retry at the same dot), and says why when it can't.
    if (!tracker) return;
    const g = tracker.latestGazeResult;
    const age = g ? performance.now() - lastOpenAt : Infinity;
    if (!g || age > 1500) {
      (self as any).postMessage({ type: 'calibrated', n: tracker.calibData.supportY.length, reason: lastError ? 'error' : 'eyes', error: lastError, ear: tracker.lastEAR });
      return;
    }
    try {
      await tracker.adapt([g.eyePatch as ImageData], [g.headVector], [g.faceOrigin3D], [[payload.x, payload.y]]);
      (self as any).postMessage({ type: 'calibrated', n: tracker.calibData.supportY.length });
    } catch (err: any) {
      (self as any).postMessage({ type: 'calibrated', n: tracker.calibData.supportY.length, reason: 'error', error: String(err?.message || err) });
    }
  } else if (type === 'resetCalib') {
    if (tracker) {
      tracker.calibData = { supportX: [], supportY: [], timestamps: [], ptType: [] };
      tracker.latestMouseClick = null;
      (tracker as any).affine = null;
    }
  }
};
export {};
