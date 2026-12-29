import * as THREE from 'three';
import { config, UNITS, DEFAULT_ORDER } from './config.js';
import { Wiring, unitOf, isInput } from './wiring.js';
import { Audio } from './audio.js';
import { Stage } from './stage.js';
import { CableView } from './cables.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const shortName = (id) => (id === 'guitar' ? 'Guitar' : UNITS[id].short || UNITS[id].name);

// ─────────────── state ───────────────
const audio = new Audio();
const wiring = new Wiring(DEFAULT_ORDER);
const state = { power: false, playing: false, on: {}, knobs: {}, levels: audio.levels };
let stage, trace, selected = null;
const views = new Map(); // cable -> CableView
const loose = new Map(); // `${cable.id}:${end}` -> resting position on the floor
let held = null; // { cable, end, sticky, pos }
const key = (cable, end) => `${cable.id}:${end}`;

function defaults() {
  for (const id in UNITS) {
    state.on[id] = UNITS[id].on ?? true;
    state.knobs[id] = Object.fromEntries(Object.entries(UNITS[id].knobs).map(([k, [, v]]) => [k, v]));
  }
}

// ─────────────── sharing ───────────────
function encode() {
  const s = { c: wiring.cables.map((c) => c.ends), o: DEFAULT_ORDER.map((id) => +state.on[id]), k: Object.keys(UNITS).map((id) => Object.values(state.knobs[id]).map((v) => Math.round(v * 100))) };
  return btoa(JSON.stringify(s)).replace(/=+$/, '');
}
function decode(hash) {
  try {
    const s = JSON.parse(atob(hash));
    wiring.load(s.c);
    DEFAULT_ORDER.forEach((id, i) => { state.on[id] = !!s.o[i]; });
    Object.keys(UNITS).forEach((id, i) => Object.keys(state.knobs[id]).forEach((k, j) => {
      const v = Number(s.k[i][j]);
      if (Number.isFinite(v)) state.knobs[id][k] = clamp(v / 100, 0, 1);
    }));
    return true;
  } catch { return false; }
}

// ─────────────── wiring -> sound, picture and words ───────────────
function sync() {
  trace = wiring.trace();
  audio.send({ type: 'route', chain: trace.chain, source: trace.source });
  updateTouch();
  for (const [cable, view] of views) if (!wiring.cables.includes(cable)) { view.dispose(); views.delete(cable); }
  for (const cable of wiring.cables) {
    const isNew = !views.has(cable);
    if (isNew) views.set(cable, new CableView(stage.scene, freeColour()));
    aim(cable, isNew);
  }
  drawChain();
  if (selected) drawPanelState();
}
function freeColour() {
  const used = new Set([...views.values()].map((v) => v.index));
  let i = 0;
  while (used.has(i)) i++;
  return i;
}
const FLOOR_QUAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0));
function aim(cable, snap) {
  const view = views.get(cable);
  cable.ends.forEach((jack, end) => {
    if (held && held.cable === cable && held.end === end) { view.aim(end, held.pos, held.quat, snap); return; }
    if (jack) { const p = stage.plugPose(jack); view.aim(end, p.pos, p.quat, snap); return; }
    let at = loose.get(key(cable, end));
    if (!at) { // a lead loaded with a loose end: leave it near its other plug
      const other = cable.ends[1 - end];
      at = other ? stage.plugPose(other).pos.clone().add(new THREE.Vector3(0, 0, 4)) : new THREE.Vector3(0, 0, 7);
      at.y = 0.42;
      loose.set(key(cable, end), at);
    }
    view.aim(end, at, FLOOR_QUAT, snap);
  });
}
/** Fingers on a live plug make far more noise than one lying on the rug. */
function updateTouch() {
  const live = held && trace.loose === held.cable && held.cable.ends[held.end] === null;
  audio.send({ type: 'touch', value: live ? 1 : 0.12 });
}

