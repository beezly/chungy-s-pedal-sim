import * as THREE from 'three';
import { buildPlug, PLUG_TAIL } from './models.js';
import { pulse, texture } from './textures.js';

const COLORS = [0xc4202b, 0x2361bd, 0xe3dfd0, 0x18181a, 0xd59a28, 0x3c7d4b, 0xc4202b, 0x2361bd, 0xe3dfd0, 0x18181a];
const N = 22, RADIAL = 8, R = 0.125;
const pulseCanvas = pulse();
const a = new THREE.Vector3(), b = new THREE.Vector3(), t = new THREE.Vector3(), n = new THREE.Vector3(), bn = new THREE.Vector3();

/** One lead: a Verlet rope between two plugs, skinned as a tube each frame. */
export class CableView {
  constructor(scene, index) {
    const color = COLORS[index % COLORS.length];
    this.scene = scene;
    this.index = index;
    this.p = Array.from({ length: N }, () => new THREE.Vector3());
    this.q = Array.from({ length: N }, () => new THREE.Vector3());
    this.fresh = true;
    this.length = 5;
    this.pulse = texture(pulseCanvas, { repeat: [3, 1] });
    this.mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55, emissive: 0xffb648, emissiveMap: this.pulse, emissiveIntensity: 0 });
    const geo = new THREE.BufferGeometry();
    const count = N * (RADIAL + 1);
    this.pos = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.nor = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const uv = new Float32Array(count * 2), idx = [];
    for (let i = 0; i < N; i++) for (let j = 0; j <= RADIAL; j++) {
      uv.set([i / (N - 1), j / RADIAL], (i * (RADIAL + 1) + j) * 2);
      if (i < N - 1 && j < RADIAL) { const k = i * (RADIAL + 1) + j, m = k + RADIAL + 1; idx.push(k, k + 1, m, k + 1, m + 1, m); }
    }
    geo.setAttribute('position', this.pos);
    geo.setAttribute('normal', this.nor);
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.plugs = [0, 1].map(() => {
      const group = buildPlug(color);
      scene.add(group);
      return { group, goal: new THREE.Vector3(), quat: new THREE.Quaternion(), hop: 0 };
    });
    scene.add(this.mesh);
  }

  /** Say where an end should be. Returns nothing; the plug eases there. */
  aim(end, pos, quat, snap) {
    const g = this.plugs[end];
    if (g.goal.distanceToSquared(pos) > 1) g.hop = 1;
    g.goal.copy(pos);
    g.quat.copy(quat);
    if (snap) { g.group.position.copy(pos); g.group.quaternion.copy(quat); g.hop = 0; }
  }

  step(dt, boxes, held) {
    const k = 1 - Math.exp(-dt * 14);
    this.plugs.forEach((pl, i) => {
      const g = pl.group;
      g.position.lerp(pl.goal, i === held ? 1 - Math.exp(-dt * 30) : k);
      if (pl.hop > 0.01 && i !== held) { // lift over things on the way
        const d = g.position.distanceTo(pl.goal);
        g.position.y += Math.min(1.2, d * 0.22) * k;
        pl.hop = d < 0.02 ? 0 : 1;
      }
      g.quaternion.slerp(pl.quat, k);
    });
    const { p, q } = this;
    const tail = (i, out, dist) => out.copy(PLUG_TAIL).setZ(PLUG_TAIL.z + dist).applyQuaternion(this.plugs[i].group.quaternion).add(this.plugs[i].group.position);
    tail(0, a, 0);
    tail(1, b, 0);
    if (this.fresh) {
      for (let i = 0; i < N; i++) { p[i].lerpVectors(a, b, i / (N - 1)); p[i].y += Math.sin((i / (N - 1)) * Math.PI) * 1.2; p[i].z += Math.sin((i / (N - 1)) * Math.PI) * 1.5; q[i].copy(p[i]); }
      this.fresh = false;
    }
    const want = Math.max(4.6, a.distanceTo(b) * 1.15 + 1.6);
    this.length += (want - this.length) * Math.min(1, dt * 5);
    const seg = this.length / (N - 1);
    const steps = 2, h = Math.min(dt, 1 / 30) / steps;
    for (let s = 0; s < steps; s++) {
      for (let i = 2; i < N - 2; i++) {
        t.subVectors(p[i], q[i]).multiplyScalar(0.965);
        q[i].copy(p[i]);
        p[i].add(t);
        p[i].y -= 55 * h * h;
      }
      for (let it = 0; it < 10; it++) {
        tail(0, p[0], 0); tail(0, p[1], seg);
        tail(1, p[N - 1], 0); tail(1, p[N - 2], seg);
        for (let i = 1; i < N - 2; i++) {
          t.subVectors(p[i + 1], p[i]);
          const len = t.length() || 1e-4, w0 = i === 1 ? 0 : 1, w1 = i === N - 3 ? 0 : 1;
          if (w0 + w1 === 0) continue;
          t.multiplyScalar((len - seg) / len / (w0 + w1));
          if (w0) p[i].add(t);
          if (w1) p[i + 1].sub(t);
        }
        // Stiffness: near neighbours resist folding, so it curves instead of kinking.
        for (let gap = 2; gap <= 5; gap++) for (let i = 0; i + gap < N; i++) {
          const j = i + gap, least = seg * gap * (1 - 0.022 * gap * gap);
          t.subVectors(p[j], p[i]);
          const len = t.length() || 1e-4;
          if (len >= least) continue;
          const w0 = i < 2 ? 0 : 1, w1 = j > N - 3 ? 0 : 1;
          if (w0 + w1 === 0) continue;
          t.multiplyScalar((0.5 * (len - least)) / len / (w0 + w1));
          if (w0) p[i].add(t);
          if (w1) p[j].sub(t);
        }
      }
      for (let i = 2; i < N - 2; i++) {
        const v = p[i];
        for (const { x, z, hx, hy, hz } of boxes) {
          const dx = v.x - x, dz = v.z - z, ox = hx + R - Math.abs(dx), oz = hz + R - Math.abs(dz), oy = hy + R - v.y;
          if (ox <= 0 || oz <= 0 || oy <= 0) continue;
          if (oy < 0.5 || (oy < ox && oy < oz)) v.y = hy + R;
          else if (ox < oz) v.x += Math.sign(dx) * ox;
          else v.z += Math.sign(dz) * oz;
        }
        if (v.y < R + 0.06) { v.y = R + 0.06; q[i].x += (v.x - q[i].x) * 0.35; q[i].z += (v.z - q[i].z) * 0.35; }
      }
    }
    this.skin();
  }

  skin() {
    const { p, pos, nor } = this;
    n.set(0, 1, 0);
    let k = 0;
    for (let i = 0; i < N; i++) {
      t.subVectors(p[Math.min(N - 1, i + 1)], p[Math.max(0, i - 1)]).normalize();
      bn.crossVectors(t, n);
      if (bn.lengthSq() < 1e-6) bn.set(1, 0, 0);
      bn.normalize();
      n.crossVectors(bn, t).normalize();
      for (let j = 0; j <= RADIAL; j++, k++) {
        const an = (j / RADIAL) * Math.PI * 2, c = Math.cos(an), s = Math.sin(an);
        const nx = n.x * c + bn.x * s, ny = n.y * c + bn.y * s, nz = n.z * c + bn.z * s;
        nor.setXYZ(k, nx, ny, nz);
        pos.setXYZ(k, p[i].x + nx * R, p[i].y + ny * R, p[i].z + nz * R);
      }
    }
    pos.needsUpdate = nor.needsUpdate = true;
  }

  /** level 0..1; dir +1 when signal flows from end 0 to end 1. */
  flow(level, dir, dt, hum) {
    this.mat.emissive.set(hum ? 0xff2a14 : 0xffb648);
    this.pulse.offset.x -= dir * dt * (hum ? 5 : 1.7);
    const goal = level * (hum ? 0.8 + Math.random() : 2.4);
    this.mat.emissiveIntensity += (goal - this.mat.emissiveIntensity) * Math.min(1, dt * 18);
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.plugs.forEach((p) => { this.scene.remove(p.group); p.group.traverse((o) => o.geometry?.dispose()); });
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.pulse.dispose();
  }
}
