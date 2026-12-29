/**
 * What is plugged into what. Pure data, no graphics or sound.
 * A jack is 'guitar.out', '<pedal>.in', '<pedal>.out' or 'amp.in'.
 * A cable has two ends, each in a jack or loose (null).
 */
export const unitOf = (jack) => jack.split('.')[0];
export const isInput = (jack) => jack.endsWith('.in');

export class Wiring {
  constructor(pedals) {
    this.pedals = pedals;
    this.jacks = ['guitar.out', ...pedals.flatMap((p) => [`${p}.in`, `${p}.out`]), 'amp.in'];
    this.cables = [];
    this.nextId = 1;
  }
  add(a, b) {
    const c = { id: this.nextId++, ends: [a, b] };
    this.cables.push(c);
    return c;
  }
  remove(cable) { this.cables = this.cables.filter((c) => c !== cable); }
  /** The plug sitting in a jack, as { cable, end }, or null. */
  at(jack) {
    for (const cable of this.cables) {
      const end = cable.ends.indexOf(jack);
      if (end >= 0) return { cable, end };
    }
    return null;
  }
  /**
   * Walk back from the amp. Returns the pedals the amp can hear in order, the
   * cables on that path, and what is at the far end:
   * 'guitar', 'hum' (a loose or wrongly connected lead) or 'none'.
   */
  trace() {
    const chain = [], path = [];
    let jack = 'amp.in';
    for (;;) {
      const plug = this.at(jack);
      if (!plug) return { chain, path, source: 'none', gap: jack };
      const { cable, end } = plug;
      const far = cable.ends[1 - end];
      path.unshift({ cable, down: end, from: far && !isInput(far) ? unitOf(far) : null });
      if (!far) return { chain, path, source: 'hum', loose: cable };
      if (isInput(far)) return { chain, path, source: 'hum', wrong: far };
      const unit = unitOf(far);
      if (unit === 'guitar') return { chain, path, source: 'guitar' };
      if (chain.includes(unit)) return { chain, path, source: 'none', gap: jack };
      chain.unshift(unit);
      jack = `${unit}.in`;
    }
  }
  /** Wire guitar -> order -> amp, reusing the cables already on the floor. */
  connect(order) {
    const stops = ['guitar', ...order, 'amp'];
    const pairs = stops.slice(1).map((to, i) => [`${stops[i]}.out`, `${to}.in`]);
    while (this.cables.length > pairs.length) this.cables.pop();
    pairs.forEach(([a, b], i) => {
      if (this.cables[i]) this.cables[i].ends = [a, b];
      else this.add(a, b);
    });
  }
  /** Replace all cables with [[jackA, jackB], ...], ignoring anything invalid. */
  load(list) {
    this.cables = [];
    const used = new Set();
    for (const pair of Array.isArray(list) ? list.slice(0, 10) : []) {
      if (!Array.isArray(pair)) continue;
      const ends = [0, 1].map((i) => (this.jacks.includes(pair[i]) && !used.has(pair[i]) ? pair[i] : null));
      if (ends[0] === ends[1]) continue;
      ends.forEach((e) => e && used.add(e));
      this.add(...ends);
    }
  }
}
