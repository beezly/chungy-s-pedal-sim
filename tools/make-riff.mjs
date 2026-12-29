/**
 * Writes assets/audio/clean-guitar.wav: a stand-in "dry DI" until the real one
 * is recorded. A 12-bar shuffle in E on a physically modelled electric guitar
 * (one plucked-string model per string, plus a magnetic pickup).
 */
import { writeFileSync } from 'node:fs';

const FS = 44100, BPM = 108, BEAT = 60 / BPM, BARS = 12;
const LEN = Math.round(BARS * 4 * BEAT * FS);
const OPEN = [40, 45, 50, 55, 59, 64]; // E A D G B E
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
let seed = 42;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const notes = [];
/** beat position with a shuffled off-beat: .5 lands on the triplet */
const swing = (b) => { const w = Math.floor(b), f = b - w; return w + (f < 0.5 ? f * (2 / 3) / 0.5 : 2 / 3 + (f - 0.5) * (1 / 3) / 0.5); };
const n = (bar, beat, string, fret, dur, o = {}) => notes.push({
  t: ((bar * 4 + (o.straight ? beat : swing(beat))) * BEAT) + (rnd() - 0.5) * 0.007 + (o.lag || 0),
  string, fret, dur: dur * BEAT, vel: (o.vel || 0.8) * (0.9 + rnd() * 0.2), mute: o.mute || 0, bend: o.bend, vib: o.vib || 0,
});
/** strummed chord: frets low to high, null = not played */
const chord = (bar, beat, frets, dur, o = {}) => {
  let k = 0;
  const order = o.up ? [5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5];
  order.forEach((s) => { if (frets[s] != null) n(bar, beat, s, frets[s], dur, { ...o, lag: 0.011 * k++ }); });
};
const boogie = (bar, root, beats = 4) => {
  for (let b = 0; b < beats; b++) {
    const top = b % 2 ? 4 : 2;
    for (const off of [0, 0.5]) {
      const o = { vel: off ? 0.55 : 0.85, mute: off ? 0.5 : 0.22 };
      n(bar, b + off, root, 0, off ? 0.26 : 0.6, o);
      n(bar, b + off, root + 1, top, off ? 0.26 : 0.6, { ...o, lag: 0.006 });
    }
  }
};
const E7 = [0, 2, 0, 1, 0, 0], A7 = [null, 0, 2, 0, 2, 0], B7 = [null, 2, 1, 2, 0, 2];

boogie(0, 0);
boogie(1, 0);
boogie(2, 0, 2);
n(2, 2, 3, 0, 0.4); n(2, 2.5, 3, 1, 0.4); n(2, 3, 4, 0, 0.5); n(2, 3.5, 5, 0, 0.5);
chord(3, 0, E7, 1.6, { vel: 0.8 });
n(3, 2, 4, 3, 0.45); n(3, 2.5, 4, 0, 0.45); n(3, 3, 3, 2, 0.5, { bend: [[0, 0], [0.12, 0.5]] }); n(3, 3.5, 3, 0, 0.45);
boogie(4, 1);
boogie(5, 1, 2);
chord(5, 2, A7, 0.8); chord(5, 3, A7, 0.3, { vel: 0.6, up: true }); chord(5, 3.5, A7, 0.4, { vel: 0.7 });
// lead: 12th-position phrases with bends and vibrato
n(6, 0, 3, 14, 1.4, { vel: 1, bend: [[0, 0], [0.16, 2]], vib: 0.18 });
n(6, 1.5, 4, 12, 0.5); n(6, 2, 5, 12, 0.9, { vel: 0.9 }); n(6, 3, 4, 15, 0.45); n(6, 3.5, 4, 12, 0.5);
n(7, 0, 3, 14, 0.5); n(7, 0.5, 3, 12, 0.5); n(7, 1, 2, 14, 1.6, { vel: 0.95, vib: 0.3 });
n(7, 2.5, 3, 12, 0.45); n(7, 3, 3, 14, 0.9, { bend: [[0, 1], [0.05, 1], [0.3, 0]] });
chord(8, 0, B7, 1.3, { vel: 0.95 }); chord(8, 1.5, B7, 0.35, { vel: 0.6, up: true });
chord(8, 2, B7, 0.4, { vel: 0.7, mute: 0.35 }); chord(8, 3, B7, 0.8, { vel: 0.8 });
chord(9, 0, A7, 1.3, { vel: 0.95 }); chord(9, 1.5, A7, 0.35, { vel: 0.6, up: true });
n(9, 2, 4, 5, 0.6, { bend: [[0, 0], [0.14, 1]], vel: 0.95 }); n(9, 3, 4, 3, 0.45); n(9, 3.5, 4, 0, 0.45);
// turnaround
n(10, 0, 0, 0, 0.9);
[[4, 4], [3, 3], [2, 2]].forEach(([a, b], i) => {
  for (const off of [0, 1 / 3, 2 / 3]) n(10, 1 + i + off, off === 1 / 3 ? 5 : (off ? 3 : 1), off === 1 / 3 ? 0 : (off ? a : b + 3), 0.6, { straight: true, vel: 0.75 });
});
chord(11, 0, E7, 1.4, { vel: 0.9 });
n(11, 1.5, 1, 0, 0.4); n(11, 2, 1, 1, 0.4); chord(11, 2.5, B7, 1.3, { vel: 0.95 });

