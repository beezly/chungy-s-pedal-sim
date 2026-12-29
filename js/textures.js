import * as THREE from 'three';

/** Everything painted: wood, rug, grille cloth and the pedals' silk-screening. */
let seed = 11;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
export const RED = '#c4202b', BLUE = '#2361bd', ENAMEL = '#e9e9e4';

export function canvas(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  return c;
}
export function texture(c, { srgb = true, repeat } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
export function speckle(g, w, h, count, alpha, light = 255) {
  for (let i = 0; i < count; i++) {
    const v = rnd() < 0.5 ? 0 : light;
    g.fillStyle = `rgba(${v},${v},${v},${rnd() * alpha})`;
    g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 1.6, 1 + rnd() * 1.6);
  }
}

export function planks({ count = 8, base = [86, 54, 33], vary = 16, size = 1024 } = {}) {
  return canvas(size, size, (g, w, h) => {
    const pw = w / count;
    for (let i = 0; i < count; i++) {
      const k = (rnd() - 0.5) * 2 * vary;
      g.fillStyle = `rgb(${base.map((v) => Math.round(v + k)).join()})`;
      g.fillRect(i * pw, 0, pw, h);
      g.save();
      g.beginPath();
      g.rect(i * pw, 0, pw, h);
      g.clip();
      for (let j = 0; j < 46; j++) { // grain
        const x = i * pw + rnd() * pw, a = 2 + rnd() * 6, ph = rnd() * 6;
        g.strokeStyle = `rgba(${rnd() < 0.7 ? '18,9,4' : '205,150,100'},${0.05 + rnd() * 0.15})`;
        g.lineWidth = 0.6 + rnd() * 1.8;
        g.beginPath();
        for (let y = 0; y <= h; y += 32) g.lineTo(x + Math.sin((y / h) * Math.PI * 2 + ph) * a, y);
        g.stroke();
      }
      const joint = rnd() * h;
      g.fillStyle = 'rgba(8,4,2,.75)';
      g.fillRect(i * pw, joint, pw, 3);
      for (const dy of [-14, 16]) for (const dx of [0.2, 0.8]) { g.beginPath(); g.arc(i * pw + dx * pw, joint + dy, 3, 0, 7); g.fill(); }
      g.restore();
      g.fillStyle = 'rgba(6,3,2,.85)';
      g.fillRect(i * pw - 1.5, 0, 3.5, h);
    }
    speckle(g, w, h, 9000, 0.12);
  });
}

