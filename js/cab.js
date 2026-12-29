/**
 * Speaker cabinet impulse response, built from a frequency curve typical of a
 * close-miked open-back 1x12 American combo, then converted to minimum phase
 * (which is how a real driver behaves). No third-party samples involved.
 *
 * To use a real recorded IR instead, set `cabIR` in js/config.js.
 */
const CURVE = [ // Hz, dB
  [20, -32], [50, -13], [75, -4], [100, 1.5], [130, 2.5], [200, 0.5], [320, -2.5], [450, -4],
  [700, -3], [1000, -0.5], [1400, 0.5], [1900, 3], [2500, 5.5], [3200, 5], [3900, 2],
  [4600, -3], [5400, -9], [6500, -15], [8000, -23], [11000, -36], [16000, -52], [24000, -64],
];

function curveDb(f) {
  if (f <= CURVE[0][0]) return CURVE[0][1];
  for (let i = 1; i < CURVE.length; i++) {
    if (f > CURVE[i][0]) continue;
    const [f0, d0] = CURVE[i - 1];
    const [f1, d1] = CURVE[i];
    let u = Math.log(f / f0) / Math.log(f1 / f0);
    u = u * u * (3 - 2 * u);
    return d0 + (d1 - d0) * u;
  }
  return CURVE[CURVE.length - 1][1];
}

/** Cone break-up: small irregular peaks and dips that stop it sounding like an EQ. */
function breakup(f) {
  const x = Math.log2(f / 100 + 1);
  const amt = Math.min(1, Math.max(0, (f - 500) / 1500));
  return amt * (1.5 * Math.sin(x * 23) + 1.1 * Math.sin(x * 41 + 1.3) + 0.8 * Math.sin(x * 67 + 0.4));
}

export function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(ang * k), s = Math.sin(ang * k);
        const a = i + k, b = a + len / 2;
        const r = re[b] * c - im[b] * s, q = re[b] * s + im[b] * c;
        re[b] = re[a] - r; im[b] = im[a] - q;
        re[a] += r; im[a] += q;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

export function makeCabIR(fs, length = 2048) {
  const N = 8192;
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i <= N / 2; i++) {
    const f = Math.max(5, (i * fs) / N);
    re[i] = re[(N - i) % N] = ((curveDb(f) + breakup(f)) / 20) * Math.LN10;
  }
  // Fold the cepstrum to get the minimum-phase response with this magnitude.
  fft(re, im, true);
  for (let i = 1; i < N / 2; i++) { re[i] *= 2; re[N - i] = 0; }
  im.fill(0);
  fft(re, im, false);
  for (let i = 0; i < N; i++) {
    const m = Math.exp(re[i]), p = im[i];
    re[i] = m * Math.cos(p);
    im[i] = m * Math.sin(p);
  }
  fft(re, im, true);
  const ir = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const fade = i < length * 0.7 ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (i - length * 0.7)) / (length * 0.3));
    ir[i] = re[i] * fade;
  }
  return ir;
}

/** A small wooden room, so the amp isn't glued to your ear. Returns [left, right]. */
export function makeRoomIR(fs, seconds = 0.55) {
  const n = Math.round(fs * seconds);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  return [0, 1].map((ch) => {
    const d = new Float32Array(n);
    let lp = 0;
    for (let i = Math.round(0.006 * fs); i < n; i++) {
      const t = i / fs;
      const a = 0.12 + 0.5 * Math.exp(-t * 9); // darker as it decays
      lp += a * (rnd() - lp);
      d[i] = lp * Math.exp(-t * 11) * 0.09;
    }
    [[0.0071, 0.32], [0.0113, -0.22], [0.0172, 0.19], [0.0236, 0.13]].forEach(([t, g], k) => {
      d[Math.round((t + ch * 0.0009 * (k + 1)) * fs)] += g;
    });
    return d;
  });
}
