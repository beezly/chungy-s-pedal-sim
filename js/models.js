import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { UNITS } from './config.js';
import * as tex from './textures.js';

/**
 * Pedals, amp and guitar. Each builder returns
 *   { group, jacks: {in/out: {pos, out, exit}}, knobs: {key: mesh}, ... }
 * Jack `out` is the direction a plug sticks out; `exit` is where its cable goes.
 */
const std = (o) => new THREE.MeshStandardMaterial(o);
const chrome = std({ color: 0xd8dadd, metalness: 1, roughness: 0.18 });
const steel = std({ color: 0x9b9ea3, metalness: 1, roughness: 0.38 });
const black = std({ color: 0x0f0f11, roughness: 0.42 });
const rubber = std({ color: 0x141416, roughness: 0.9 });
const cream = std({ color: 0xe9e2cd, roughness: 0.5 });
const v3 = (...a) => new THREE.Vector3(...a);

const mesh = (geo, mat, parent, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
};
const cyl = (r1, r2, h, seg = 32) => new THREE.CylinderGeometry(r1, r2, h, seg);

const glowTex = tex.texture(tex.glow());
export function glowSprite(color, size) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
  s.scale.setScalar(size);
  return s;
}

/** Fluted knob with a pointer line. Turning is rotation about Y. */
function knob(parent, x, y, z, r, { cap = black, line = 0xffffff, h = 0.55, skirt = false } = {}) {
  const g = new THREE.Group();
  const shape = new THREE.Shape();
  const N = 72;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const rr = r * (i % 6 < 3 ? 1 : 0.94);
    shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rr, Math.sin(a) * rr);
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 4 });
  geo.rotateX(-Math.PI / 2);
  mesh(geo, cap, g, 0, 0.06, 0);
  if (skirt) mesh(cyl(r * 1.45, r * 1.5, 0.07), cap, g, 0, 0.04, 0);
  const top = h + 0.115;
  mesh(cyl(r * 0.72, r * 0.72, 0.03), steel, g, 0, top, 0);
  const mark = new THREE.MeshBasicMaterial({ color: line });
  const m = mesh(new THREE.BoxGeometry(0.06, 0.03, r * 0.85), mark, g, 0, top + 0.018, -r * 0.5);
  m.castShadow = false;
  if (skirt) mesh(new THREE.BoxGeometry(0.05, 0.02, r * 0.4), mark, g, 0, 0.085, -r * 1.24).castShadow = false;
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}
export const knobAngle = (v) => (0.5 - v) * (Math.PI * 1.67);

function led(parent, x, y, z) {
  mesh(cyl(0.15, 0.17, 0.07, 20), chrome, parent, x, y + 0.03, z);
  const mat = std({ color: 0x3a0606, emissive: 0xff1a10, emissiveIntensity: 0, roughness: 0.25 });
  mesh(new THREE.SphereGeometry(0.1, 16, 12, 0, 7, 0, 1.6), mat, parent, x, y + 0.06, z);
  const glow = glowSprite(0xff2a18, 1.7);
  glow.position.set(x, y + 0.22, z);
  parent.add(glow);
  return { mat, glow };
}
function footswitch(parent, x, y, z) {
  mesh(cyl(0.36, 0.36, 0.12, 6), steel, parent, x, y + 0.06, z);
  mesh(cyl(0.27, 0.27, 0.2, 24), chrome, parent, x, y + 0.16, z);
  const g = new THREE.Group();
  g.position.set(x, y + 0.26, z);
  mesh(cyl(0.2, 0.2, 0.3, 24), chrome, g, 0, 0.05, 0);
  const dome = mesh(new THREE.SphereGeometry(0.23, 24, 12, 0, 7, 0, 1.5), chrome, g, 0, 0.17, 0);
  dome.scale.y = 0.5;
  parent.add(g);
  return g;
}
function jackSocket(parent, pos, out) {
  const g = new THREE.Group();
  mesh(cyl(0.3, 0.3, 0.1, 6), chrome, g, 0, 0.05, 0);
  mesh(cyl(0.22, 0.22, 0.16, 24), steel, g, 0, 0.08, 0);
  mesh(cyl(0.13, 0.13, 0.17, 20), std({ color: 0x020202, roughness: 1 }), g, 0, 0.082, 0);
  g.position.copy(pos);
  g.quaternion.setFromUnitVectors(v3(0, 1, 0), out);
  parent.add(g);
}

