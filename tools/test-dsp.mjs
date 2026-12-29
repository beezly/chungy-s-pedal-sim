/** Offline checks on the audio engine. Run: npm test. Add --render DIR for WAVs. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Rig, PEDALS, triodeStage, toneStack, BLACKFACE } from '../js/rig-worklet.js';
import { config } from '../js/config.js';
import { makeCabIR, fft } from '../js/cab.js';

const FS = 48000;
// Each group runs in its own process, four at a time, so the suite stays quick.
const GROUPS = ['circuits', 'clean', 'squealer', 'muffin', 'phrase', 'copycat', 'all', 'backwards', 'order', 'alias', 'noise', 'runaway'];
const only = process.env.GROUP;
if (!only) {
  const self = fileURLToPath(import.meta.url), todo = [...GROUPS];
  let failed = 0;
  const worker = async () => {
    while (todo.length) {
      const GROUP = todo.shift();
      const bad = await new Promise((done) => spawn(process.execPath, [self, ...process.argv.slice(2)], { env: { ...process.env, GROUP }, stdio: 'inherit' }).on('close', (c) => done(c ? 1 : 0)));
      failed += bad;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  console.log(failed ? `${failed} group(s) FAILED` : 'All checks passed');
  process.exit(failed ? 1 : 0);
}
const ok = (name, detail = '') => console.log(`  ok  ${name}${detail ? `  (${detail})` : ''}`);
const db = (x) => 20 * Math.log10(x);

/** complex helpers for independent nodal analysis */
const C = (re, im = 0) => ({ re, im });
const add = (a, b) => C(a.re + b.re, a.im + b.im), sub = (a, b) => C(a.re - b.re, a.im - b.im);
const mul = (a, b) => C(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const div = (a, b) => { const d = b.re ** 2 + b.im ** 2; return C((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d); };
/** Solve a passive network. parts: [nodeA, nodeB, admittance]; node 0 ground, node 1 driven at 1 V. */
function solve(count, parts) {
  const G = Array.from({ length: count + 1 }, () => Array.from({ length: count + 2 }, () => C(0)));
  for (const [a, b, y] of parts) {
    G[a][a] = add(G[a][a], y); G[b][b] = add(G[b][b], y);
    G[a][b] = sub(G[a][b], y); G[b][a] = sub(G[b][a], y);
  }
  const M = [];
  for (let r = 2; r <= count; r++) M.push([...G[r].slice(2, count + 1), sub(C(0), G[r][1])]);
  const n = M.length;
  for (let i = 0; i < n; i++) {
    for (let r = i + 1; r < n; r++) if (Math.hypot(M[r][i].re, M[r][i].im) > Math.hypot(M[i][i].re, M[i][i].im)) [M[i], M[r]] = [M[r], M[i]];
    for (let r = 0; r < n; r++) if (r !== i) {
      const k = div(M[r][i], M[i][i]);
      for (let c = i; c <= n; c++) M[r][c] = sub(M[r][c], mul(k, M[i][c]));
    }
  }
  return (node) => { const v = div(M[node - 2][n], M[node - 2][node - 2]); return db(Math.hypot(v.re, v.im)); };
}
const R = (r) => C(1 / Math.max(r, 0.01));

if (only === 'circuits') {
{
  let worst = 0;
  for (const [t, m, l] of [[0.5, 0.5, 0.5], [0.9, 0.1, 0.3], [0.1, 0.9, 0.8]]) for (const f of [60, 200, 500, 1200, 4000]) {
    const { b, a } = toneStack(t, m, l, BLACKFACE), w = 2 * Math.PI * f, k = BLACKFACE;
    const ev = (p) => { const re = p[0] - p[2] * w * w, im = p[1] * w - p[3] * w ** 3; return Math.hypot(re, im); };
    const cap = (c) => C(0, w * c);
    // 1 in, 2 treble top, 3 slope node, 4 bass top/treble bottom, 5 mid top, 6 mid wiper, 7 out
    const v = solve(7, [[1, 2, cap(k.C1)], [1, 3, R(k.R4)], [3, 4, cap(k.C2)], [3, 6, cap(k.C3)],
      [2, 7, R((1 - t) * k.R1)], [7, 4, R(t * k.R1)], [4, 5, R(l * k.R2)], [5, 6, R((1 - m) * k.R3)], [6, 0, R(m * k.R3)]]);
    worst = Math.max(worst, Math.abs(db(ev(b) / ev(a)) - v(7)));
  }
  assert(worst < 0.1, `tone stack off by ${worst} dB`);
  ok('amp treble/middle/bass network', `worst error ${worst.toFixed(3)} dB`);
}
{
  const muff = new PEDALS.muffin(FS);
  let worst = 0;
  for (const t of [0.05, 0.5, 0.95]) for (const f of [80, 300, 1000, 3000]) {
    muff.update({ volume: 0.5, sustain: 0.5, tone: t });
    const w = 2 * Math.PI * f;
    const v = solve(4, [[1, 2, R(39e3)], [2, 0, C(0, w * 10e-9)], [1, 3, C(0, w * 4e-9)], [3, 0, R(22e3)], [2, 4, R(t * 1e5)], [4, 3, R((1 - t) * 1e5)]]);
    worst = Math.max(worst, Math.abs(muff.tone.db(f, FS) - v(4)));
  }
  assert(worst < 0.2, `fuzz tone off by ${worst} dB`);
  ok('fuzz tone control', `worst error ${worst.toFixed(3)} dB`);
}
{
  const s = new PEDALS.squealer(FS);
  s.update({ drive: 0, tone: 0.5, level: 0.5 });
  const g = (f) => s.tone.db(f, FS);
  assert(g(100) - g(5000) > 6, 'tone stage should be low-pass');
  s.update({ drive: 0, tone: 1, level: 0.5 });
  const brightAt3k = g(3000);
  s.update({ drive: 0, tone: 0, level: 0.5 });
  assert(brightAt3k - g(3000) > 6);
  ok('overdrive tone control', `${(brightAt3k - g(3000)).toFixed(1)} dB range at 3 kHz`);
}
{
  const v = triodeStage();
  const gain = Math.abs(v.at(0.01) - v.at(-0.01)) / 0.02;
  assert(v.vk > 1 && v.vk < 2.2 && gain > 45 && gain < 75);
  ok('12AX7 stage sits where the datasheet says', `bias ${v.vk.toFixed(2)} V, gain ${gain.toFixed(0)}x`);
}

}

// ── whole-rig checks ──
const wav = readFileSync(new URL(`../${config.track}`, import.meta.url));
const raw = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) >> 1);
const srcRate = wav.readUInt32LE(24);
const seconds = raw.length / srcRate;
const di = Float32Array.from({ length: Math.floor(seconds * FS) }, (_, i) => {
  const p = (i * srcRate) / FS, k = Math.floor(p), f = p - k;
  return ((raw[k] * (1 - f) + (raw[k + 1] || 0) * f) / 32768) * 0.5;
});
const ir = makeCabIR(FS, 1024);
function render(chain, { source = 'guitar', input = di, secs = seconds, setup } = {}) {
  const rig = new Rig(FS);
  rig.route(chain, source);
  rig.power = rig.powerGoal = 1;
  setup?.(rig);
  const N = Math.floor((secs * FS) / 128) * 128;
  const out = new Float64Array(N), tmp = new Float64Array(128);
  for (let i = 0; i < N; i += 128) { rig.process(input?.subarray(i, i + 128), tmp, 128); out.set(tmp, i); }
  return out;
}
const rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const cab = (x) => { // overlap-add convolution
  const N = 8192, hop = N - ir.length, y = new Float64Array(x.length + N), hr = new Float64Array(N), hi = new Float64Array(N);
  hr.set(ir); fft(hr, hi, false);
  for (let o = 0; o < x.length; o += hop) {
    const re = new Float64Array(N), im = new Float64Array(N);
    re.set(x.subarray(o, o + hop)); fft(re, im, false);
    for (let i = 0; i < N; i++) { const r = re[i] * hr[i] - im[i] * hi[i]; im[i] = re[i] * hi[i] + im[i] * hr[i]; re[i] = r; }
    fft(re, im, true);
    for (let i = 0; i < N; i++) y[o + i] += re[i];
  }
  return y.subarray(0, x.length);
};