function describe() {
  if (trace.source === 'guitar') {
    const active = trace.chain.filter((id) => state.on[id]);
    if (!trace.chain.length) return ['Straight into the amp. Nowhere to hide.'];
    if (!active.length) return ['Every pedal in the chain is off. Tap a footswitch.'];
    const at = (id) => active.indexOf(id);
    if (at('muffin') >= 0 && at('copycat') >= 0) return [at('copycat') < at('muffin') ? 'Echoes into fuzz: every repeat gets mangled together.' : 'Fuzz into echoes: each repeat stays separate.'];
    if (at('muffin') >= 0 && at('phrase') >= 0) return [at('phrase') < at('muffin') ? 'Phaser into fuzz: a subtle, chewy sweep.' : 'Fuzz into phaser: a big jet-plane sweep.'];
    if (at('squealer') >= 0 && at('copycat') >= 0) return [at('copycat') < at('squealer') ? 'Echoes into overdrive: loud repeats break up, quiet ones clean up.' : 'Overdrive into echoes: clear, even repeats.'];
    if (at('squealer') >= 0 && at('muffin') >= 0) return [at('squealer') < at('muffin') ? 'Overdrive into fuzz: thick and very sustained.' : 'Fuzz into overdrive: the squealer reins the fuzz in.'];
    return ['Guitar is getting through.'];
  }
  if (trace.source === 'none') return [trace.gap === 'amp.in' ? 'Nothing is plugged into the amp.' : `Nothing is going into the ${shortName(unitOf(trace.gap))}.`, true];
  if (trace.wrong) return [`Two inputs joined together. Move one end to an Out socket.`, true];
  return ['There’s a loose lead on the way to the amp. Plug it in.', true];
}
let statusTimer;
function say([text, bad] = describe(), ms = bad ? 6000 : 3600) {
  if (!state.power) return;
  const s = $('status');
  s.textContent = text;
  s.className = bad ? 'show bad' : 'show';
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { s.className = bad ? 'bad' : ''; }, ms);
}

/** The bzzt: noise into whatever the plug feeds, sparks at the socket. */
function bzzt(kind, jack, cable, other) {
  const into = [jack, other].find((j) => j && isInput(j));
  audio.send({ type: 'zap', kind, at: into ? unitOf(into) : null });
  if (kind === 'in') audio.thud(240, 0.04, 0.5);
  stage.zap(stage.plugPose(jack).pos, kind === 'in' ? 0.8 : 1);
  navigator.vibrate?.(kind === 'in' ? [12, 30, 18] : [25, 20, 40]);
}

function rewire(order) {
  drop();
  wiring.connect(order);
  loose.clear();
  sync();
  bzzt('in', 'amp.in');
  say();
}

// ─────────────── plugs ───────────────
function grab(jack, plug, point) {
  let cable, end;
  if (plug) {
    ({ cable, end } = plug);
    if (cable.ends[end]) {
      const from = cable.ends[end];
      cable.ends[end] = null;
      held = { cable, end, pos: point, quat: FLOOR_QUAT };
      bzzt('out', from, cable, cable.ends[1 - end]);
    }
  } else {
    if (wiring.cables.length >= 10) { say(['That’s every lead in the box. Reset to tidy up.', true]); return false; }
    cable = wiring.add(jack, null);
    end = 1;
    held = { cable, end, pos: point, quat: FLOOR_QUAT };
    bzzt('in', jack, cable);
  }
  held = { cable, end, pos: point, quat: FLOOR_QUAT };
  loose.delete(key(cable, end));
  stage.renderer.domElement.classList.add('holding');
  $('tags').classList.add('show');
  sync();
  if (!plug) views.get(cable).aim(1, stage.plugPose(jack).pos, FLOOR_QUAT, true);
  return true;
}
function release(jack) {
  if (!held) return;
  const { cable, end, pos } = held;
  held = null;
  stage.renderer.domElement.classList.remove('holding');
  $('tags').classList.remove('show');
  if (jack && cable.ends[1 - end] !== jack) {
    const sitting = wiring.at(jack);
    if (sitting) { // knock the old plug out onto the rug
      sitting.cable.ends[sitting.end] = null;
      const p = stage.plugPose(jack);
      loose.set(key(sitting.cable, sitting.end), p.pos.clone().addScaledVector(p.out, 0.7).add(new THREE.Vector3(0, 0, 4.2)).setY(0.42));
      if (!sitting.cable.ends[1 - sitting.end]) wiring.remove(sitting.cable);
    }
    cable.ends[end] = jack;
    bzzt('in', jack, cable, cable.ends[1 - end]);
  } else if (!cable.ends[1 - end]) {
    wiring.remove(cable);
  } else {
    const p = pos.clone().setY(0.42);
    for (const b of stage.boxes) if (Math.abs(p.x - b.x) < b.hx + 0.5 && Math.abs(p.z - b.z) < b.hz + 0.6) p.z = b.z + b.hz + 1;
    loose.set(key(cable, end), p);
    audio.thud(120, 0.07, 0.35);
  }
  sync();
  say();
}
function drop() { if (held) release(null); }

