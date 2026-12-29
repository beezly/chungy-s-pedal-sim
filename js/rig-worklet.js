/*
 * Wadcutter Blues pedalboard: the audio engine.
 *
 * Everything here works in volts, the way the real circuits do. It has no
 * dependencies, so the same file runs in the browser's audio thread and in
 * Node (see tools/test-dsp.mjs).
 *
 *   guitar -> any order of pedals -> tube combo amp -> (speaker IR, in audio.js)
 */

const TAU = Math.PI * 2;
const VT = 0.02585; // thermal voltage at room temperature
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
/** Audio-taper pot: 10% of the track at half rotation. */
const audioTaper = (x) => (Math.pow(81, x) - 1) / 80;

// ───────────────────────────── building blocks ─────────────────────────────

/** Polyphase IIR half-band filter pair, used for 2x up/down-sampling. */
const HB_A = [0.07711507983241622, 0.4820706250610472, 0.7968204713315797, 0.9412514277740471];
const HB_B = [0.2659685265210946, 0.6651041532634957, 0.8841015085506159, 0.9820054141886075];

class AllpassPath {
  constructor(coefs) {
    this.c = coefs;
    this.x = new Float64Array(coefs.length);
    this.y = new Float64Array(coefs.length);
  }
  tick(v) {
    const { c, x, y } = this;
    for (let i = 0; i < c.length; i++) {
      const out = c[i] * (v - y[i]) + x[i];
      x[i] = v;
      y[i] = out;
      v = out;
    }
    return v;
  }
}

class Half {
  constructor() {
    this.ua = new AllpassPath(HB_A);
    this.ub = new AllpassPath(HB_B);
    this.da = new AllpassPath(HB_A);
    this.db = new AllpassPath(HB_B);
  }
  up(src, dst, n) {
    for (let i = 0; i < n; i++) {
      dst[2 * i] = this.ua.tick(src[i]);
      dst[2 * i + 1] = this.ub.tick(src[i]);
    }
  }
  down(src, dst, n) {
    for (let i = 0; i < n; i++) {
      dst[i] = 0.5 * (this.da.tick(src[2 * i + 1]) + this.db.tick(src[2 * i]));
    }
  }
}

/** Runs a per-sample function at 4x the host rate so clipping doesn't alias. */
class Oversampler4 {
  constructor() {
    this.a = new Half();
    this.b = new Half();
    this.b2 = new Float64Array(256);
    this.b4 = new Float64Array(512);
  }
  run(buf, n, unit) {
    this.a.up(buf, this.b2, n);
    this.b.up(this.b2, this.b4, n * 2);
    unit.nonlinear(this.b4, n * 4);
    this.b.down(this.b4, this.b2, n * 2);
    this.a.down(this.b2, buf, n);
  }
}

class OnePole {
  constructor() { this.z = 0; this.a = 1; }
  lp(fc, fs) { this.a = 1 - Math.exp((-TAU * fc) / fs); return this; }
  low(x) { return (this.z += this.a * (x - this.z)); }
  high(x) { return x - this.low(x); }
}

/** Direct-form IIR up to third order, set from analogue s-domain coefficients. */
class Analog {
  constructor() {
    this.b = [1, 0, 0, 0];
    this.a = [1, 0, 0, 0];
    this.s = new Float64Array(3);
  }
  /** H(s) = (b0 + b1 s + b2 s² + b3 s³) / (a0 + ...), via the bilinear transform. */
  set(b, a, fs) {
    const N = 3;
    const c = 2 * fs;
    const conv = (p) => {
      const out = [0, 0, 0, 0];
      for (let k = 0; k <= N; k++) {
        const g = (p[k] || 0) * c ** k;
        if (!g) continue;
        // (1 - z)^k (1 + z)^(N-k)
        let poly = [1];
        for (let i = 0; i < N; i++) {
          const sgn = i < k ? -1 : 1;
          const next = new Array(poly.length + 1).fill(0);
          poly.forEach((v, j) => { next[j] += v; next[j + 1] += sgn * v; });
          poly = next;
        }
        for (let i = 0; i <= N; i++) out[i] += g * poly[i];
      }
      return out;
    };
    const B = conv(b);
    const A = conv(a);
    this.b = B.map((v) => v / A[0]);
    this.a = A.map((v) => v / A[0]);
  }
  tick(x) {
    const { a, b, s } = this;
    const y = b[0] * x + s[0];
    s[0] = b[1] * x - a[1] * y + s[1];
    s[1] = b[2] * x - a[2] * y + s[2];
    s[2] = b[3] * x - a[3] * y;
    return y;
  }
  /** Magnitude in dB at frequency f; used by the tests. */
  db(f, fs) {
    const w = (TAU * f) / fs;
    const mag = (p) => {
      let re = 0, im = 0;
      p.forEach((v, k) => { re += v * Math.cos(w * k); im -= v * Math.sin(w * k); });
      return Math.hypot(re, im);
    };
    return 20 * Math.log10(mag(this.b) / mag(this.a));
  }
}

