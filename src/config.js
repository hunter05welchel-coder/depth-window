// Every tunable number lives here. Units: centimetres and seconds.
export const CFG = {
  cmPerPx: 0.018,          // physical size of one CSS pixel (Chromebook ~0.019, Galaxy A16 ~0.017)
  dfovDeg: { desktop: 70, phone: 78 }, // webcam diagonal field of view guess
  camGapCm: { desktop: 0.8, phone: 0.6 }, // camera distance past the screen edge
  defaultDistCm: { desktop: 55, phone: 32 }, // virtual head distance with no camera / face lost
  minDistCm: 12,
  maxDistCm: 150,
  strength: 1,             // 1 = physically correct parallax, higher exaggerates
  near: 0.5,
  far: 3000,
  filter: { minCutoff: 1.2, beta: 0.05, dCutoff: 1.0 }, // One Euro filter (cm, s)
  lostFaceMs: 600,         // after this long without a face, drift back to center
  returnRate: 2.5,         // how fast the view drifts back (1/s)
  dragCmPerPx: 0.09,       // no-camera mode: head move per pointer px
  roomDepthScale: 1.25,    // grid room depth = this * longest screen side
  popOutScale: 1,          // multiplier on how far objects float in front of the glass
  maxDpr: { desktop: 2, phone: 1.5 }, // starting render resolution cap
  minDpr: 0.75,            // adaptive quality never drops below this
  targetFps: 50,           // below this, resolution steps down (then shadows turn off)
  predictMaxMs: 90,        // how far ahead to extrapolate head motion between tracking results
  followRate: 30,          // per-second easing toward the predicted head position (removes steps)
};