// ─────────────── pointing at things ───────────────
const world = new THREE.Vector3();
function targets(touch) {
  const list = [];
  const add = (type, pos, r, data) => { const s = stage.project(pos); if (!s.behind) list.push({ type, x: s.x, y: s.y, r, ...data }); };
  const near = stage.project(world.set(0, 0, 3)), one = stage.project(world.set(1, 0, 3));
  const unit = Math.hypot(one.x - near.x, one.y - near.y); // pixels per stage unit
  const min = touch ? 24 : 13;
  for (const jack of wiring.jacks) {
    const pose = stage.plugPose(jack), plug = wiring.at(jack);
    add('jack', pose.pos.addScaledVector(pose.out, 0.35), Math.max(min, unit * 0.62), { jack, plug });
  }
  for (const [cable, v] of views) cable.ends.forEach((j, end) => { if (!j) add('plug', v.plugs[end].group.position.clone(), Math.max(min + 6, unit * 0.9), { plug: { cable, end } }); });
  for (const id in UNITS) {
    const u = stage.units[id];
    for (const k in u.knobs) add('knob', u.knobs[k].getWorldPosition(new THREE.Vector3()), Math.max(min * 0.8, unit * 0.5), { id, key: k });
    if (u.sw) add('switch', u.sw.getWorldPosition(new THREE.Vector3()), Math.max(min, unit * (id === 'squealer' ? 0.85 : 0.6)), { id });
  }
  return list;
}
function pick(x, y, touch, type) {
  let best = null, score = 1;
  for (const t of targets(touch)) {
    if (type && t.type !== type) continue;
    const s = Math.hypot(t.x - x, t.y - y) / t.r;
    if (s < score) { score = s; best = t; }
  }
  return best;
}
function nearestJack(x, y, touch) {
  let best = null, dist = touch ? 52 : 44;
  for (const jack of wiring.jacks) {
    if (held.cable.ends[1 - held.end] === jack) continue;
    const s = stage.project(stage.plugPose(jack).pos), d = Math.hypot(s.x - x, s.y - y);
    if (d < dist) { dist = d; best = jack; }
  }
  return best;
}
function bodyAt(x, y) {
  const ray = stage.ray(x, y);
  const hits = [stage.signFace, ...Object.keys(UNITS).map((id) => stage.units[id].group)].flatMap((o) => ray.intersectObject(o, true).filter((h) => h.object.type !== 'Sprite').slice(0, 1).map((h) => ({ ...h, root: o })));
  hits.sort((a, b) => a.distance - b.distance);
  return hits[0] && { hit: hits[0], id: Object.keys(UNITS).find((id) => stage.units[id].group === hits[0].root) };
}
/** Follow the finger, but above it so you can see the plug. */
function carry(x, y, touch) {
  const py = touch ? y - 46 : y;
  const jack = nearestJack(x, py, touch);
  held.jack = jack;
  if (jack) {
    const p = stage.plugPose(jack);
    held.pos = p.pos.clone().addScaledVector(p.out, 0.75);
    held.quat = p.quat;
  } else {
    held.pos = stage.onPlane(x, py, 2.1);
    held.quat = FLOOR_QUAT;
  }
  views.get(held.cable)?.aim(held.end, held.pos, held.quat);
}

