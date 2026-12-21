// Face landmarking off the main thread, so tracking never stalls rendering.
// Same pattern as True3D Labs' Window Mode LandmarkWorker (MIT): the page sends
// camera frames as ImageBitmaps, the worker answers with landmarks.
import { FaceLandmarker, FilesetResolver } from '../lib/mediapipe/vision_bundle.mjs';

let detector = null;

async function create(files, modelPath, delegate) {
  return FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: modelPath, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true, // Google's eyeLook* scores: learned eye-direction signals
    outputFacialTransformationMatrixes: true, // head pose, for head aiming
  });
}

self.onmessage = async (e) => {
  const { type, payload } = e.data;
  if (type === 'init') {
    try {
      // true = the ES-module build of the WASM loader, which module workers need.
      const files = await FilesetResolver.forVisionTasks(payload.wasmPath, true);
      let delegate = 'GPU';
      try { detector = await create(files, payload.modelPath, 'GPU'); }
      catch { delegate = 'CPU'; detector = await create(files, payload.modelPath, 'CPU'); }
      self.postMessage({ type: 'ready', delegate });
    } catch (err) {
      self.postMessage({ type: 'error', message: String(err && err.message || err) });
    }
  } else if (type === 'frame') {
    const { bitmap, timestamp } = payload;
    try {
      if (!detector) return;
      const res = detector.detectForVideo(bitmap, timestamp);
      const m = res.facialTransformationMatrixes?.[0];
      const cats = res.faceBlendshapes?.[0]?.categories;
      let look = null;
      if (cats) {
        look = {};
        for (const c of cats) if (c.categoryName.startsWith('eyeLook') || c.categoryName.startsWith('eyeBlink')) look[c.categoryName] = c.score;
      }
      self.postMessage({ type: 'landmarks', landmarks: res.faceLandmarks?.[0] || null, pose: m ? Array.from(m.data) : null, look, timestamp });
    } catch (err) {
      self.postMessage({ type: 'landmarks', landmarks: null, timestamp, error: String(err && err.message || err) });
    } finally {
      bitmap.close();
    }
  }
};