/**
 * An op-amp or transistor gain stage with antiparallel silicon diodes in the
 * feedback loop. This is the heart of both the overdrive and the fuzz.
 *
 *   C dv/dt + v/Rf + 2 Is sinh(v / nVt) = i_in
 *
 * Solved implicitly every (oversampled) sample with Newton's method. The start
 * point is an upper bound on |v|, so convergence is monotonic and can't blow up.
 */
class DiodeFeedback {
  constructor({ rin, cin, cf, is = 2.52e-9, n = 1.752 }) {
    Object.assign(this, { rin, cin, cf, is, nvt: n * VT });
    this.vc = 0; // charge on the input capacitor
    this.v = 0; // voltage across the diodes
    this.setup(192000, 100e3);
  }
  setup(fs, rf) {
    const T = 1 / fs;
    this.gi = 1 / (this.rin + T / this.cin);
    this.kc = T / this.cin;
    this.gc = this.cf / T;
    this.g = this.gc + 1 / rf;
  }
  tick(vin) {
    const i = (vin - this.vc) * this.gi;
    this.vc += i * this.kc;
    const target = i + this.gc * this.v;
    const I = Math.abs(target);
    const { g, is, nvt } = this;
    let v = Math.min(I / g, nvt * Math.asinh(I / (2 * is)));
    for (let k = 0; k < 6; k++) {
      const e = Math.exp(v / nvt);
      const f = g * v + is * (e - 1 / e) - I;
      const step = f / (g + (is / nvt) * (e + 1 / e));
      v -= step;
      if (Math.abs(step) < 1e-6) break;
    }
    return (this.v = target < 0 ? -v : v);
  }
}

/** A 9 V op-amp or transistor running out of headroom. */
const rail = (v, lim) => {
  const x = v / lim;
  return lim * x / Math.pow(1 + x * x * x * x, 0.25);
};

// ───────────────────────────────── pedals ──────────────────────────────────

/** Base: true-bypass switching, knob smoothing, metering. */
class Pedal {
  constructor(fs, defaults) {
    this.fs = fs;
    this.p = { ...defaults };
    this.t = { ...defaults };
    this.on = true;
    this.wet = 1;
    this.level = 0;
    this.dry = new Float64Array(128);
    this.dirty = true;
  }
  glide() {
    for (const k in this.t) {
      const d = this.t[k] - this.p[k];
      if (d === 0) continue;
      this.p[k] = Math.abs(d) < 1e-4 ? this.t[k] : this.p[k] + d * 0.12;
      this.dirty = true;
    }
    if (this.dirty) { this.update(this.p); this.dirty = false; }
  }
  run(buf, n) {
    this.glide();
    const goal = this.on ? 1 : 0;
    if (goal || this.wet > 0) {
      this.dry.set(buf.subarray(0, n));
      this.process(buf, n);
      const step = 1 / (0.004 * this.fs);
      for (let i = 0; i < n; i++) {
        if (this.wet !== goal) this.wet = clamp(this.wet + (goal ? step : -step), 0, 1);
        buf[i] = this.dry[i] + (buf[i] - this.dry[i]) * this.wet;
      }
      if (!goal && this.wet === 0) this.sleep();
    }
  }
  sleep() {}
  update() {}
}