function bindStage(el) {
  let down = null;
  const xy = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  el.addEventListener('pointerdown', (e) => {
    if (!state.power || down || (e.pointerType === 'mouse' && e.button)) return;
    const [x, y] = xy(e), touch = e.pointerType !== 'mouse';
    const claim = (d) => { down = { x, y, touch, pid: e.pointerId, t: performance.now(), ...d }; stage.controls.enabled = false; try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } };
    if (held) { claim({ type: 'place' }); carry(x, y, false); return; }
    const t = pick(x, y, touch);
    if (!t) { down = { type: 'look', x, y, pid: e.pointerId, t: performance.now() }; return; }
    if (t.type === 'jack' || t.type === 'plug') {
      if (grab(t.jack, t.plug, stage.onPlane(x, y, 2.1))) { claim({ type: 'plug' }); if (!touch) carry(x, y, touch); }
    } else if (t.type === 'knob') {
      claim({ type: 'knob', id: t.id, key: t.key, v: state.knobs[t.id][t.key] });
      showTip(t.id, t.key, x, y);
    } else {
      claim({ type: 'switch' });
      toggle(t.id);
    }
  }, { capture: true });
  el.addEventListener('pointermove', (e) => {
    const [x, y] = xy(e), touch = e.pointerType !== 'mouse';
    if (!state.power) return;
    if (held && (!down || down.type === 'plug' || down.type === 'place')) {
      if (down && !down.moved && Math.hypot(x - down.x, y - down.y) < 7) return;
      if (down) down.moved = true;
      carry(x, y, touch);
    } else if (down?.type === 'knob' && e.pointerId === down.pid) {
      down.v = clamp(down.v + ((down.y - y) + (x - down.x)) / 190, 0, 1);
      down.x = x; down.y = y;
      setKnob(down.id, down.key, down.v);
      showTip(down.id, down.key, x, y);
    } else if (!down && !touch) {
      el.classList.toggle('can-grab', !!pick(x, y, false) || !!bodyAt(x, y));
    }
  });
  const up = (e) => {
    if (!down || e.pointerId !== down.pid) return;
    const [x, y] = xy(e), d = down;
    down = null;
    stage.controls.enabled = true;
    $('tip').style.opacity = 0;
    if (d.type === 'plug') {
      // A quick tap picks the plug up; the next tap puts it down.
      if (!d.moved && e.type === 'pointerup') { held.jack = null; say(['Now tap the socket you want it in.'], 5000); }
      else release(e.type === 'pointerup' ? held.jack : null);
    } else if (d.type === 'place') release(held?.jack);
    else if (d.type === 'look' && Math.hypot(x - d.x, y - d.y) < 7 && performance.now() - d.t < 450) {
      const b = bodyAt(x, y);
      if (b?.id) select(b.id);
      else if (b) { stage.shoot(b.hit.point); audio.ricochet(); }
      else select(null);
    }
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}
const dial = (v) => (v * 10).toFixed(1).replace('10.0', '10');
function showTip(id, k, x, y) {
  const t = $('tip');
  t.textContent = `${UNITS[id].knobs[k][0]} ${dial(state.knobs[id][k])}`;
  t.style.transform = `translate(${clamp(x, 50, innerWidth - 50)}px, ${Math.max(10, y - 70)}px) translateX(-50%)`;
  t.style.opacity = 1;
}

// ─────────────── knobs, switches, panel ───────────────
function setKnob(id, k, v) {
  state.knobs[id][k] = v;
  stage.setKnob(id, k, v);
  audio.send({ type: 'knob', id, key: k, value: v });
  if (selected === id) {
    const i = document.querySelector(`#panel-knobs input[name=${k}]`);
    if (i) paintSlider(i, v);
  }
}
function paintSlider(input, v) {
  input.value = v;
  input.style.setProperty('--v', `${v * 100}%`);
  input.setAttribute('aria-valuetext', `${dial(v)} out of 10`);
  input.nextElementSibling.textContent = dial(v);
}
function toggle(id) {
  state.on[id] = !state.on[id];
  audio.send({ type: 'stomp', id, on: state.on[id] });
  audio.thud(150, 0.05, 0.7);
  stage.stomp(id);
  drawChain();
  if (selected === id) drawPanelState();
}
function select(id) {
  selected = id;
  $('panel').hidden = !id;
  audio.send({ type: 'scope', id });
  drawChain();
  if (!id) return;
  const u = UNITS[id];
  $('panel-name').textContent = u.name;
  $('panel-kind').textContent = u.kind;
  $('panel-blurb').textContent = u.blurb;
  $('panel-knobs').replaceChildren(...Object.entries(u.knobs).map(([k, [name]]) => {
    const row = document.createElement('label');
    row.className = 'knob';
    const input = Object.assign(document.createElement('input'), { type: 'range', name: k, min: 0, max: 1, step: 0.01 });
    row.append(name, input, document.createElement('output'));
    paintSlider(input, state.knobs[id][k]);
    input.addEventListener('input', () => setKnob(id, k, +input.value));
    return row;
  }));
  drawPanelState();
}
function drawPanelState() {
  const id = selected, amp = id === 'amp', at = trace.chain.indexOf(id);
  for (const b of ['stomp', 'earlier', 'later']) $(b).hidden = amp;
  if (amp) return;
  $('stomp').textContent = state.on[id] ? 'On. Tap to bypass' : 'Bypassed. Tap to turn on';
  $('stomp').setAttribute('aria-pressed', state.on[id]);
  $('earlier').textContent = at < 0 ? 'Plug it in' : 'Move earlier';
  $('earlier').disabled = at === 0;
  $('later').hidden = at < 0;
  $('later').disabled = at === trace.chain.length - 1;
}
function move(by) {
  const order = [...trace.chain], at = order.indexOf(selected);
  if (at < 0) order.push(selected);
  else { order.splice(at, 1); order.splice(at + by, 0, selected); }
  rewire(order);
}