/** A worn stage rug, with a shooting target where the medallion should be. */
export function rug(w = 1400, h = 900) {
  const red = '#8d2026', navy = '#1c2f57', cream = '#d3c3a1', gold = '#a97b3c';
  return canvas(w, h, (g) => {
    const diamond = (x, y, a, b, fill) => { g.fillStyle = fill; g.beginPath(); g.moveTo(x, y - b); g.lineTo(x + a, y); g.lineTo(x, y + b); g.lineTo(x - a, y); g.fill(); };
    g.fillStyle = navy; g.fillRect(0, 0, w, h);
    [[18, cream], [26, red], [92, cream], [100, navy], [112, gold], [118, red]].forEach(([i, c]) => { g.fillStyle = c; g.fillRect(i, i, w - 2 * i, h - 2 * i); });
    const border = (x, y, i) => { diamond(x, y, 25, 25, i % 2 ? navy : cream); diamond(x, y, 16, 16, i % 2 ? gold : navy); diamond(x, y, 7, 7, cream); };
    const nx = Math.round((w - 118) / 58), ny = Math.round((h - 118) / 58);
    for (let i = 0; i <= nx; i++) { const x = 59 + (i * (w - 118)) / nx; border(x, 59, i); border(x, h - 59, i); }
    for (let i = 1; i < ny; i++) { const y = 59 + (i * (h - 118)) / ny; border(59, y, i); border(w - 59, y, i); }
    for (let y = 165, r = 0; y < h - 130; y += 48, r++) for (let x = 165 + (r % 2) * 38; x < w - 130; x += 76) {
      diamond(x, y, 11, 15, navy); diamond(x, y, 5, 8, gold);
      g.fillStyle = cream; g.fillRect(x - 22, y - 1.5, 7, 3); g.fillRect(x + 15, y - 1.5, 7, 3);
    }
    const cx = w / 2, cy = h / 2;
    diamond(cx, cy, 400, 262, navy); diamond(cx, cy, 380, 246, cream); diamond(cx, cy, 366, 235, navy);
    [[168, gold], [160, cream], [122, red], [84, cream], [48, navy], [18, cream]].forEach(([r, c]) => { g.fillStyle = c; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill(); });
    for (const s of [-1, 1]) { diamond(cx + s * 262, cy, 46, 46, red); diamond(cx + s * 262, cy, 28, 28, cream); diamond(cx + s * 262, cy, 13, 13, navy); }
    for (let y = 0; y < h; y += 3) { g.fillStyle = `rgba(0,0,0,${0.05 + rnd() * 0.13})`; g.fillRect(0, y, w, 1.4); }
    for (let i = 0; i < 26; i++) { // wear
      const x = rnd() * w, y = rnd() * h, r = 40 + rnd() * 120, k = g.createRadialGradient(x, y, 0, x, y, r);
      k.addColorStop(0, rnd() < 0.5 ? 'rgba(20,10,6,.3)' : 'rgba(210,180,140,.16)'); k.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = k; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    speckle(g, w, h, 30000, 0.2);
  });
}

export const grille = () => canvas(256, 256, (g, w, h) => {
  g.fillStyle = '#55595a'; g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) {
    const o = ((x + y) / 8) % 2;
    g.fillStyle = o ? '#a7abac' : '#2b2f33'; g.fillRect(x, y, 7, 3);
    g.fillStyle = o ? '#1f2937' : '#d5d9d8'; g.fillRect(x + 1, y + 4, 3, 3);
  }
});
export const tolex = () => canvas(256, 256, (g, w, h) => {
  g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) {
    const v = rnd() < 0.5 ? 40 : 215;
    g.strokeStyle = `rgba(${v},${v},${v},.4)`; g.lineWidth = 1 + rnd() * 2;
    const x = rnd() * w, y = rnd() * h, a = rnd() * 7;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 8, y + Math.sin(a) * 8); g.stroke();
  }
});
export const glow = () => canvas(128, 128, (g) => {
  const k = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  k.addColorStop(0, 'rgba(255,255,255,1)'); k.addColorStop(0.18, 'rgba(255,255,255,.55)');
  k.addColorStop(0.5, 'rgba(255,255,255,.12)'); k.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = k; g.fillRect(0, 0, 128, 128);
});
/** Travelling blip used on the cables. */
export const pulse = () => canvas(128, 4, (g) => {
  const k = g.createLinearGradient(0, 0, 128, 0);
  k.addColorStop(0, '#000'); k.addColorStop(0.35, '#000'); k.addColorStop(0.62, '#fff'); k.addColorStop(0.7, '#fff'); k.addColorStop(0.78, '#000'); k.addColorStop(1, '#000');
  g.fillStyle = k; g.fillRect(0, 0, 128, 4);
});
export const bulletHole = () => canvas(128, 128, (g) => {
  g.translate(64, 64);
  g.fillStyle = '#c9ccca';
  g.beginPath();
  for (let i = 0; i < 18; i++) { const r = i % 2 ? 22 + rnd() * 8 : 34 + rnd() * 16; g.lineTo(Math.cos((i / 18) * 6.283) * r, Math.sin((i / 18) * 6.283) * r); }
  g.fill();
  g.fillStyle = '#5b5550'; g.beginPath(); g.arc(1, 2, 21, 0, 7); g.fill();
  g.fillStyle = '#050505'; g.beginPath(); g.arc(0, 0, 17, 0, 7); g.fill();
});