/** Green overdrive: soft clipping in the op-amp feedback loop, mid hump. */
class Squealer extends Pedal {
  constructor(fs) {
    super(fs, { drive: 0.45, tone: 0.5, level: 0.7 });
    this.os = new Oversampler4();
    // 4.7k + 47n to ground sets the 720 Hz corner that gives the mid hump.
    this.clip = new DiodeFeedback({ rin: 4.7e3, cin: 47e-9, cf: 51e-12 });
    this.tone = new Analog();
    this.hp = new OnePole().lp(16, fs);
  }
  update({ drive, tone, level }) {
    this.clip.setup(this.fs * 4, 51e3 + 500e3 * audioTaper(drive));
    // Active tone control, solved from the schematic by nodal analysis:
    // 1k + 220n low-pass, 20k pot between the op-amp inputs, wiper to 220R + 220n.
    const g = 1e-3, gb = 1e-4, C = 0.22e-6, Rz = 220, Rfb = 1e3;
    const t = clamp(tone, 0.02, 0.98);
    const R1 = t * 20e3, R2 = (1 - t) * 20e3;
    const G = 1 / R1 + 1 / R2, k = 1 + G * Rz;
    this.tone.set(
      [g * G, g * (C * k + (Rfb / R2) * C)],
      [(g + gb) * G, (g + gb) * C * k + C * G + C / R1, C * C * k],
      this.fs,
    );
    this.gain = 2.2 * audioTaper(level);
  }
  nonlinear(b, n) {
    for (let i = 0; i < n; i++) b[i] = rail(b[i] + this.clip.tick(b[i]), 4.2);
  }
  process(buf, n) {
    this.os.run(buf, n, this);
    for (let i = 0; i < n; i++) buf[i] = this.hp.high(this.tone.tick(buf[i])) * this.gain;
  }
}

/** Four-transistor fuzz: boost, two diode-clipped stages, passive scooped tone. */
class Muffin extends Pedal {
  constructor(fs) {
    super(fs, { volume: 0.55, tone: 0.5, sustain: 0.65 });
    this.os = new Oversampler4();
    this.c1 = new DiodeFeedback({ rin: 10e3, cin: 100e-9, cf: 470e-12 });
    this.c2 = new DiodeFeedback({ rin: 10e3, cin: 100e-9, cf: 470e-12 });
    // 470k in the feedback path, lowered by the transistors' finite gain (~100).
    this.c1.setup(fs * 4, 320e3);
    this.c2.setup(fs * 4, 320e3);
    this.inHp = new OnePole().lp(28, fs * 4);
    this.inLp = new OnePole().lp(3200, fs * 4);
    this.tone = new Analog();
    this.hp = new OnePole().lp(20, fs);
  }
  update({ volume, tone, sustain }) {
    this.sus = 0.012 + 0.99 * audioTaper(sustain);
    // 39k/10n low-pass and 4n/22k high-pass joined by a 100k pot.
    const ga = 1 / 39e3, gb = 1 / 22e3, gp = 1 / 100e3, ca = 10e-9, cb = 4e-9;
    const t = clamp(tone, 0, 1);
    const a0 = ga + gp, b0 = gb + gp;
    this.tone.set(
      [(1 - t) * ga * b0 + t * gp * ga,
        (1 - t) * (ga * cb + gp * cb) + t * cb * a0,
        t * ca * cb],
      [a0 * b0 - gp * gp, a0 * cb + b0 * ca, ca * cb],
      this.fs,
    );
    this.gain = 4 * audioTaper(volume);
  }
  nonlinear(b, n) {
    for (let i = 0; i < n; i++) {
      const boosted = rail(-12 * this.inLp.low(this.inHp.high(b[i])), 3.6);
      const first = -this.c1.tick(boosted * this.sus);
      b[i] = -this.c2.tick(first);
    }
  }
  process(buf, n) {
    this.os.run(buf, n, this);
    for (let i = 0; i < n; i++) buf[i] = this.hp.high(this.tone.tick(buf[i])) * this.gain;
  }
}

