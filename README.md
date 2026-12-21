# Depth Window

Your screen becomes a window into a real 3D room. The front camera tracks your eyes and the scene is redrawn from exactly where they are (head-coupled, off-axis perspective), so leaning left lets you see around the left wall and some targets float out in front of the glass.

**Play:** https://hunter05welchel-coder.github.io/depth-window/

- Tap **Start camera** and allow the camera. Close one eye for the strongest effect.
- **Recenter** makes your current spot "straight ahead".
- **Settings**: depth strength, screen size, smoothing.
- No camera? **Try without camera** and drag (phone) or move the mouse (computer).

Face tracking runs locally with MediaPipe Face Landmarker; no video leaves the browser.

## Built on
- **Google MediaPipe Face Landmarker** for eye/iris landmarks, in a Web Worker.
- **True3D Labs' Window Mode** (MIT, github.com/True3DLabs/WindowMode): iris-size distance method and worker pattern (iris diameter measured as a length here).
- **three.js `CameraUtils.frameCorners`**: Robert Kooima's generalized perspective projection, the same off-axis method as the official three.js portal example.
- Inspired by Johnny Lee's Wii head-tracking demo.

## Develop
Plain ES modules, no build step. Serve the folder over http(s) and open `index.html`.

- `npm run unit` — math tests (Node)
- `npm run check` — unit tests + browser checks (Playwright + Chrome)

## Credits
- three.js (MIT) — `lib/three.*.js`, `lib/addons`
- MediaPipe Tasks Vision 1.5.0 + Face Landmarker model (Apache-2.0) — `lib/mediapipe`, `models`
- Sora font (OFL) — `lib/fonts`
