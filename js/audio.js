import { config } from './config.js';
import { makeCabIR, makeRoomIR } from './cab.js';

/** Guitar track -> rig worklet (pedals and amp) -> speaker -> room -> limiter. */
export class Audio {
  constructor() {
    this.ctx = null;
    this.playing = false;
    this.offset = 0;
    this.levels = {};
    this.scope = null;
  }

  /** Must be called from a tap or click. */
  async start() {
    if (this.ctx) return;
    // Play even when an iPhone's ring switch is on silent.
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    const resumed = ctx.resume();
    const track = fetch(new URL(`../${config.track}`, import.meta.url)).then((r) => {
      if (!r.ok) throw new Error(`Guitar track not found (${config.track})`);
      return r.arrayBuffer();
    }).then((b) => ctx.decodeAudioData(b));
    const [buffer] = await Promise.all([track, ctx.audioWorklet.addModule(new URL('./rig-worklet.js', import.meta.url)), resumed]);
    this.buffer = this.toVolts(ctx, buffer);

    this.rig = new AudioWorkletNode(ctx, 'rig', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit',
    });
    this.rig.port.onmessage = ({ data }) => {
      for (const k in data.levels) this.levels[k] = Math.max(data.levels[k], (this.levels[k] || 0) * 0.6);
      this.scope = data.scope;
    };

    const cab = new ConvolverNode(ctx, { disableNormalization: true, buffer: await this.cabBuffer(ctx) });
    const [l, r] = makeRoomIR(ctx.sampleRate);
    const roomBuf = ctx.createBuffer(2, l.length, ctx.sampleRate);
    roomBuf.copyToChannel(l, 0);
    roomBuf.copyToChannel(r, 1);
    const room = new ConvolverNode(ctx, { disableNormalization: true, buffer: roomBuf });
    const roomGain = new GainNode(ctx, { gain: 0.55 });
    this.master = new GainNode(ctx, { gain: 0.4 });
    const limiter = new DynamicsCompressorNode(ctx, { threshold: -5, knee: 4, ratio: 16, attack: 0.002, release: 0.12 });

    this.rig.connect(cab);
    cab.connect(this.master);
    cab.connect(room).connect(roomGain).connect(this.master);
    this.master.connect(limiter).connect(ctx.destination);
    this.foley = new GainNode(ctx, { gain: 0.5 });
    this.foley.connect(limiter);
    this.ctx = ctx;
  }

  /** Mono, with peaks at 0.5 V: about what a humbucker puts out when you dig in. */
  toVolts(ctx, src) {
    const out = ctx.createBuffer(1, src.length, src.sampleRate);
    const d = out.getChannelData(0);
    for (let c = 0; c < src.numberOfChannels; c++) {
      const s = src.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] += s[i];
    }
    let peak = 1e-6;
    for (const v of d) peak = Math.max(peak, Math.abs(v));
    for (let i = 0; i < d.length; i++) d[i] *= 0.5 / peak;
    return out;
  }

  async cabBuffer(ctx) {
    if (config.cabIR) {
      try {
        const res = await fetch(new URL(`../${config.cabIR}`, import.meta.url));
        if (res.ok) return this.level(ctx, await ctx.decodeAudioData(await res.arrayBuffer()));
      } catch { /* fall back to the built-in speaker */ }
      console.warn(`Could not load cabIR ${config.cabIR}; using the built-in speaker.`);
    }
    const ir = makeCabIR(ctx.sampleRate);
    const b = ctx.createBuffer(1, ir.length, ctx.sampleRate);
    b.copyToChannel(ir, 0);
    return b;
  }

  /** Match a third-party IR's loudness to the built-in one. */
  level(ctx, src) {
    const energy = (d) => Math.sqrt(d.reduce((s, v) => s + v * v, 0));
    const b = ctx.createBuffer(1, src.length, src.sampleRate);
    const d = b.getChannelData(0), g = energy(makeCabIR(ctx.sampleRate)) / (energy(src.getChannelData(0)) || 1);
    src.getChannelData(0).forEach((v, i) => { d[i] = v * g; });
    return b;
  }

  send(msg) { this.rig?.port.postMessage(msg); }

  play() {
    if (!this.ctx || this.playing) return;
    this.src = new AudioBufferSourceNode(this.ctx, { buffer: this.buffer, loop: true });
    this.src.connect(this.rig);
    this.src.start(0, this.offset);
    this.t0 = this.ctx.currentTime - this.offset;
    this.playing = true;
  }
  pause() {
    if (!this.playing) return;
    this.offset = (this.ctx.currentTime - this.t0) % this.buffer.duration;
    this.src.stop();
    this.src.disconnect();
    this.playing = false;
  }

  /** Small mechanical noises that don't go through the amp. */
  thud(freq = 170, dur = 0.05, gain = 0.5) {
    if (!this.ctx) return;
    const { ctx } = this, t = ctx.currentTime;
    const n = Math.round(ctx.sampleRate * dur);
    const b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const e = Math.exp((-6 * i) / n);
      d[i] = e * (0.6 * Math.sin((2 * Math.PI * freq * i) / ctx.sampleRate) + 0.4 * (Math.random() * 2 - 1) * Math.exp((-20 * i) / n));
    }
    const g = new GainNode(ctx, { gain });
    const s = new AudioBufferSourceNode(ctx, { buffer: b });
    s.connect(g).connect(this.foley);
    s.start(t);
  }
  /** A wadcutter meeting a tin sign. */
  ricochet() {
    if (!this.ctx) return;
    this.thud(90, 0.12, 0.8);
    const { ctx } = this, t = ctx.currentTime;
    [[1240, 0.9], [1873, 0.6], [2710, 0.45], [3980, 0.25]].forEach(([f, dur], i) => {
      const o = new OscillatorNode(ctx, { frequency: f * (0.96 + Math.random() * 0.08) });
      const g = new GainNode(ctx, { gain: 0 });
      g.gain.setValueAtTime(0.16 / (i + 1), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(this.foley);
      o.start(t);
      o.stop(t + dur);
    });
  }
}