/** Four FET all-pass stages swept by one LFO, mixed with dry, a little feedback. */
class Phrase extends Pedal {
  constructor(fs) {
    super(fs, { speed: 0.35 });
    this.ph = 0;
    this.x = new Float64Array(4);
    this.y = new Float64Array(4);
    this.fb = 0;
  }
  update({ speed }) { this.inc = (0.08 * Math.pow(90, speed)) / this.fs; }
  process(buf, n) {
    const { x, y } = this;
    let a = 0;
    for (let i = 0; i < n; i++) {
      this.ph += this.inc;
      if (this.ph >= 1) this.ph -= 1;
      if ((i & 7) === 0) {
        const tri = 1 - Math.abs(2 * this.ph - 1);
        // FET resistance against 47n: the notches sweep roughly 90 Hz to 2.4 kHz.
        const fc = 180 * Math.pow(13, tri * tri * (3 - 2 * tri));
        const w = Math.tan((Math.PI * fc) / this.fs);
        a = (w - 1) / (w + 1);
      }
      const dry = buf[i];
      let v = dry - 0.3 * this.fb;
      for (let k = 0; k < 4; k++) {
        const out = a * (v - y[k]) + x[k];
        x[k] = v;
        y[k] = out;
        v = out;
      }
      this.fb = v;
      buf[i] = 0.62 * (dry + v);
    }
  }
  sleep() { this.x.fill(0); this.y.fill(0); this.fb = 0; }
}

/** Bucket-brigade analogue delay: dark, companded, warps when you turn Delay. */
class Copycat extends Pedal {
  constructor(fs) {
    super(fs, { delay: 0.6, regen: 0.35, mix: 0.45 });
    this.buf = new Float64Array(Math.ceil(fs * 0.8));
    this.w = 0;
    this.len = 0;
    this.wow = 0;
    this.lp = Array.from({ length: 6 }, () => new OnePole());
    this.dc = new OnePole().lp(60, fs);
    this.ret = 0;
  }
  update({ delay, regen, mix }) {
    const s = 0.03 * Math.pow(20, delay); // 30 to 600 ms
    this.goal = s * this.fs;
    if (!this.len) this.len = this.goal;
    // Slower clock means less bandwidth, exactly as in a real BBD.
    const fc = clamp(2100 / Math.sqrt(s / 0.3), 1900, 5200) * 1.6;
    this.lp.forEach((f) => f.lp(fc, this.fs));
    this.regen = 1.12 * regen;
    this.mix = 1.25 * mix;
  }
  process(buf, n) {
    const B = this.buf, N = B.length, lp = this.lp;
    for (let i = 0; i < n; i++) {
      this.len += (this.goal - this.len) * 0.00012;
      this.wow += (TAU * 0.7) / this.fs;
      const d = this.len * (1 + 0.0011 * Math.sin(this.wow));
      let r = this.w - d;
      while (r < 0) r += N;
      const i1 = Math.floor(r), f = r - i1;
      const y0 = B[(i1 + N - 1) % N], y1 = B[i1 % N], y2 = B[(i1 + 1) % N], y3 = B[(i1 + 2) % N];
      const c1 = 0.5 * (y2 - y0), c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3, c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
      let wet = ((c3 * f + c2) * f + c1) * f + y1;
      wet = lp[5].low(lp[4].low(lp[3].low(wet)));
      const dry = buf[i];
      let send = this.dc.high(dry + wet * this.regen) + (Math.random() - 0.5) * 6e-5;
      send = lp[2].low(lp[1].low(lp[0].low(send)));
      B[this.w] = 0.9 * Math.tanh(send / 0.9);
      if (++this.w === N) this.w = 0;
      buf[i] = dry + wet * this.mix;
    }
  }
  sleep() { this.buf.fill(0); this.lp.forEach((f) => { f.z = 0; }); this.dc.z = 0; }
}

// ─────────────────────────────────── amp ───────────────────────────────────

/** Lookup table with linear interpolation, clamped at both ends. */
class Table {
  constructor(lo, hi, size, fn) {
    this.lo = lo;
    this.k = (size - 1) / (hi - lo);
    this.last = size - 1.001;
    this.d = Float64Array.from({ length: size }, (_, i) => fn(lo + i / this.k));
  }
  at(x) {
    const p = clamp((x - this.lo) * this.k, 0, this.last);
    const i = p | 0;
    return this.d[i] + (p - i) * (this.d[i + 1] - this.d[i]);
  }
}

/**
 * 12AX7 common-cathode stage. Koren's triode equations are solved against the
 * plate load line to get plate voltage for each grid voltage, including grid
 * current clipping when the grid goes positive.
 */