const BODY = '"Barlow Condensed", sans-serif';
/** Silk-screened pedal tops. Coordinates are in stage units from the centre. */
const art = {
  squealer(g) {
    label(g, '#f4f6ea', [[-0.88, -1.02, 'Drive'], [0, -0.58, 'Tone'], [0.88, -1.02, 'Level']]);
    text(g, 'Tube', 0, 0.08, 0.58, 'Righteous', '#f4f6ea');
    text(g, 'Squealer', 0, 0.55, 0.58, 'Righteous', '#f4f6ea');
    // one pig, mid-squeal
    g.save(); g.translate(0.98, -0.18); g.scale(0.8, 0.8);
    g.fillStyle = '#f2a3ae';
    g.beginPath(); g.moveTo(-0.3, -0.1); g.lineTo(-0.3, -0.42); g.lineTo(-0.05, -0.24); g.lineTo(0.05, -0.24); g.lineTo(0.3, -0.42); g.lineTo(0.3, -0.1); g.fill();
    g.beginPath(); g.arc(0, 0, 0.32, 0, 7); g.fill();
    g.fillStyle = '#d9798a'; g.beginPath(); g.ellipse(0, 0.02, 0.15, 0.1, 0, 0, 7); g.fill();
    g.fillStyle = '#3a1218';
    for (const x of [-0.055, 0.055]) { g.beginPath(); g.arc(x, 0.02, 0.025, 0, 7); g.fill(); }
    for (const x of [-0.16, 0.16]) { g.beginPath(); g.arc(x, -0.11, 0.035, 0, 7); g.fill(); }
    g.beginPath(); g.ellipse(0, 0.2, 0.08, 0.07, 0, 0, 7); g.fill();
    g.restore();
    jacks(g, 1.3, '#f4f6ea');
  },
  muffin(g) {
    label(g, '#15130f', [[-1.4, -1.12, 'Volume'], [0, -1.12, 'Tone'], [1.4, -1.12, 'Sustain']]);
    text(g, 'BIG', 0, -0.32, 0.72, 'Chango', '#15130f');
    text(g, 'MUFFIN', 0, 0.36, 0.74, 'Chango', '#b5121d');
    text(g, 'Electro-Harmonicas', 0, 0.78, 0.27, BODY, '#15130f', 700);
    g.strokeStyle = '#15130f'; g.lineWidth = 0.05; g.strokeRect(-1.95, -2.4, 3.9, 4.8);
    // a muffin, naturally
    g.save(); g.translate(-1.38, 1.62);
    g.fillStyle = '#15130f'; g.beginPath(); g.moveTo(-0.34, 0); g.lineTo(0.34, 0); g.lineTo(0.24, 0.42); g.lineTo(-0.24, 0.42); g.fill();
    g.fillStyle = RED; for (const [x, y, r] of [[-0.24, -0.08, 0.2], [0.24, -0.08, 0.2], [0, -0.2, 0.28]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
    g.restore();
    jacks(g, 1.76, '#15130f');
  },
  phrase(g) {
    label(g, '#15100a', [[0, -0.62, 'Speed']]);
    text(g, 'Phrase', 0, 0.12, 0.92, 'Yellowtail', '#15100a');
    text(g, '90', 0.28, 0.72, 0.9, 'Yellowtail', '#15100a');
    jacks(g, 1.03, '#15100a');
  },
  copycat(g) {
    label(g, '#e8efe4', [[-0.72, -0.98, 'Regen'], [0.72, -0.98, 'Mix'], [0, 0.2, 'Delay']]);
    text(g, 'Carbon', -0.02, 0.62, 0.46, 'Righteous', '#e8efe4');
    text(g, 'Copycat', 0, 0.98, 0.46, 'Righteous', '#e8efe4');
    // the cat and its fading copies
    [[0.52, 0.2], [0.26, 0.45], [0, 1]].forEach(([dx, a]) => {
      g.save(); g.globalAlpha = a; g.translate(-0.84 + dx * 0.9, 1.62); g.fillStyle = '#e8efe4';
      g.beginPath(); g.moveTo(-0.2, 0.05); g.lineTo(-0.2, -0.28); g.lineTo(-0.07, -0.15); g.lineTo(0.07, -0.15); g.lineTo(0.2, -0.28); g.lineTo(0.2, 0.05); g.arc(0, 0.03, 0.2, 0, Math.PI); g.fill();
      if (a === 1) { g.fillStyle = '#12301f'; for (const x of [-0.08, 0.08]) { g.beginPath(); g.ellipse(x, 0, 0.025, 0.045, 0, 0, 7); g.fill(); } }
      g.restore();
    });
    jacks(g, 1.13, '#e8efe4');
  },
};
function text(g, s, x, y, size, font, color, weight = 400) {
  g.fillStyle = color;
  g.font = `${weight} ${size}px ${font.includes('"') ? font : `"${font}"`}`;
  g.textAlign = 'center';
  g.fillText(s, x, y);
}
function label(g, color, list) { list.forEach(([x, y, s]) => text(g, s, x, y, 0.29, BODY, color, 700)); }
function jacks(g, x, color) {
  g.save();
  for (const [s, t] of [[1, 'In'], [-1, 'Out']]) {
    g.save(); g.translate(s * (x - 0.02), -1.48 + 0.55); g.rotate(-Math.PI / 2 * s); text(g, t, 0, 0.02, 0.24, BODY, color, 700); g.restore();
  }
  g.restore();
}
export function pedalTop(id, w, d) {
  const S = 170;
  return canvas(Math.round(w * S), Math.round(d * S), (g, W, H) => {
    g.translate(W / 2, H / 2);
    g.scale(S, S);
    art[id](g);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-out'; // chipped ink
    for (let i = 0; i < 220; i++) { g.fillStyle = `rgba(0,0,0,${rnd() * 0.7})`; g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 3, 1 + rnd() * 2); }
  });
}
export const ampPanel = (w, h, labels) => canvas(1800, Math.round((1800 * h) / w), (g, W, H) => {
  g.fillStyle = '#0c0d0f'; g.fillRect(0, 0, W, H);
  g.scale(W / w, W / w); g.translate(w / 2, h / 2);
  labels.forEach(({ x, name }) => {
    text(g, name, x, -h / 2 + 0.29, 0.27, BODY, '#eeeae0', 700);
  });
});
export const ampBadge = () => canvas(1024, 256, (g) => {
  g.save(); g.translate(500, 150); g.rotate(-0.06);
  g.shadowColor = 'rgba(0,0,0,.8)'; g.shadowBlur = 10; g.shadowOffsetY = 5;
  const k = g.createLinearGradient(0, -90, 0, 40); k.addColorStop(0, '#fff'); k.addColorStop(0.5, '#c5cace'); k.addColorStop(1, '#f7f7f5');
  g.fillStyle = k; g.textAlign = 'center'; g.font = '190px Yellowtail'; g.fillText('Fenderbender', 0, 30);
  g.restore();
});
