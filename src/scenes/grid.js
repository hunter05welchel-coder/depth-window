// Scene 1: the grid room. A white room with black grid lines, lit with real
// shadows, holding glossy chrome + colored shapes: some float and spin (two of
// them in front of the glass), some rest on the floor. Everything is sized in cm
// from the physical screen so it reads right on a phone and on a laptop.
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../../lib/addons/RoundedBoxGeometry.js';
import { CFG } from '../config.js';

const WALL = '#f3f4f6';
const LINE = '#16181c';

function canvasTex(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// One grid cell per tile: crisp black line on white.
function gridTexture() {
  const t = canvasTex(256, (g, s) => {
    g.fillStyle = WALL; g.fillRect(0, 0, s, s);
    g.strokeStyle = LINE; g.lineWidth = 3.2;
    g.strokeRect(0, 0, s, s);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function contactTexture() {
  return canvasTex(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(0.45, 'rgba(0,0,0,0.25)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
}

function haloTexture() {
  return canvasTex(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
}

// Fractions of the room: x of W, y of H, z of depth (negative = behind the glass).
// size is relative to the base size; floor:true sits on the floor and stays still.
const OBJECTS = [
  { shape: 'knot', mat: 'chrome', x: -0.24, y: 0.16, z: -0.38, size: 1.0, spin: [0.35, 0.5] },
  { shape: 'crystal', mat: 'red', x: 0.27, y: 0.2, z: -0.62, size: 1.15, spin: [0.25, 0.4] },
  { shape: 'ring', mat: 'gold', x: 0.02, y: 0.26, z: -0.9, size: 1.25, spin: [0.5, 0.2] },
  { shape: 'sphere', mat: 'blue', x: -0.06, y: -0.02, z: 0.12, size: 0.75, spin: [0, 0.3] },
  { shape: 'octa', mat: 'magenta', x: 0.16, y: -0.12, z: 0.22, size: 0.65, spin: [0.6, 0.45] },
  { shape: 'cube', mat: 'teal', x: -0.28, z: -0.55, size: 1.1, floor: true, turn: 0.5 },
  { shape: 'sphere', mat: 'orange', x: 0.3, z: -0.3, size: 0.9, floor: true },
  { shape: 'dodeca', mat: 'chrome', x: 0.06, z: -0.85, size: 1.0, floor: true, turn: 0.3 },
];

const MATS = {
  chrome: { color: 0xe6e9ee, roughness: 0.03 },
  red: { color: 0xe8243c, roughness: 0.12 },
  gold: { color: 0xffb627, roughness: 0.1 },
  blue: { color: 0x2a6bff, roughness: 0.08 },
  magenta: { color: 0xe43dd8, roughness: 0.1 },
  teal: { color: 0x16c2ad, roughness: 0.14 },
  orange: { color: 0xff7a1a, roughness: 0.1 },
};

function geometry(shape, s) {
  switch (shape) {
    case 'knot': return new THREE.TorusKnotGeometry(s * 0.62, s * 0.2, 128, 16);
    case 'crystal': return new THREE.IcosahedronGeometry(s, 0);
    case 'ring': return new THREE.TorusGeometry(s * 0.8, s * 0.24, 32, 96);
    case 'sphere': return new THREE.SphereGeometry(s, 48, 32);
    case 'octa': return new THREE.OctahedronGeometry(s, 0);
    case 'cube': return new RoundedBoxGeometry(s * 1.5, s * 1.5, s * 1.5, 4, s * 0.18);
    case 'dodeca': return new THREE.DodecahedronGeometry(s, 0);
  }
}
// Half height when resting on the floor.
const restHeight = (shape, s) => (shape === 'cube' ? s * 0.75 : shape === 'dodeca' ? s * 0.8 : s);

export function createGridScene(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(WALL);
  scene.fog = new THREE.Fog(WALL, 40, 300);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT = null;

  const gridTex = gridTexture();
  const contactTex = contactTexture();
  const haloTex = haloTexture();
  const root = new THREE.Group();
  scene.add(root);
  const objects = [];
  let dims = { W: 1, H: 1, D: 1 };

  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 3;
  scene.add(key, key.target);

  function wallMesh(w, h, cell, material) {
    const tex = gridTex.clone();
    tex.needsUpdate = true;
    tex.repeat.set(w / cell, h / cell);
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new material({ map: tex, ...(material === THREE.MeshStandardMaterial ? { roughness: 0.92, metalness: 0, envMapIntensity: 0.75 } : {}) }));
  }

  // The five walls of a W x H x D room behind the glass (z from 0 to -D).
  function room(W, H, D, cell, material, target) {
    const V = THREE.Vector3, hp = Math.PI / 2;
    const walls = [
      [W, D, new V(0, -H / 2, -D / 2), [-hp, 0, 0]],
      [W, D, new V(0, H / 2, -D / 2), [hp, 0, 0]],
      [D, H, new V(-W / 2, 0, -D / 2), [0, hp, 0]],
      [D, H, new V(W / 2, 0, -D / 2), [0, -hp, 0]],
      [W, H, new V(0, 0, -D), [0, 0, 0]],
    ];
    for (const [w, h, pos, rot] of walls) {
      const m = wallMesh(w, h, cell, material);
      m.position.copy(pos); m.rotation.set(...rot);
      m.receiveShadow = true;
      target.add(m);
    }
  }

  // Reflections: chrome shows the room it sits in, plus a bright ceiling softbox.
  function buildEnvironment(W, H, D, cell) {
    const env = new THREE.Scene();
    env.background = new THREE.Color(WALL);
    const g = new THREE.Group();
    room(W, H, D, cell, THREE.MeshBasicMaterial, g);
    // Mirror the room in front of the glass so reflections are not empty behind you.
    const front = g.clone(); front.scale.z = -1;
    env.add(g, front);
    const box = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.7, D * 0.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 5, 5), side: THREE.DoubleSide }));
    box.rotation.x = Math.PI / 2; box.position.set(0, H / 2 - 0.05, -D * 0.35);
    env.add(box);
    // A dark band behind the viewer, like a horizon: chrome needs some black to reflect,
    // or it just looks white.
    const band = new THREE.Mesh(new THREE.PlaneGeometry(W * 3, H * 0.4), new THREE.MeshBasicMaterial({ color: 0x15181d, side: THREE.DoubleSide }));
    band.position.set(0, -H * 0.12, D * 0.9);
    env.add(band);
    envRT?.dispose();
    envRT = pmrem.fromScene(env, 0.02, 0.1, Math.max(W, H, D) * 4);
    scene.environment = envRT.texture;
    env.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
  }

  function build(W, H) {
    for (const c of [...root.children]) {
      root.remove(c);
      c.traverse((o) => { o.geometry?.dispose(); if (o.material?.map !== contactTex && o.material?.map !== haloTex) o.material?.map?.dispose?.(); o.material?.dispose?.(); });
    }
    objects.length = 0;
    const D = CFG.roomDepthScale * Math.max(W, H);
    dims = { W, H, D };
    const cell = Math.min(W, H) / 6;
    room(W, H, D, cell, THREE.MeshStandardMaterial, root);
    buildEnvironment(W, H, D, cell);

    // Key light from above, slightly left and in front of the glass, so shadows fall back into the room.
    const big = Math.max(W, H, D);
    key.position.set(-0.3 * W, H * 1.6, D * 0.5);
    key.target.position.set(0, -H / 2, -D * 0.55);
    const sc = key.shadow.camera;
    sc.left = sc.bottom = -big * 1.1; sc.right = sc.top = big * 1.1;
    sc.near = 0.1; sc.far = big * 6;
    sc.updateProjectionMatrix();
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = big * 0.0015;

    const base = 0.115 * Math.min(W, H);
    for (const O of OBJECTS) {
      const s = base * O.size;
      const m = MATS[O.mat];
      // Standard (not Physical) material: same chrome look from the environment map, far cheaper on phones.
      const mesh = new THREE.Mesh(geometry(O.shape, s), new THREE.MeshStandardMaterial({
        color: m.color, metalness: 1, roughness: m.roughness,
        flatShading: ['crystal', 'octa', 'dodeca'].includes(O.shape),
      }));
      mesh.castShadow = mesh.receiveShadow = true;
      const z = O.z > 0 ? O.z * D * CFG.popOutScale : O.z * D;
      const y = O.floor ? -H / 2 + restHeight(O.shape, s) : O.y * H;
      mesh.position.set(O.x * W, y, z);
      if (O.turn) mesh.rotation.y = O.turn;
      // Gaze glow: the shape's own color, lit up while you look at it.
      mesh.material.emissive = new THREE.Color(m.color);
      mesh.material.emissiveIntensity = 0;
      // Soft colored halo behind the shape, faded in while you look at it.
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: m.color, transparent: true, opacity: 0, depthWrite: false }));
      halo.scale.setScalar(s * 3.4);
      mesh.add(halo);
      root.add(mesh);
      if (O.floor) {
        // Soft contact shadow so floor pieces sit on the floor instead of hovering.
        const c = new THREE.Mesh(new THREE.PlaneGeometry(s * 2.6, s * 2.6),
          new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, depthWrite: false }));
        c.rotation.x = -Math.PI / 2;
        c.position.set(O.x * W, -H / 2 + 0.03, z);
        root.add(c);
      }
      const reach = { knot: 0.85, ring: 1.05, cube: 0.95 }[O.shape] || 1;
      objects.push({
        mesh, halo, name: `${O.mat} ${O.shape}`, baseY: y, floor: !!O.floor, spin: O.spin || [0, 0],
        phase: objects.length * 1.7, amp: H * 0.014, pop: z > 0, r: s * reach,
        turn: O.turn || 0, look: 0, spinT: 0, extraTurn: 0,
      });
    }
  }

  // gazeId = index of the shape being looked at (or null). Each shape eases its own
  // 'look' amount 0..1: it glows, spins up to 4x faster and wobbles while looked at.
  function update(t, eye, dt = 1 / 60, gazeId = null) {
    const ease = 1 - Math.exp(-dt * 8);
    objects.forEach((o, i) => {
      o.look += ((i === gazeId ? 1 : 0) - o.look) * ease;
      o.mesh.material.emissiveIntensity = o.look * 0.6;
      o.halo.material.opacity = o.look * 0.8;
      o.halo.visible = o.look > 0.01;
      const wobble = Math.sin(t * 11 + o.phase) * 0.18 * o.look;
      if (o.floor) {
        o.extraTurn += dt * 2.5 * o.look;
        o.mesh.rotation.set(0, o.turn + o.extraTurn, wobble * 0.7);
        o.mesh.position.y = o.baseY + Math.abs(Math.sin(t * 7)) * dims.H * 0.02 * o.look;
        return;
      }
      o.spinT += dt * (1 + 3 * o.look);
      o.mesh.position.y = o.baseY + Math.sin(t * 0.8 + o.phase) * o.amp;
      o.mesh.rotation.set(o.spinT * o.spin[0] + o.phase, o.spinT * o.spin[1] + o.phase, wobble);
    });
    // Light haze from the eye: the far end of the room is a touch softer.
    scene.fog.near = eye.z + dims.D * 0.3;
    scene.fog.far = eye.z + dims.D * 7;
  }

  // Each shape's centre and outline radius on screen (px), for gaze picking.
  const _c = new THREE.Vector3(), _e = new THREE.Vector3();
  function screenTargets(camera, wPx, hPx) {
    const out = [];
    objects.forEach((o, i) => {
      _c.copy(o.mesh.position).project(camera);
      if (_c.z > 1 || _c.z < -1) return;
      _e.copy(o.mesh.position); _e.x += o.r; _e.project(camera);
      const x = (_c.x + 1) / 2 * wPx, y = (1 - _c.y) / 2 * hPx;
      const r = Math.abs((_e.x - _c.x) / 2 * wPx);
      out.push({ id: i, x, y, r });
    });
    return out;
  }

  return { name: 'Grid room', scene, build, update, screenTargets, get dims() { return dims; }, objects };
}