export function triodeStage({ B = 270, Rp = 100e3, Rk = 1500, Rs = 68e3 } = {}) {
  const mu = 100, ex = 1.4, kg1 = 1060, kp = 600, kvb = 300;
  const ip = (vgk, vp) => {
    const e1 = (vp / kp) * Math.log1p(Math.exp(kp * (1 / mu + vgk / Math.sqrt(kvb + vp * vp))));
    return e1 > 0 ? (2 * Math.pow(e1, ex)) / kg1 : 0;
  };
  const plate = (vgk) => {
    let lo = 0, hi = B;
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2;
      if (ip(vgk, m) > (B - m) / Rp) hi = m; else lo = m;
    }
    return (lo + hi) / 2;
  };
  let vk = 1.5;
  for (let i = 0; i < 60; i++) vk += 0.3 * (((B - plate(-vk)) / Rp) * Rk - vk);
  const rest = plate(-vk);
  const table = new Table(-7, 9, 2048, (vg) => {
    let vgk = vg - vk;
    // Above about -0.2 V the grid conducts and loads down whatever drives it.
    const knee = 0.12;
    const over = knee * Math.log1p(Math.exp((vgk + 0.2) / knee));
    vgk -= over * (Rs / (Rs + 2.6e3));
    return plate(vgk) - rest;
  });
  table.vk = vk;
  return table;
}

/** The treble/middle/bass network, after Yeh & Smith's analysis. */
export function toneStack(t, m, l, { R1, R2, R3, R4, C1, C2, C3 }) {
  const C12 = C1 * C2, C13 = C1 * C3, C23 = C2 * C3, C123 = C1 * C2 * C3;
  return {
    b: [0,
      t * C1 * R1 + m * C3 * R3 + l * (C1 * R2 + C2 * R2) + (C1 * R3 + C2 * R3),
      t * (C12 * R1 * R4 + C13 * R1 * R4) - m * m * (C13 * R3 * R3 + C23 * R3 * R3)
        + m * (C13 * R1 * R3 + C13 * R3 * R3 + C23 * R3 * R3)
        + l * (C12 * R1 * R2 + C12 * R2 * R4 + C13 * R2 * R4)
        + l * m * (C13 * R2 * R3 + C23 * R2 * R3)
        + (C12 * R1 * R3 + C12 * R3 * R4 + C13 * R3 * R4),
      l * m * (C123 * R1 * R2 * R3 + C123 * R2 * R3 * R4)
        - m * m * (C123 * R1 * R3 * R3 + C123 * R3 * R3 * R4)
        + m * (C123 * R1 * R3 * R3 + C123 * R3 * R3 * R4)
        + t * C123 * R1 * R3 * R4 - t * m * C123 * R1 * R3 * R4 + t * l * C123 * R1 * R2 * R4],
    a: [1,
      (C1 * R1 + C1 * R3 + C2 * R3 + C2 * R4 + C3 * R4) + m * C3 * R3 + l * (C1 * R2 + C2 * R2),
      m * (C13 * R1 * R3 - C23 * R3 * R4 + C13 * R3 * R3 + C23 * R3 * R3)
        + l * m * (C13 * R2 * R3 + C23 * R2 * R3) - m * m * (C13 * R3 * R3 + C23 * R3 * R3)
        + l * (C12 * R2 * R4 + C12 * R1 * R2 + C13 * R2 * R4 + C23 * R2 * R4)
        + (C12 * R1 * R4 + C13 * R1 * R4 + C12 * R3 * R4 + C12 * R1 * R3 + C13 * R3 * R4 + C23 * R3 * R4),
      l * m * (C123 * R1 * R2 * R3 + C123 * R2 * R3 * R4)
        - m * m * (C123 * R1 * R3 * R3 + C123 * R3 * R3 * R4)
        + m * (C123 * R3 * R3 * R4 + C123 * R1 * R3 * R3 - C123 * R1 * R3 * R4)
        + l * C123 * R1 * R2 * R4 + C123 * R1 * R3 * R4],
  };
}

/** American blackface-style values. */
export const BLACKFACE = { R1: 250e3, R2: 250e3, R3: 10e3, R4: 100e3, C1: 250e-12, C2: 100e-9, C3: 47e-9 };

