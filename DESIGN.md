# Depth Window (working title)

**Pitch:** your screen becomes a window into a real 3D space. The webcam tracks your eyes, and the scene is re-drawn from exactly where your eyes are, so leaning left lets you see around the left wall and objects can float out in front of the glass.

## Core loop
- Every second: move your head, the view shifts with true perspective (off-axis projection).
- Every minute: switch scenes, recenter, try popping objects out toward you.
- Every session: show it to someone; close one eye for the strongest effect.

## How it works (open-source building blocks)
- Google MediaPipe Face Landmarker (478 landmarks incl. irises), running in a Web Worker (True3D Labs Window Mode pattern, MIT).
- Distance from iris size (11.7 mm average, True3D method with the diameter measured correctly), per-eye smoothing, nearer eye wins; x/y from the iris midpoint.
- One Euro filter on x/y/z.
- three.js CameraUtils.frameCorners (Kooima generalized perspective projection) builds the off-axis frustum through the screen rectangle (plane z = 0, size in cm from CSS px * cm-per-px).
- Recenter: the head position at that moment becomes "straight ahead" (absorbs camera-offset from screen center).
- No camera (blocked / denied): drag or mouse-move moves a virtual head so the scene can still be explored.

## Scenes (all switchable)
1. Grid room — white room, black grid lines, lit with real shadows; glossy chrome + colored shapes (torus knot, crystal, ring, spheres, octahedron float and spin, two in front of the glass; rounded cube, sphere, dodecahedron rest on the floor)
2. Space diorama — later
3. Underwater tank — later
4. Tiny model world — later

## Depth
Both ways: rooms go back behind the screen, a few objects float in front of it (kept near center so the frame edge does not cut them).

## Controls
- Camera: just move your head.
- Buttons: scene, recenter, camera preview toggle, settings (strength, screen size).
- Keyboard: R recenter, C camera preview, 1-4 scenes, arrows nudge the virtual head in no-camera mode. No F-keys.
- Touch: drag in no-camera mode; on-screen buttons >= 44 px.

## Eye gaze (built)
- WebEyeTrack: BlazeGaze CNN on the eye patch + head pose, personalised by a 9-dot calibration.
- Looking at a shape: it glows (emissive + colored halo), spins up to 4x faster and wobbles; floor shapes turn and hop. A gaze dot shows where it thinks you look.
- Picking is forgiving: nearest on-screen outline within ~12% of the screen, 200 ms dwell, 350 ms release.

## Later list
- Scenes 2-4.

## Open questions
- Final name.
- What gaze aiming should *do* when it lands on something (just highlight, or react?).

## Defaults I picked
- Plain ES modules, no bundler (editable, works on itch and as an artifact).
- Assumed webcam diagonal FOV 70 deg (laptop) / 78 deg (phone), 0.018 cm per CSS px; in src/config.js, screen size adjustable in settings.
- Object colors and layout, key light from above-front-left, neutral tone mapping.
- Model file mirrored from npm (ptmaker-vision-models, Apache-2.0 copy of Google's float16 face_landmarker.task) because Google's storage host is blocked from this workspace.
