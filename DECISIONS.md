# Decisions

- 2026-12-21: "a visual simulation that uses eye and facial tracking to replicate 3d"
- 2026-12-21: Scenes — all four, switchable: classic grid room, space diorama, underwater tank, tiny model world.
- 2026-12-21: Depth — both ways (behind the screen and popping out).
- 2026-12-21: Devices — phone and Chromebook equally.
- 2026-12-21: Face does — look around (head/eye position) + eye gaze aiming.
- 2026-12-21: "I want actual 3d objects, not targets on tall poles" -> glossy shapes, float + spin and rest on the floor, shiny chrome + color.
- 2026-12-21: "The grid should also be a white room with black lines"
- 2026-12-21: "Use real code and software that are used to do this same thing, open source" (reference: ElstonWorks short "I Turned My Monitor Into a 3D Window Using a Webcam") -> built on MediaPipe Face Landmarker, three.js CameraUtils.frameCorners (Kooima), True3D Labs Window Mode tracking method (MIT).
- 2026-12-21: Hosting: public GitHub repo depth-window + GitHub Pages (camera is blocked in Claude artifacts).
- 2026-12-21: Phone feels smoother after the fix; "doesn't detect what or where I'm looking at" -> gaze: glow/highlight + shape reacts (spins faster, wobbles) + gaze dot; 9-dot calibration.
- 2026-12-21: Gaze engine: WebEyeTrack (MIT, Vanderbilt et al., 2025) vendored; its worker also supplies the head landmarks (one face model).
- 2026-12-21: "Eye tracking needs major improvements": points at wrong spot, jumpy, laggy. Screenshot: tracking 2 fps on the Galaxy A16 with WebEyeTrack's CNN. Picked "Both": head aiming + better calibration. WebEyeTrack removed (too heavy for his phone).
- 2026-12-21: "I want the seamless feel of being able to keep my head still but the pointer move to where I'm looking" -> model-based eye gaze: eye-in-head angle learned from iris + eyeLook blendshapes, composed with head pose geometrically; calibrate with head still.