const paint = (color, extra) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, metalness: 0.15, clearcoat: 0.7, clearcoatRoughness: 0.22, ...extra });
const flake = () => {
  const c = tex.canvas(256, 256, (g, w, h) => { g.fillStyle = '#808080'; g.fillRect(0, 0, w, h); tex.speckle(g, w, h, 9000, 0.6); });
  return tex.texture(c, { srgb: false, repeat: [2, 2] });
};

export function buildPedal(id) {
  const [w, d, h] = UNITS[id].size;
  const group = new THREE.Group();
  const bump = flake();
  const bodies = {
    squealer: paint(0x2f8f4c, { metalness: 0.35, bumpMap: bump, bumpScale: 0.35 }),
    muffin: std({ color: 0xc9cbcc, metalness: 0.92, roughness: 0.36, bumpMap: bump, bumpScale: 0.25 }),
    phrase: paint(0xf07a12, { bumpMap: bump, bumpScale: 0.6 }),
    copycat: paint(0x17492d, { metalness: 0.5, bumpMap: bump, bumpScale: 0.6 }),
  };
  mesh(new RoundedBoxGeometry(w, h - 0.14, d, 5, id === 'muffin' ? 0.12 : 0.2), bodies[id], group, 0, h / 2 + 0.07, 0);
  mesh(new RoundedBoxGeometry(w - 0.12, 0.16, d - 0.12, 2, 0.06), id === 'muffin' ? steel : rubber, group, 0, 0.08, 0);

  const top = mesh(new THREE.PlaneGeometry(w, d), std({ map: tex.texture(tex.pedalTop(id, w, d)), transparent: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 }), group, 0, h + 0.006, 0);
  top.rotation.x = -Math.PI / 2;
  top.castShadow = false;

  const knobs = {};
  let sw, light;
  if (id === 'squealer') {
    knobs.drive = knob(group, -0.88, h, -1.72, 0.36);
    knobs.tone = knob(group, 0, h, -1.2, 0.27, { h: 0.45 });
    knobs.level = knob(group, 0.88, h, -1.72, 0.36);
    light = led(group, -1.08, h, -0.28);
    mesh(new RoundedBoxGeometry(1.75, 0.12, 1.45, 3, 0.05), black, group, 0, h + 0.03, 1.48);
    sw = new THREE.Group();
    sw.position.set(0, h + 0.14, 1.48);
    mesh(new RoundedBoxGeometry(1.5, 0.3, 1.2, 4, 0.1), chrome, sw);
    for (let i = -2; i <= 2; i++) mesh(new THREE.BoxGeometry(1.1, 0.05, 0.05), rubber, sw, 0, 0.16, i * 0.19);
    group.add(sw);
  } else if (id === 'muffin') {
    const o = { h: 0.6 };
    knobs.volume = knob(group, -1.4, h, -1.8, 0.47, o);
    knobs.tone = knob(group, 0, h, -1.8, 0.47, o);
    knobs.sustain = knob(group, 1.4, h, -1.8, 0.47, o);
    light = led(group, 1.38, h, 1.6);
    sw = footswitch(group, 0, h, 1.62);
    for (const x of [-1.78, 1.78]) for (const z of [-2.24, 2.24]) mesh(cyl(0.08, 0.08, 0.05, 12), steel, group, x, h + 0.02, z);
  } else if (id === 'phrase') {
    knobs.speed = knob(group, 0, h, -1.32, 0.44);
    light = led(group, 0.8, h, -1.9);
    sw = footswitch(group, 0, h, 1.5);
  } else {
    knobs.regen = knob(group, -0.72, h, -1.6, 0.33);
    knobs.mix = knob(group, 0.72, h, -1.6, 0.33);
    knobs.delay = knob(group, 0, h, -0.46, 0.33);
    light = led(group, -0.95, h, -0.5);
    sw = footswitch(group, 0.55, h, 1.62);
  }
  const jz = -0.55, jy = Math.min(0.9, h * 0.55);
  const jacks = {
    in: { pos: v3(w / 2, jy, jz), out: v3(1, 0, 0), exit: v3(0, 0, 1) },
    out: { pos: v3(-w / 2, jy, jz), out: v3(-1, 0, 0), exit: v3(0, 0, 1) },
  };
  for (const k in jacks) jackSocket(group, jacks[k].pos, jacks[k].out);
  return { id, group, jacks, knobs, sw, swY: sw.position.y, light, box: [w / 2, h, d / 2] };
}

