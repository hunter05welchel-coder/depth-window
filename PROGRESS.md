# Progress

## Done
- Scaffold, libs (three 0.188.0, @mediapipe/tasks-vision 1.5.0), model, Sora font — all local, no CDN.
- Grid room: white walls + black grid, real shadows, chrome/color shapes (floating + floor).
- Tracking: worker-based Face Landmarker, iris-size distance, One Euro, recenter, settings, drag/mouse fallback.
- Off-axis via three.js frameCorners. Checks: 10 unit tests + browser scenarios on 3 viewports, fake-camera run, camera-refused fallback.

- Choppiness fix (2026-12-21): head motion extrapolated + eased between tracking results (Predictor), cheaper materials/shadows, adaptive resolution then shadows-off when under 50 fps, fps readout in Settings.

## Next
- Hunter tests real face tracking on phone + Chromebook (feel, distance accuracy, jitter).
- Scenes 2-4 (space, underwater, tiny world), then eye gaze aiming.

## Known issues
- Claude artifacts block the camera; the real version lives on GitHub Pages.
- Real-device feel (latency, distance calibration) can't be verified here.