const setups = {
  clean: [], squealer: ['squealer'], muffin: ['muffin'], phrase: ['phrase'], copycat: ['copycat'],
  all: ['squealer', 'muffin', 'phrase', 'copycat'], backwards: ['copycat', 'phrase', 'muffin', 'squealer'],
};
const dir = process.argv.includes('--render') && process.argv[process.argv.indexOf('--render') + 1];
for (const [name, chain] of Object.entries(setups).filter(([k]) => k === only)) {
  const t0 = performance.now();
  const y = render(chain);
  const cpu = (performance.now() - t0) / 1000 / seconds;
  assert(y.every(Number.isFinite), `${name} produced NaN`);
  assert(peak(y) < 2.5, `${name} too hot: ${peak(y)}`);
  assert(cpu < 0.4, `${name} too slow`);
  ok(name.padEnd(10), `peak ${peak(y).toFixed(2)}, rms ${db(rms(y)).toFixed(1)} dB, ${(cpu * 100).toFixed(1)}% CPU`);
  if (dir) {
    const c = cab(y), g = 0.25, b = Buffer.alloc(44 + c.length * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + c.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(FS, 24); b.writeUInt32LE(FS * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(c.length * 2, 40);
    c.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v * g)) * 32767), 44 + i * 2));
    writeFileSync(`${dir}/${name}.wav`, b);
    console.log(`        cab peak ${peak(c).toFixed(2)} rms ${db(rms(c)).toFixed(1)}`);
  }
}
if (only === 'order') {
  const a = render(setups.all, { secs: 8 }), b = render(setups.backwards, { secs: 8 });
  let d = 0;
  for (let i = 0; i < a.length; i++) d += (a[i] - b[i]) ** 2;
  assert(Math.sqrt(d / a.length) > 0.3 * rms(a));
  ok('pedal order changes the sound');
}
if (only === 'alias') for (const [f0, limit] of [[1319, -60], [4987, -40]]) {
  // Harmonics past Nyquist must not fold back as junk. 1319 Hz is the top fret
  // of the high E; 5 kHz at full fuzz is far beyond anything a guitar puts out.
  const tone = Float32Array.from({ length: FS }, (_, i) => 0.3 * Math.sin((2 * Math.PI * f0 * i) / FS));
  const fz = new PEDALS.muffin(FS);
  fz.t.sustain = 1;
  const y = new Float64Array(FS);
  for (let i = 0; i + 128 <= FS; i += 128) { const b = Float64Array.from(tone.subarray(i, i + 128)); fz.run(b, 128); y.set(b, i); }
  const bin = (f) => { let re = 0, im = 0; const n = 32768, o = 12000; for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); re += w * y[o + i] * Math.cos((2 * Math.PI * f * i) / FS); im += w * y[o + i] * Math.sin((2 * Math.PI * f * i) / FS); } return Math.hypot(re, im); };
  let worst = -200;
  for (let k = 2; k < 140; k++) { const h = Math.abs(((k * f0 + FS / 2) % FS) - FS / 2); const near = Math.abs(h - f0 * Math.round(h / f0)); if (k * f0 > FS / 2 && near > 25 && h > 25) worst = Math.max(worst, db(bin(h) / bin(f0))); }
  assert(worst < limit, `aliasing at ${worst} dB for ${f0} Hz`);
  ok(`fuzz aliasing at ${f0} Hz`, `${worst.toFixed(0)} dB`);
}
if (only === 'noise') {
  const silent = render([], { source: 'none', input: null, secs: 1 });
  const hum = render(['muffin'], { source: 'hum', input: null, secs: 1, setup: (r) => { r.touch = 1; } });
  const zap = render([], { source: 'none', input: null, secs: 1, setup: (r) => r.zap.fire('out', 'amp') });
  assert(rms(hum) > 20 * rms(silent) && peak(zap) > 0.2 && rms(silent) < 0.02);
  ok('unplugged lead hums, plugging goes bzzt', `idle ${db(rms(silent)).toFixed(0)}, hum ${db(rms(hum)).toFixed(0)} dB, bzzt peak ${peak(zap).toFixed(2)}`);
}
if (only === 'runaway') {
  const y = render(['copycat'], { secs: 20, setup: (r) => { r.units.copycat.t.regen = 1; r.units.copycat.t.mix = 1; } });
  assert(peak(y) < 2.5);
  ok('runaway delay repeats stay bounded', `peak ${peak(y).toFixed(2)}`);
}