function drawChain() {
  const focused = document.activeElement?.dataset?.unit;
  const items = [];
  const li = (cls, child) => { const l = document.createElement('li'); l.className = cls; l.append(child); items.push(l); };
  const span = (text, cls = '') => Object.assign(document.createElement('span'), { textContent: text, className: cls });
  const chip = (id) => {
    const b = Object.assign(document.createElement('button'), { textContent: shortName(id) });
    b.dataset.unit = id;
    if (!state.on[id]) { b.classList.add('bypassed'); b.title = 'Bypassed'; b.setAttribute('aria-label', `${UNITS[id].name}, bypassed`); }
    if (id === selected) b.classList.add('open');
    b.addEventListener('click', () => select(selected === id ? null : id));
    return b;
  };
  if (trace.source === 'guitar') li('', span('Guitar'));
  else li('', span(trace.source === 'hum' ? 'Loose lead' : 'Nothing', 'fault'));
  trace.chain.forEach((id, i) => li(!i && trace.source !== 'guitar' ? 'cut' : '', chip(id)));
  li(!trace.chain.length && trace.source !== 'guitar' ? 'cut' : '', chip('amp'));
  DEFAULT_ORDER.filter((id) => !trace.chain.includes(id)).forEach((id) => li('spare', chip(id)));
  $('chain').replaceChildren(...items);
  if (focused) $('chain').querySelector(`[data-unit=${focused}]`)?.focus();
}

const scopeCtx = $('scope').getContext('2d');
function drawScope() {
  const s = audio.scope, g = scopeCtx, W = 560, H = 150;
  g.fillStyle = '#17213a';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#34425f';
  g.fillRect(0, H / 2, W, 1);
  if (!s || s.id !== selected) return;
  const n = s.a.length, at = (d, i) => d[(s.w + i) % n];
  let trig = 0; // start on a rising zero crossing so the trace holds still
  for (let i = 1; i < n / 2; i++) if (at(s.b, i - 1) < 0 && at(s.b, i) >= 0) { trig = i; break; }
  for (const [d, color, width] of [[s.a, '#7b8db0', 3], [s.b, '#ffbe3d', 4]]) {
    let pk = 0.05;
    for (const v of d) pk = Math.max(pk, Math.abs(v));
    g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round';
    g.beginPath();
    const len = n / 2;
    for (let i = 0; i < len; i++) g.lineTo((i / (len - 1)) * W, H / 2 - (at(d, trig + i) / pk) * H * 0.42);
    g.stroke();
  }
}

// ─────────────── start ───────────────
async function powerOn() {
  const b = $('power');
  b.disabled = true;
  b.textContent = 'Warming up the valves';
  try { await audio.start(); } catch (err) {
    console.error(err);
    b.disabled = false;
    b.textContent = 'Try again';
    $('intro').querySelector('.note').textContent = `The sound didn’t start: ${err.message}. Check your connection and try again.`;
    audio.ctx = null;
    return;
  }
  state.power = state.playing = true;
  audio.send({ type: 'power', on: true });
  for (const id in UNITS) {
    for (const k in state.knobs[id]) audio.send({ type: 'knob', id, key: k, value: state.knobs[id][k] });
    if (id !== 'amp') audio.send({ type: 'stomp', id, on: state.on[id] });
  }
  sync();
  audio.thud(70, 0.25, 0.9);
  document.body.classList.remove('off');
  resize();
  setTimeout(() => { if (state.playing) audio.play(); }, 900);
  setTimeout(() => say(['Drag a plug to a different socket. Turn the knobs, stomp the switches.'], 7000), 1600);
  $('play').focus({ preventScroll: true });
}
function resize() {
  const bar = state.power ? $('bar').offsetHeight : 0;
  document.documentElement.style.setProperty('--bar', `${bar}px`);
  stage.layout(innerWidth, innerHeight, bar);
  for (const cable of wiring.cables) { cable.ends.forEach((_, end) => loose.delete(key(cable, end))); aim(cable, true); views.get(cable).fresh = true; }
}