export function buildAmp() {
  const group = new THREE.Group();
  const W = 15, H = 9.2, D = 4.6;
  const skin = std({ color: 0x141517, roughness: 0.75, bumpMap: tex.texture(tex.tolex(), { srgb: false, repeat: [6, 4] }), bumpScale: 1.4 });
  mesh(new RoundedBoxGeometry(W, H, D, 4, 0.22), skin, group, 0, H / 2 + 0.2, 0);
  const cloth = mesh(new THREE.PlaneGeometry(W - 1, 5.9, 24, 12), std({ map: tex.texture(tex.grille(), { repeat: [9, 4] }), roughness: 0.55, metalness: 0.35 }), group, 0, 3.75, D / 2 + 0.03);
  const trim = std({ color: 0xc9ccd0, metalness: 0.9, roughness: 0.3 });
  for (const y of [0.76, 6.74]) mesh(new THREE.BoxGeometry(W - 0.9, 0.09, 0.09), trim, group, 0, y, D / 2 + 0.05);
  for (const x of [-1, 1]) mesh(new THREE.BoxGeometry(0.09, 6, 0.09), trim, group, x * (W / 2 - 0.48), 3.75, D / 2 + 0.05);
  // two speakers, just visible through the cloth
  const cones = [-1, 1].map((x) => {
    const m = mesh(new THREE.CircleGeometry(2.45, 48), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false }), group, x * 3.4, 3.75, D / 2 + 0.04);
    m.castShadow = false;
    return m;
  });
  const badge = mesh(new THREE.PlaneGeometry(5, 1.25), std({ map: tex.texture(tex.ampBadge()), transparent: true, metalness: 0.6, roughness: 0.3 }), group, -2.9, 5.85, D / 2 + 0.12);
  badge.castShadow = false;

  // control panel, tilted back like the real thing
  const PW = W - 0.9, PH = 1.7;
  const names = [['volume', -2.8], ['treble', -0.9], ['middle', 1], ['bass', 2.9], ['reverb', 4.8]];
  const panel = new THREE.Group();
  panel.position.set(0, 8.02, D / 2 + 0.24);
  panel.rotation.x = -0.22;
  group.add(panel);
  mesh(new THREE.BoxGeometry(PW, PH, 0.12), std({ map: tex.texture(tex.ampPanel(PW, PH, [{ x: -5.6, name: 'Input' }, ...names.map(([k, x]) => ({ x, name: UNITS.amp.knobs[k][0] })), { x: 6.35, name: 'Power' }])), roughness: 0.35 }), panel);
  const knobs = {};
  for (const [k, x] of names) {
    const holder = new THREE.Group();
    holder.position.set(x, -0.2, 0.06);
    holder.rotation.x = Math.PI / 2;
    panel.add(holder);
    knobs[k] = knob(holder, 0, 0, 0, 0.3, { h: 0.4, skirt: true });
  }
  const lamp = std({ color: 0x3b0505, emissive: 0xff2010, emissiveIntensity: 0, roughness: 0.15 });
  const jewel = mesh(new THREE.SphereGeometry(0.22, 10, 7), lamp, panel, 6.35, -0.2, 0.1);
  jewel.scale.z = 0.7;
  const glow = glowSprite(0xff3014, 3);
  glow.position.set(6.35, -0.2, 0.4);
  panel.add(glow);
  jackSocket(panel, v3(-5.6, -0.2, 0.06), v3(0, 0, 1));
  mesh(new RoundedBoxGeometry(4.6, 0.3, 0.8, 3, 0.12), rubber, group, 0, H + 0.42, 0);
  for (const x of [-1, 1]) mesh(new THREE.BoxGeometry(0.5, 0.3, 0.9), chrome, group, x * 2.3, H + 0.32, 0);
  for (const x of [-1, 1]) for (const y of [0.45, H - 0.05]) for (const z of [-1, 1]) mesh(new RoundedBoxGeometry(0.7, 0.7, 0.7, 2, 0.2), chrome, group, x * (W / 2 - 0.29), y + 0.05, z * (D / 2 - 0.29));
  group.updateMatrixWorld(true);
  const pos = panel.localToWorld(v3(-5.6, -0.2, 0.06));
  const out = v3(0, 0, 1).applyQuaternion(panel.quaternion);
  return { id: 'amp', group, jacks: { in: { pos, out, exit: v3(0, -1, 0).applyQuaternion(panel.quaternion) } }, knobs, lamp, glow, cloth, cones, badge, size: [W, H, D] };
}

