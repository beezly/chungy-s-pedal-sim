import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { config, UNITS, DEFAULT_ORDER } from './config.js';
import * as tex from './textures.js';
import { buildPedal, buildAmp, buildGuitar, buildPlug, glowSprite, knobAngle } from './models.js';

const v3 = (...a) => new THREE.Vector3(...a);
const Y = v3(0, 1, 0);

/** The room, the lights, the gear and the camera. */
export class Stage {
  constructor(canvas) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0605);
    this.scene.fog = new THREE.Fog(0x0a0605, 45, 95);
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    this.camera = new THREE.PerspectiveCamera(34, 1, 2, 160);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enablePan: false, enableDamping: true, dampingFactor: 0.08, rotateSpeed: 0.5, zoomSpeed: 0.6 });
    this.power = 0; // 0..1, follows the amp switch
    this.dip = 0; // lights browning out on a bzzt
    this.shake = 0;
    this.thump = 0;
    this.still = matchMedia('(prefers-reduced-motion: reduce)');
    this.swing = { a: 0, v: 0 };
    this.stomps = {};
    this.pixelRatio = Math.min(devicePixelRatio, 2);
    this.slow = 0;
    this.build();
  }

  build() {
    const { scene } = this;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 70), new THREE.MeshStandardMaterial({ map: tex.texture(tex.planks({ base: [92, 58, 35] }), { repeat: [7, 3] }), roughness: 0.62 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -0.02, 20);
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(120, 44), new THREE.MeshStandardMaterial({ map: tex.texture(tex.planks({ count: 7, base: [74, 52, 40], vary: 13 }), { repeat: [7, 2] }), roughness: 0.85 }));
    wall.position.set(0, 21, -14);
    floor.receiveShadow = wall.receiveShadow = true;
    this.rug = new THREE.Mesh(new THREE.BoxGeometry(1, 0.06, 1), new THREE.MeshStandardMaterial({ map: tex.texture(tex.rug()), roughness: 0.95 }));
    this.rug.receiveShadow = true;
    scene.add(floor, wall, this.rug);

    // the band's sign, hung off one nail so it can swing
    this.sign = new THREE.Group();
    const face = new THREE.TextureLoader().load(config.logo, () => {}, undefined, () => console.warn(`Logo not found: ${config.logo}`));
    face.colorSpace = THREE.SRGBColorSpace;
    face.anisotropy = 8;
    const rad = 5.4;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(rad, 96), new THREE.MeshPhysicalMaterial({ map: face, transparent: true, roughness: 0.38, metalness: 0.25, clearcoat: 0.5, clearcoatRoughness: 0.3 }));
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(rad - 0.03, rad - 0.03, 0.14, 96), new THREE.MeshStandardMaterial({ color: 0x4d4a48, metalness: 0.8, roughness: 0.5 }));
    rim.rotation.x = Math.PI / 2;
    rim.position.z = -0.08;
    disc.castShadow = false;
    rim.castShadow = true;
    disc.position.y = rim.position.y = -rad;
    this.sign.add(disc, rim);
    this.signFace = disc;
    this.holes = [];
    this.holeMat = new THREE.MeshStandardMaterial({ map: tex.texture(tex.bulletHole()), transparent: true, polygonOffset: true, polygonOffsetFactor: -3, roughness: 0.5, metalness: 0.4 });
    scene.add(this.sign);

    // festoon bulbs
    this.bulbs = [];
    const wire = [];
    const bulbGeo = new THREE.SphereGeometry(0.3, 16, 12);
    for (let i = 0; i < 15; i++) {
      const x = (i - 7) * 3.7, sag = Math.abs(Math.sin((i / 14) * Math.PI * 3)) * 1.5;
      const mat = new THREE.MeshStandardMaterial({ color: 0x4d3520, emissive: 0xffa54a, emissiveIntensity: 0 });
      const m = new THREE.Mesh(bulbGeo, mat);
      m.position.set(x, 0 - sag, 0);
      const g = glowSprite(0xffa040, 4.2);
      g.position.set(x, 0 - sag, 0.3);
      this.bulbs.push({ m, mat, g, lag: Math.random() });
      wire.push(v3(x, 0.32 - sag, 0));
    }
    this.festoon = new THREE.Group();
    this.festoon.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wire), 120, 0.05, 6), new THREE.MeshStandardMaterial({ color: 0x0b0b0b })));
    this.bulbs.forEach(({ m, g }) => this.festoon.add(m, g));
    scene.add(this.festoon);

    this.units = { amp: buildAmp(), guitar: buildGuitar() };
    for (const id of DEFAULT_ORDER) this.units[id] = buildPedal(id);
    const gt = this.units.guitar;
    gt.socket(gt.group, gt.jacks.out.pos.clone().addScaledVector(gt.jacks.out.out, -0.1), gt.jacks.out.out);
    for (const id in this.units) scene.add(this.units[id].group);

    // lights
    this.hemi = new THREE.HemisphereLight(0xffd9b0, 0x20130c, 0.5);
    this.key = new THREE.SpotLight(0xffe2bd, 0, 90, 0.62, 0.7, 1.2);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.03;
    this.key.shadow.radius = 4;
    this.signLight = new THREE.SpotLight(0xfff0dc, 0, 60, 0.5, 0.8, 1.2);
    this.blue = new THREE.SpotLight(0x3f7cff, 0, 90, 0.6, 1, 1.2);
    this.red = new THREE.SpotLight(0xff3b2f, 0, 90, 0.6, 1, 1.2);
    this.valves = new THREE.PointLight(0xff7a26, 0, 22, 1.6);
    this.spark = new THREE.PointLight(0xaed0ff, 0, 16, 1.5);
    scene.add(this.hemi, this.valves, this.spark);
    for (const l of [this.key, this.signLight, this.blue, this.red]) scene.add(l, l.target);

    const S = (this.sparkN = 90);
    this.sparkPos = new Float32Array(S * 3).fill(-99);
    this.sparkVel = Array.from({ length: S }, () => v3());
    this.sparkLife = new Float32Array(S);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    this.sparks = new THREE.Points(sg, new THREE.PointsMaterial({ map: tex.texture(tex.glow()), color: 0xcfe2ff, size: 0.55, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.sparks.frustumCulled = false;
    scene.add(this.sparks);
  }

  /** Two layouts: a wide stage, and a tall one for phones held upright. */
  layout(w, h, inset) {
    const tall = w / h < 0.95;
    const u = this.units;
    const place = (id, x, z, ry = 0, s = 1) => { const g = u[id].group; g.position.set(x, 0.05, z); g.rotation.y = ry; g.scale.setScalar(s); };
    let fit, look, dir;
    const big = 1.32; // the pedals are the stars, so they're larger than life
    if (tall) {
      place('squealer', 3.5, 5.4, 0, big); place('muffin', -2.95, 5.4, 0, big);
      place('phrase', 3.5, -2.6, 0, big); place('copycat', -2.95, -2.6, 0, big);
      place('amp', -0.6, -10, 0, 0.8);
      place('guitar', 5, 13.7, -1.2, 0.72);
      this.rug.scale.set(17.5, 1, 23); this.rug.position.set(0.2, 0, 3.2);
      this.sign.position.set(0, 16.6, -13.7); this.sign.scale.setScalar(0.76);
      this.festoon.position.set(0, 18, -13); this.festoon.scale.setScalar(0.7);
      fit = [[-6.7, 0, 5.4], [6.4, 0, 5.4], [2, 0, 13.6], [0, 16.4, -13.7]];
      look = v3(0, 1, 0); dir = v3(0, 1.02, 1);
    } else {
      place('squealer', 8.9, 3.2, 0, big); place('muffin', 2.05, 3.2, 0, big); place('phrase', -4.35, 3.2, 0, big); place('copycat', -9.75, 3.2, 0, big);
      place('amp', -4.8, -7.6);
      place('guitar', 17.6, 3.4, 0.12);
      this.rug.scale.set(31, 1, 14.5); this.rug.position.set(0.4, 0, 2.9);
      this.sign.position.set(9.6, 14.6, -13.7); this.sign.scale.setScalar(1.08);
      this.festoon.position.set(0, 16.2, -13); this.festoon.scale.setScalar(1);
      fit = [[-12.8, 0, 6.6], [18.6, 0, 6.6], [9.6, 14.4, -13.7], [0, 0, 8.6]];
      look = v3(2.6, 1.5, 0); dir = v3(0, 0.68, 1);
    }
    this.scene.updateMatrixWorld(true);
    const at = (l, x, y, z, tx, ty, tz) => { l.position.set(x, y, z); l.target.position.set(tx, ty, tz); };
    at(this.key, 7, 26, 17, 0, 0, 0);
    at(this.blue, -24, 16, 8, 0, 0, -4);
    at(this.red, 26, 14, 2, 2, 0, -2);
    const s = this.sign.position;
    at(this.signLight, s.x, s.y + 4, s.z + 12, s.x, s.y - 5, s.z);
    this.valves.position.copy(u.amp.group.position).add(v3(0, 5, -4));
    this.key.shadow.camera.near = 8;
    this.key.shadow.camera.far = 60;
    this.boxes = DEFAULT_ORDER.map((id) => { const { position: p, scale } = u[id].group, [hx, hy, hz] = u[id].box.map((v) => v * scale.x); return { x: p.x, z: p.z, hx, hy, hz }; });
    const [aw, ah, ad] = u.amp.size, as = u.amp.group.scale.x, ap = u.amp.group.position;
    this.boxes.push({ x: ap.x, z: ap.z, hx: (aw / 2) * as, hy: ah * as, hz: (ad / 2) * as });

    const cam = this.camera;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    // Keep the scene centred in the part of the window the controls don't cover.
    const vh = h - inset;
    cam.aspect = w / vh;
    dir.normalize();
    let dist = 12;
    const pts = fit.map((p) => v3(...p));
    let shiftY = 0;
    for (; dist < 110; dist += 0.5) {
      cam.position.copy(look).addScaledVector(dir, dist);
      cam.lookAt(look);
      cam.updateMatrixWorld(true);
      const ph = Math.tan((cam.fov * Math.PI) / 360), pw = ph * cam.aspect;
      const at = pts.map((p) => { const q = cam.worldToLocal(p.clone()); return q.z < -1 ? [q.x / -q.z / pw, q.y / -q.z / ph] : [9, 9]; });
      const ys = at.map((q) => q[1]), top = Math.max(...ys), bottom = Math.min(...ys);
      shiftY = (top + bottom) / 2;
      if ((top - bottom) / 2 < 0.96 && at.every((q) => Math.abs(q[0]) < 0.98)) break;
    }
    cam.setViewOffset(w, vh, 0, (-shiftY * vh) / 2, w, h);
    const c = this.controls;
    c.target.copy(look);
    const polar = Math.acos(dir.y);
    c.minPolarAngle = polar - 0.42; c.maxPolarAngle = Math.min(1.5, polar + 0.32);
    c.minAzimuthAngle = -0.6; c.maxAzimuthAngle = 0.6;
    c.minDistance = dist * 0.35; c.maxDistance = dist * 1.08;
    c.update();
  }

  /** World position and orientation of a plug sitting in a jack. */
  plugPose(jack) {
    const [id, side] = jack.split('.');
    const { group, jacks } = this.units[id];
    const j = jacks[side];
    const pos = group.localToWorld(j.pos.clone());
    const x = j.out.clone().applyQuaternion(group.quaternion).normalize();
    const z = j.exit.clone().applyQuaternion(group.quaternion).normalize();
    const y = z.clone().cross(x).normalize();
    return { pos: pos.addScaledVector(x, 0.1), quat: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)), out: x };
  }
  project(v) {
    const p = v.clone().project(this.camera), { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    return { x: (p.x + 1) * 0.5 * w, y: (1 - p.y) * 0.5 * h, behind: p.z > 1 };
  }
  ray(x, y) {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    const r = (this.caster ||= new THREE.Raycaster());
    r.setFromCamera(new THREE.Vector2((x / w) * 2 - 1, 1 - (y / h) * 2), this.camera);
    return r;
  }
  onPlane(x, y, height) {
    const { origin: o, direction: d } = this.ray(x, y).ray;
    const k = d.y < -0.02 ? (height - o.y) / d.y : 60;
    const p = o.clone().addScaledVector(d, Math.min(k, 90));
    p.x = THREE.MathUtils.clamp(p.x, -19, 21);
    p.z = THREE.MathUtils.clamp(p.z, -5.2, 17);
    p.y = height;
    return p;
  }

  setKnob(id, key, v) { const k = this.units[id]?.knobs?.[key]; if (k) k.rotation.y = knobAngle(v); }
  stomp(id) { this.stomps[id] = 1; }

  zap(pos, strength = 1) {
    this.spark.position.copy(pos).y += 0.6;
    this.spark.intensity = 260 * strength;
    this.dip = Math.max(this.dip, strength);
    if (!this.still.matches) this.shake = 0.16 * strength;
    let made = 0;
    for (let i = 0; i < this.sparkN && made < 26 * strength; i++) {
      if (this.sparkLife[i] > 0) continue;
      made++;
      this.sparkLife[i] = 0.25 + Math.random() * 0.5;
      this.sparkPos.set([pos.x, pos.y, pos.z], i * 3);
      this.sparkVel[i].set((Math.random() - 0.5) * 12, 3 + Math.random() * 9, (Math.random() - 0.5) * 12);
    }
  }
  shoot(point) {
    const hole = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 0.85), this.holeMat);
    hole.position.copy(this.sign.worldToLocal(point.clone()));
    hole.position.z += 0.01;
    hole.rotation.z = Math.random() * 6;
    this.sign.add(hole);
    this.holes.push(hole);
    if (this.holes.length > 14) { const h = this.holes.shift(); h.geometry.dispose(); this.sign.remove(h); }
    this.swing.v += (hole.position.x >= 0 ? 1 : -1) * 0.9;
  }

  render(dt, state) {
    const { units: u } = this;
    const on = state.power ? 1 : 0;
    this.power += (on - this.power) * Math.min(1, dt * (on ? 1.7 : 4));
    const P = this.power;
    this.dip *= Math.exp(-dt * 5);
    const flick = this.still.matches ? 1 - this.dip * 0.2 : 1 - this.dip * (0.35 + Math.random() * 0.5);
    const level = Math.min(1, (state.levels.amp || 0) * 1.3);

    this.hemi.intensity = 0.14 + 0.2 * P;
    this.scene.environmentIntensity = 0.1 + 0.14 * P;
    this.key.intensity = (22 + 215 * P) * flick;
    this.signLight.intensity = (130 + 120 * P) * (0.6 + 0.4 * flick);
    this.blue.intensity = 130 * P * flick;
    this.red.intensity = 90 * P * flick;
    this.valves.intensity = 190 * P * P * (0.8 + 0.3 * this.thump);
    this.spark.intensity *= Math.exp(-dt * 13);
    this.bulbs.forEach((b) => {
      const k = Math.max(0, Math.min(1, P * 2.2 - b.lag)) * (b.lag > 0.4 ? flick : 1 - this.dip * 0.3);
      b.mat.emissiveIntensity = 3.2 * k;
      b.g.material.opacity = 0.5 * k;
    });

    for (const id of DEFAULT_ORDER) {
      const { light, sw, swY } = u[id];
      const lit = P > 0.3 && state.on[id];
      const sig = Math.min(1, (state.levels[id] || 0) * 1.5);
      light.mat.emissiveIntensity = lit ? 3 + sig * 2 : 0;
      light.glow.material.opacity = lit ? 0.6 + 0.3 * sig : 0;
      this.stomps[id] = Math.max(0, (this.stomps[id] || 0) - dt * 6);
      sw.position.y = swY - 0.13 * Math.sin(this.stomps[id] * Math.PI);
    }
    u.amp.lamp.emissiveIntensity = 4 * P * flick;
    u.amp.glow.material.opacity = 0.75 * P * flick;
    // The speakers swell with the music. Smoothed, so it reads as movement, not flicker.
    this.thump += ((this.still.matches ? 0 : level) - this.thump) * Math.min(1, dt * 9);
    u.amp.cones.forEach((c) => c.scale.setScalar(1 + this.thump * 0.06));
    const gl = Math.min(1, (state.levels.guitar || 0) * 2.5);
    u.guitar.strings.forEach((s, i) => { s.position.x = (i - 2.5) * 0.2 + (state.playing ? (Math.random() - 0.5) * 0.05 * gl : 0); });

    const s = this.swing;
    s.v += (-s.a * 26 - s.v * 1.1) * dt;
    if (level > 0.75 && !this.still.matches) s.v += (Math.random() - 0.5) * 0.03;
    s.a += s.v * dt;
    this.sign.rotation.z = s.a * 0.35;

    for (let i = 0; i < this.sparkN; i++) {
      if (this.sparkLife[i] <= 0) continue;
      this.sparkLife[i] -= dt;
      const v = this.sparkVel[i];
      v.y -= 30 * dt;
      this.sparkPos[i * 3] += v.x * dt;
      this.sparkPos[i * 3 + 1] = this.sparkLife[i] <= 0 ? -99 : Math.max(0.1, this.sparkPos[i * 3 + 1] + v.y * dt);
      this.sparkPos[i * 3 + 2] += v.z * dt;
    }
    this.sparks.geometry.attributes.position.needsUpdate = true;

    this.controls.update();
    this.shake *= Math.exp(-dt * 9);
    const sx = (Math.random() - 0.5) * this.shake, sy = (Math.random() - 0.5) * this.shake;
    this.camera.position.x += sx; this.camera.position.y += sy;
    this.renderer.render(this.scene, this.camera);
    this.camera.position.x -= sx; this.camera.position.y -= sy;

    // Drop resolution on devices that can't keep up.
    this.slow = dt > 0.028 && dt < 0.2 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
    if (this.slow > 50 && this.pixelRatio > 1) {
      this.slow = 0;
      this.pixelRatio = Math.max(1, this.pixelRatio - 0.4);
      this.renderer.setPixelRatio(this.pixelRatio);
    }
  }
}