async function init() {
  defaults();
  await Promise.all(['700 20px "Barlow Condensed"', '20px Yellowtail', '20px Righteous', '20px Chango'].map((f) => document.fonts.load(f)));
  stage = new Stage($('stage'));
  stage.layout(innerWidth, innerHeight, 0);
  if (!location.hash || !decode(location.hash.slice(1))) wiring.connect(DEFAULT_ORDER);
  sync();
  for (const id in UNITS) for (const k in state.knobs[id]) stage.setKnob(id, k, state.knobs[id][k]);
  // tags on the sockets while you're holding a plug
  const tags = wiring.jacks.map((jack) => {
    const el = Object.assign(document.createElement('span'), { textContent: jack === 'guitar.out' ? 'Guitar' : jack === 'amp.in' ? 'Amp' : isInput(jack) ? 'In' : 'Out' });
    $('tags').append(el);
    return { jack, el };
  });

  if (config.credit) {
    Object.assign($('credit').firstElementChild, { textContent: config.credit.text, href: config.credit.url });
    $('credit').hidden = false;
  }
  bindStage($('stage'));
  $('power').addEventListener('click', powerOn);
  $('play').addEventListener('click', () => {
    state.playing = !state.playing;
    state.playing ? audio.play() : audio.pause();
    document.body.classList.toggle('paused', !state.playing);
    $('play').setAttribute('aria-label', state.playing ? 'Pause the guitar' : 'Play the guitar');
  });
  $('reset').addEventListener('click', () => {
    defaults();
    history.replaceState(null, '', location.pathname + location.search);
    for (const id in UNITS) {
      for (const k in state.knobs[id]) setKnob(id, k, state.knobs[id][k]);
      if (id !== 'amp') audio.send({ type: 'stomp', id, on: state.on[id] });
    }
    rewire(DEFAULT_ORDER);
  });
  $('shuffle').addEventListener('click', () => {
    const before = trace.chain.join();
    let order;
    do { order = DEFAULT_ORDER.map((id) => [Math.random(), id]).sort((a, b) => a[0] - b[0]).map((p) => p[1]); } while (order.join() === before);
    rewire(order);
  });
  $('share').addEventListener('click', async () => {
    drop();
    const url = `${location.origin}${location.pathname}#${encode()}`;
    history.replaceState(null, '', url);
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ title: document.title, url }); } catch { /* cancelled */ } return; }
    try { await navigator.clipboard.writeText(url); say(['Link to this setup copied.']); } catch { say(['Copy the address bar to share this setup.']); }
  });
  $('stomp').addEventListener('click', () => toggle(selected));
  $('earlier').addEventListener('click', () => move(-1));
  $('later').addEventListener('click', () => move(1));
  $('panel-close').addEventListener('click', () => select(null));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') held ? drop() : select(null); });
  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => audio.ctx?.[document.hidden ? 'suspend' : 'resume']());

  let last = performance.now();
  stage.renderer.setAnimationLoop((now) => {
    const dt = clamp((now - last) / 1000, 0.001, 0.25);
    last = now;
    const flows = new Map(trace.path.map((p) => [p.cable, p]));
    for (const [cable, view] of views) {
      view.step(Math.min(dt, 0.05), stage.boxes, held?.cable === cable ? held.end : -1);
      const f = flows.get(cable);
      const hum = f && !f.from;
      const lv = !f || !state.power || trace.source === 'none' ? 0 : hum ? 0.7 : trace.source === 'hum' ? 0.4 : Math.sqrt(Math.min(1, (audio.levels[f.from] || 0) * 2.4));
      view.flow(lv, f?.down === 0 ? -1 : 1, dt, trace.source === 'hum');
    }
    stage.render(dt, state);
    if (selected) drawScope();
    if (held) for (const { jack, el } of tags) {
      const s = stage.project(stage.plugPose(jack).pos);
      el.style.transform = `translate(${s.x}px, ${s.y - 44}px) translateX(-50%)`;
      el.classList.toggle('near', held.jack === jack);
    }
  });
  $('power').disabled = false;
  $('power').textContent = 'Switch the amp on';
  if (new URLSearchParams(location.search).has('debug')) window.sim = { state, wiring, stage, audio, views, get trace() { return trace; } };
}
init().catch((err) => {
  console.error(err);
  $('power').textContent = 'Can’t show the stage';
  $('intro').querySelector('.note').textContent = 'This browser couldn’t start 3D graphics. Try an up-to-date Chrome, Safari or Firefox.';
});