/** A single-cut plank with two pickups and a neck. Any resemblance is a tribute. */
export function buildGuitar() {
  const group = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(-0.75, 3.5);
  s.bezierCurveTo(-1.6, 3.75, -3.1, 3.7, -3.3, 2.3);
  s.bezierCurveTo(-3.45, 1.2, -2.7, 0.7, -2.75, -0.3);
  s.bezierCurveTo(-2.8, -1.4, -3.9, -1.9, -3.7, -3.4);
  s.bezierCurveTo(-3.4, -5.3, -1.5, -5.5, 0, -5.5);
  s.bezierCurveTo(1.6, -5.5, 3.5, -5.2, 3.75, -3.4);
  s.bezierCurveTo(3.95, -1.9, 2.85, -1.4, 2.75, -0.3);
  s.bezierCurveTo(2.7, 0.6, 3.4, 0.9, 3.3, 2);
  s.bezierCurveTo(3.2, 2.9, 2.3, 2.7, 2.0, 2);
  s.bezierCurveTo(1.7, 1.35, 0.95, 1.3, 0.85, 2.1);
  s.lineTo(0.75, 3.5);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.75, bevelEnabled: true, bevelSize: 0.14, bevelThickness: 0.14, bevelSegments: 4, curveSegments: 20 });
  geo.rotateX(-Math.PI / 2);
  mesh(geo, paint(0xb01822, { roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 }), group, 0, 0.2, 0);
  const top = 1.1;
  const guard = new THREE.Shape();
  guard.moveTo(-0.7, 3.3);
  guard.bezierCurveTo(-1.6, 3.5, -2.8, 3.3, -2.9, 2.2);
  guard.bezierCurveTo(-3, 1.2, -2.1, 0.7, -1.2, -1);
  guard.lineTo(1.2, -1);
  guard.bezierCurveTo(1.7, -0.3, 2.2, 0.4, 2.2, 1);
  guard.bezierCurveTo(1.6, 0.9, 0.9, 1.1, 0.7, 2);
  guard.lineTo(0.7, 3.3);
  const gg = new THREE.ExtrudeGeometry(guard, { depth: 0.05, bevelEnabled: false });
  gg.rotateX(-Math.PI / 2);
  mesh(gg, cream, group, 0, top, 0);
  mesh(new RoundedBoxGeometry(1.5, 0.14, 0.55, 3, 0.06), chrome, group, 0, top + 0.1, -0.7);
  mesh(new THREE.BoxGeometry(1.8, 0.1, 1.9), chrome, group, 0, top + 0.03, 2.9);
  const bp = mesh(new RoundedBoxGeometry(1.5, 0.18, 0.5, 3, 0.06), black, group, 0, top + 0.1, 2.2);
  bp.rotation.y = 0.16;
  for (const x of [-0.5, 0, 0.5]) mesh(cyl(0.12, 0.12, 0.42, 16), chrome, group, x, top + 0.17, 3.25).rotation.z = Math.PI / 2;
  mesh(new RoundedBoxGeometry(0.75, 0.06, 2.9, 2, 0.03), chrome, group, 2.25, top + 0.03, 2.6);
  knob(group, 2.25, top, 2.4, 0.24, { cap: chrome, line: 0x222222, h: 0.35 });
  knob(group, 2.25, top, 3.3, 0.24, { cap: chrome, line: 0x222222, h: 0.35 });
  const maple = std({ color: 0xc58b4a, roughness: 0.35 });
  const neck = mesh(new RoundedBoxGeometry(1.3, 0.55, 11.6, 3, 0.2), maple, group, 0, top + 0.02, -7.6);
  mesh(new THREE.BoxGeometry(1.24, 0.06, 11.4), std({ color: 0x3a2114, roughness: 0.5 }), group, 0, top + 0.31, -7.6);
  for (let i = 1; i < 21; i++) mesh(new THREE.BoxGeometry(1.24, 0.05, 0.05), steel, group, 0, top + 0.35, -13.2 + 18.4 * (1 - 2 ** (-i / 12)) * 0.86);
  mesh(new RoundedBoxGeometry(1.9, 0.4, 3.2, 3, 0.18), maple, group, -0.25, top - 0.05, -14.6);
  for (let i = 0; i < 6; i++) mesh(cyl(0.1, 0.1, 0.35, 10), chrome, group, -0.85, top + 0.25, -15.8 + i * 0.45);
  const strings = [];
  for (let i = 0; i < 6; i++) {
    const m = mesh(new THREE.BoxGeometry(0.035 - i * 0.003, 0.03, 16.6), chrome, group, (i - 2.5) * 0.2, top + 0.42, -5.1);
    m.castShadow = false;
    strings.push(m);
  }
  neck.castShadow = true;
  return { id: 'guitar', group, strings, jacks: { out: { pos: v3(-3.72, 0.72, 3), out: v3(-1, 0, 0.12).normalize(), exit: v3(0.12, 0, 1).normalize() } }, socket: jackSocket };
}

/** Pancake plug. Local +X points out of the jack, +Z is where the cable leaves. */
export function buildPlug(color) {
  const g = new THREE.Group();
  const along = (geo) => geo.rotateZ(Math.PI / 2);
  mesh(along(cyl(0.085, 0.085, 0.62, 14)), chrome, g, -0.24, 0, 0);
  mesh(along(cyl(0.17, 0.17, 0.12, 18)), chrome, g, 0.14, 0, 0);
  mesh(along(cyl(0.34, 0.34, 0.36, 28)), chrome, g, 0.36, 0, 0);
  mesh(along(cyl(0.27, 0.27, 0.02, 28)), std({ color, roughness: 0.5 }), g, 0.55, 0, 0);
  const boot = cyl(0.13, 0.17, 0.5, 16);
  boot.rotateX(Math.PI / 2);
  mesh(boot, chrome, g, 0.36, 0, 0.48);
  g.traverse((o) => { o.receiveShadow = false; });
  return g;
}
export const PLUG_TAIL = v3(0.36, 0, 0.7);