const out = new Float64Array(LEN);
for (let s = 0; s < 6; s++) {
  const mine = notes.filter((x) => x.string === s).sort((a, b) => a.t - b.t);
  const line = new Float64Array(4096);
  let w = 0, lp = 0, dcX = 0, dcY = 0, cur = null, exc = null, k = 0;
  // Two passes, so the last notes ring over the loop point.
  for (let i = -LEN; i < LEN; i++) {
    const t = ((i + LEN) % LEN) / FS;
    if (t === 0) k = 0;
    if (k < mine.length && t >= mine[k].t) {
      cur = mine[k++];
      const period = FS / hz(OPEN[s] + cur.fret);
      const pick = Math.round(period * 0.13), len = Math.round(period);
      const raw = new Float64Array(len);
      let z = 0;
      const bright = 0.35 + 0.45 * cur.vel;
      for (let j = 0; j < len; j++) { z += bright * ((rnd() * 2 - 1) - z); raw[j] = z; }
      exc = { d: raw.map((v, j) => cur.vel * (v - (j >= pick ? raw[j - pick] : raw[len + j - pick]))), i: 0 };
      lp *= 0.2;
      for (let j = 0; j < 4096; j++) line[j] *= 0.12; // the pick stops the string
    }
    if (!cur) continue;
    const age = t - cur.t;
    let bend = 0;
    if (cur.bend) {
      bend = cur.bend[cur.bend.length - 1][1];
      for (let j = 1; j < cur.bend.length; j++) {
        const [t0, b0] = cur.bend[j - 1], [t1, b1] = cur.bend[j];
        if (age < t1) { const u = Math.max(0, (age - t0) / (t1 - t0)); bend = b0 + (b1 - b0) * u * u * (3 - 2 * u); break; }
      }
    }
    if (cur.vib && age > 0.35) bend += cur.vib * Math.min(1, (age - 0.35) * 3) * Math.sin(2 * Math.PI * 5.4 * age);
    const f0 = hz(OPEN[s] + cur.fret + bend);
    const held = age >= 0 && age < cur.dur;
    const damp = held ? 0.62 - cur.mute * 0.42 : 0.12;
    const loss = held ? 10 ** (-3 / (f0 * (cur.mute ? 0.9 / (0.3 + cur.mute * 2) : 5.5 - s * 0.35))) : 10 ** (-3 / (f0 * 0.11));
    const delay = FS / f0 - (1 - damp) / damp; // compensate the loop filter
    const tap = (d) => { const r = w - d, a = Math.floor(r), fr = r - a; return line[(a + 8192) & 4095] * (1 - fr) + line[(a + 8193) & 4095] * fr; };
    lp += damp * (tap(delay) - lp);
    let v = lp * loss;
    if (exc && exc.i < exc.d.length) v += exc.d[exc.i++];
    dcY = v - dcX + 0.9985 * dcY; dcX = v;
    line[w] = dcY;
    // A bridge/middle pickup hears the string at one point: a comb filter.
    const pickup = line[w] - tap(Math.max(1, (FS / f0) * 0.19));
    w = (w + 1) & 4095;
    if (i >= 0) out[i] += pickup * [0.8, 0.85, 0.9, 1, 0.95, 0.9][s];
  }
}
// Pickup inductance against cable capacitance: a resonant low-pass near 3.6 kHz.
{
  const w0 = (2 * Math.PI * 3600) / FS, al = Math.sin(w0) / (2 * 1.7), c = Math.cos(w0), a0 = 1 + al;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < LEN; i++) {
    const x = out[i], y = ((1 - c) / 2 * (x + 2 * x1 + x2) + 2 * c * y1 - (1 - al) * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y; out[i] = y;
  }
}
let peak = 0;
for (const v of out) peak = Math.max(peak, Math.abs(v));
const wav = Buffer.alloc(44 + LEN * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + LEN * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(FS, 24); wav.writeUInt32LE(FS * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(LEN * 2, 40);
for (let i = 0; i < LEN; i++) wav.writeInt16LE(Math.round((out[i] / peak) * 0.9 * 32767), 44 + i * 2);
writeFileSync(new URL('../assets/audio/clean-guitar.wav', import.meta.url), wav);
console.log(`clean-guitar.wav: ${(LEN / FS).toFixed(1)} s, ${notes.length} notes`);