/** Two-spring reverb tank: dispersive all-pass chains inside delay loops. */
class SpringTank {
  constructor(fs) {
    const stretch = Math.max(2, Math.round(fs / 2 / 4300));
    this.springs = [[0.0531, 62], [0.0674, 54]].map(([sec, stages]) => ({
      stages, k: stretch, i: 0,
      z: new Float64Array(stages * stretch),
      d: new Float64Array(Math.round(sec * fs)), di: 0,
      damp: new OnePole().lp(3600, fs), dc: new OnePole().lp(110, fs),
    }));
    this.lp1 = new OnePole().lp(4200, fs);
    this.lp2 = new OnePole().lp(4200, fs);
  }
  tick(x) {
    let out = 0;
    for (let q = 0; q < 2; q++) {
      const s = this.springs[q];
      const echo = s.d[s.di];
      let v = x - 0.74 * s.dc.high(s.damp.low(echo));
      const { z, k, stages, i } = s;
      const a = 0.6;
      for (let j = 0, p = i; j < stages; j++, p += k) {
        const w = v - a * z[p];
        v = a * w + z[p];
        z[p] = w;
      }
      s.i = i + 1 === k ? 0 : i + 1;
      s.d[s.di] = v;
      if (++s.di === s.d.length) s.di = 0;
      out += echo;
    }
    return this.lp2.low(this.lp1.low(out));
  }
}

class Combo extends Pedal {
  constructor(fs) {
    super(fs, { volume: 0.42, treble: 0.6, middle: 0.5, bass: 0.45, reverb: 0.3 });
    const hi = fs * 4;
    this.osPre = new Oversampler4();
    this.osPow = new Oversampler4();
    this.v1 = triodeStage({ Rs: 34e3 });
    this.v2 = triodeStage({ Rs: 100e3 });
    this.v3 = triodeStage({ Rs: 150e3 });
    this.miller1 = new OnePole().lp(14000, hi);
    this.miller2 = new OnePole().lp(11000, hi);
    this.miller3 = new OnePole().lp(9000, hi);
    this.c1 = new OnePole().lp(8, fs);
    this.c2 = new OnePole().lp(16, hi);
    this.c3 = new OnePole().lp(22, hi);
    this.stack = new Analog();
    this.bright = new OnePole().lp(2400, fs);
    this.tank = new SpringTank(fs);
    this.xfHp = new OnePole().lp(45, hi);
    this.xfLp = new OnePole().lp(9500, hi);
    this.sag = 0;
    this.sagA = 1 - Math.exp(-1 / (0.012 * hi));
    this.sagR = 1 - Math.exp(-1 / (0.16 * hi));
    this.stage = 0;
    // A push-pull pair biased just into class AB: each valve handles its own
    // half and both run out of plate swing at the top.
    const tube = (v) => Math.pow(8 * Math.log1p(Math.exp(v / 8)), 1.35);
    const bias = -4;
    const full = tube(bias + 34) - tube(bias - 34);
    const open = (v) => {
      const grid = Math.abs(v) > 30 ? Math.sign(v) * (30 + 9 * Math.tanh((Math.abs(v) - 30) / 30)) : v;
      const i = (tube(bias + grid) - tube(bias - grid)) / full;
      return i / Math.pow(1 + Math.abs(i) ** 5 * 0.7, 0.2);
    };
    // Negative feedback from the speaker tap to the phase inverter keeps the
    // clean sound clean, then lets go suddenly once the valves clip.
    const loop = 1.4 * 34;
    this.power = new Table(-160, 160, 4096, (v) => {
      let lo = -1.2, hi = 1.2;
      for (let k = 0; k < 36; k++) {
        const m = (lo + hi) / 2;
        if (open(2.1 * v - loop * m) > m) lo = m; else hi = m;
      }
      return (lo + hi) / 2;
    });
  }
  update({ volume, treble, middle, bass, reverb }) {
    const { b, a } = toneStack(clamp(treble, 0.01, 1), clamp(middle, 0.01, 1), clamp(audioTaper(bass), 0.004, 1), BLACKFACE);
    this.stack.set(b, a, this.fs);
    this.vol = audioTaper(volume);
    this.brightMix = 0.9 * (1 - volume) * Math.min(1, volume * 6);
    this.verb = 1.5 * audioTaper(reverb);
  }
  nonlinear(b, n) {
    if (this.stage === 0) {
      for (let i = 0; i < n; i++) b[i] = this.v1.at(this.miller1.low(b[i]));
    } else if (this.stage === 1) {
      for (let i = 0; i < n; i++) b[i] = this.c2.high(this.v2.at(this.miller2.low(b[i])));
    } else {
      for (let i = 0; i < n; i++) {
        const drive = this.c3.high(this.v3.at(this.miller3.low(b[i]))) * 0.62;
        const supply = 1 - 0.3 * this.sag; // rectifier and filter caps sagging
        const out = supply * this.power.at(drive / supply);
        const load = Math.abs(out);
        this.sag += (load - this.sag) * (load > this.sag ? this.sagA : this.sagR);
        b[i] = this.xfLp.low(this.xfHp.high(out));
      }
    }
  }
  process(buf, n) {
    this.stage = 0;
    this.osPre.run(buf, n, this);
    for (let i = 0; i < n; i++) {
      const v = this.stack.tick(this.c1.high(buf[i]));
      // The bright cap lets highs jump the volume pot when it is turned down.
      buf[i] = v * this.vol + this.bright.high(v) * this.vol * this.brightMix;
    }
    this.stage = 1;
    (this.osMid || (this.osMid = new Oversampler4())).run(buf, n, this);
    for (let i = 0; i < n; i++) {
      const dry = buf[i] * 0.05;
      buf[i] = dry + this.tank.tick(2.2 * Math.tanh(dry / 2.2)) * this.verb;
    }
    this.stage = 2;
    this.osPow.run(buf, n, this);
  }
}

