# Progress

## Done
- Scaffold, libs (three 0.188.0, @mediapipe/tasks-vision 1.5.0), model, Sora font — all local, no CDN.
- Grid room: white walls + black grid, real shadows, chrome/color shapes (floating + floor).
- Tracking: worker-based Face Landmarker, iris-size distance, One Euro, recenter, settings, drag/mouse fallback.
- Off-axis via three.js frameCorners. Checks: 10 unit tests + browser scenarios on 3 viewports, fake-camera run, camera-refused fallback.

- Choppiness fix (2026-12-21): head motion extrapolated + eased between tracking results (Predictor), cheaper materials/shadows, adaptive resolution then shadows-off when under 50 fps, fps readout in Settings.

- Eye gaze (2026-12-21): WebEyeTrack worker (MediaPipe + BlazeGaze CNN) feeds head tracking AND gaze; 9-dot calibration overlay; nearest-outline picking with dwell; glow halo + emissive, faster spin + wobble, floor shapes hop; gaze dot (toggle in Settings); recalibrate in Settings. Falls back to head-only worker if the gaze model fails. Verified end to end with a synthetic face video (calibration 9/9, head swing, gaze on).

- Calibration fix (2026-12-21): Hunter's phone stuck on dot 1. Causes found: WebEyeTrack's eye-openness (EAR) used per-axis normalised landmarks, so portrait phone frames read eyes ~25% more closed (threshold 0.2 -> 'closed', no gaze); and its click debounce/proximity rule ignored every retry at the same dot. Fixed: EAR in pixel aspect, closed only when both eyes < 0.15 (one-eye viewing still works), calibration uses the latest open-eye frame directly with a reason on failure; eye openness + errors shown in Settings.

- Gaze rework (2026-12-21): WebEyeTrack removed (2 fps on Hunter's phone). Head aim + iris features + ridge regression on the landmark worker (now also outputs the head pose matrix); stare-based 9-dot calibration (~15 samples/dot, adaptive up to 2.5 s on slow tracking); tap-to-learn; One Euro pointer; Settings shows sample count + calibration error. Tracker loads in ~7 s instead of ~17 s headless.

- Eyes-only gaze (2026-12-21): model-based gaze (head pose x learned eye-in-head angle), eyeLook blendshapes added as features, head-still calibration, glance-aware One Euro. Unit-tested: head still + eye features move the pointer to the right spot; head turned 8 deg + moved still lands on target.

## Next
- Hunter tests real face tracking on phone + Chromebook (feel, distance accuracy, jitter).
- Hunter tests gaze on phone; check the Settings fps line (gaze adds a CNN per frame).
- Scenes 2-4 (space, underwater, tiny world).

## Known issues
- Claude artifacts block the camera; the real version lives on GitHub Pages.
- Real-device feel (latency, distance calibration) can't be verified here.