// ───────────────────────── cables, hum and bzzt ────────────────────────────

/** UK mains: 50 Hz and its nastier relatives. */
class Mains {
  constructor(fs) { this.fs = fs; this.ph = 0; }
  tick() {
    this.ph += 50 / this.fs;
    if (this.ph >= 1) this.ph -= 1;
    const w = TAU * this.ph;
    const s = Math.sin(w);
    return 0.5 * s + 0.35 * Math.sin(2 * w + 0.6) + 0.3 * Math.sin(3 * w)
      + 0.22 * Math.sin(5 * w + 1) + 0.35 * Math.pow(Math.abs(s), 24) * Math.sign(s);
  }
}

/** The noise of a live plug scraping in or out of a jack. */
class Zap {
  constructor(fs) { this.fs = fs; this.queue = []; this.t = 0; this.crackle = 0; this.pop = 0; this.at = 'amp'; this.active = false; }
  fire(kind, at) {
    const fs = this.fs;
    this.at = at;
    this.t = 0;
    this.active = true;
    this.queue = [];
    let t = 0;
    const hits = kind === 'in' ? 2 + (Math.random() * 2 | 0) : 2 + (Math.random() * 3 | 0);
    for (let i = 0; i < hits; i++) {
      const len = (i === hits - 1 && kind === 'out' ? 0.14 : 0.03) + Math.random() * 0.09;
      this.queue.push({ a: t * fs, b: (t + len) * fs, g: 0.55 + Math.random() * 0.6 });
      t += len + 0.012 + Math.random() * 0.05;
    }
    this.end = (t + 0.1) * fs;
    this.pop = kind === 'in' ? 0.9 : 0.6;
  }
  tick(mains) {
    if (!this.active) return 0;
    const t = this.t++;
    if (t > this.end) this.active = false;
    let v = this.pop;
    this.pop *= 0.9965;
    for (const h of this.queue) {
      if (t < h.a || t >= h.b) continue;
      if (Math.random() < 0.006) this.crackle = (Math.random() * 2 - 1) * 1.3;
      const buzz = Math.tanh(mains * 6) * (0.75 + 0.25 * Math.random());
      v += h.g * (0.42 * buzz + this.crackle);
    }
    this.crackle *= 0.93;
    return v * 0.55;
  }
}

export const PEDALS = { squealer: Squealer, muffin: Muffin, phrase: Phrase, copycat: Copycat };

export class Rig {
  constructor(fs) {
    this.fs = fs;
    this.units = { amp: new Combo(fs) };
    for (const id in PEDALS) this.units[id] = new PEDALS[id](fs);
    this.chain = [];
    this.source = 'none';
    this.touch = 0; // 0..1: how much someone is fiddling with a live plug tip
    this.power = 0;
    this.powerGoal = 0;
    this.mains = new Mains(fs);
    this.zap = new Zap(fs);
    this.buf = new Float64Array(128);
    this.zapBuf = new Float64Array(128);
    this.levels = { guitar: 0, squealer: 0, muffin: 0, phrase: 0, copycat: 0, amp: 0 };
    this.scope = null;
    this.humCrackle = 0;
  }
  route(chain, source) {
    for (const id of this.chain) if (!chain.includes(id)) this.units[id].sleep();
    this.chain = chain;
    this.source = source;
  }
  tapScope(which, buf, n) {
    const s = this.scope;
    if (!s) return;
    const dst = s[which];
    for (let i = 0; i < n; i++) dst[(s.w + i) % dst.length] = buf[i];
  }
  /** input: guitar DI in volts (or null). out: speaker drive, roughly +-1. */
  process(input, out, n) {
    const { buf, zapBuf, levels } = this;
    const zapping = this.zap.active;
    let gp = 0;
    for (let i = 0; i < n; i++) {
      const m = this.mains.tick();
      zapBuf[i] = this.zap.tick(m);
      let x = (Math.random() - 0.5) * 2.4e-5;
      const g = input ? input[i] : 0;
      const ag = Math.abs(g);
      if (ag > gp) gp = ag;
      if (this.source === 'guitar') x += g + m * 2.5e-5;
      else if (this.source === 'hum') {
        if (Math.random() < 0.0012 * this.touch) this.humCrackle = Math.random() - 0.5;
        this.humCrackle *= 0.96;
        x += m * (0.012 + 0.11 * this.touch) + this.humCrackle * 0.4;
      }
      buf[i] = x;
    }
    levels.guitar = Math.max(levels.guitar, gp);
    const at = this.chain.includes(this.zap.at) ? this.zap.at : 'amp';
    const quiet = this.zap.at === at ? 1 : 0.12;
    for (const id of [...this.chain, 'amp']) {
      if (zapping && id === at) for (let i = 0; i < n; i++) buf[i] += zapBuf[i] * quiet;
      const unit = this.units[id];
      if (this.scope && this.scope.id === id) this.tapScope('a', buf, n);
      unit.run(buf, n);
      if (this.scope && this.scope.id === id) { this.tapScope('b', buf, n); this.scope.w = (this.scope.w + n) % this.scope.a.length; }
      let pk = 0;
      for (let i = 0; i < n; i++) { const a = Math.abs(buf[i]); if (a > pk) pk = a; }
      if (pk > levels[id]) levels[id] = pk;
    }
    const rate = this.powerGoal ? 1.1 : 0.35; // valves take a moment to warm up
    const step = 1 / (rate * this.fs);
    for (let i = 0; i < n; i++) {
      if (this.power !== this.powerGoal) this.power = clamp(this.power + (this.powerGoal ? step : -step), 0, 1);
      out[i] = buf[i] * this.power * this.power;
    }
  }
}

// ─────────────────────────────── worklet glue ──────────────────────────────

if (typeof AudioWorkletProcessor !== 'undefined') {
  registerProcessor('rig', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.rig = new Rig(sampleRate);
      this.tmp = new Float64Array(128);
      this.frames = 0;
      this.port.onmessage = ({ data: m }) => {
        const r = this.rig;
        if (m.type === 'route') r.route(m.chain, m.source);
        else if (m.type === 'knob') r.units[m.id].t[m.key] = m.value;
        else if (m.type === 'stomp') r.units[m.id].on = m.on;
        else if (m.type === 'zap') r.zap.fire(m.kind, m.at);
        else if (m.type === 'touch') r.touch = m.value;
        else if (m.type === 'power') r.powerGoal = m.on ? 1 : 0;
        else if (m.type === 'scope') r.scope = m.id ? { id: m.id, a: new Float32Array(1024), b: new Float32Array(1024), w: 0 } : null;
      };
    }
    process(inputs, outputs) {
      const out = outputs[0][0];
      const n = out.length;
      this.rig.process(inputs[0][0] || null, this.tmp, n);
      for (let i = 0; i < n; i++) out[i] = this.tmp[i];
      this.frames += n;
      if (this.frames >= sampleRate / 40) {
        this.frames = 0;
        const s = this.rig.scope;
        this.port.postMessage({ levels: { ...this.rig.levels }, scope: s && { id: s.id, a: s.a.slice(), b: s.b.slice(), w: s.w } });
        for (const k in this.rig.levels) this.rig.levels[k] = 0;
      }
      return true;
    }
  });
}
