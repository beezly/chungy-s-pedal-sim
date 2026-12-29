/** The things you're most likely to want to change. */
export const config = {
  band: 'Wadcutter Blues',
  logo: 'assets/logo.webp',

  // The guitar recording. Use a dry DI (no amp, mic or reverb) for the best
  // result. WAV, FLAC or MP3; mono or stereo; it loops.
  track: 'assets/audio/guitar-techs-06.wav',
  // Shown on the opening screen. The current recording's licence requires it.
  // Set to null once you use your own recording.
  credit: {
    text: 'Guitar recording from Guitar-TECHS by Pedroza et al., trimmed, CC BY 4.0',
    url: 'https://zenodo.org/records/14963133',
  },

  // Optional: a recorded speaker cabinet impulse response (WAV) to use instead
  // of the built-in one, e.g. 'assets/audio/cab.wav'.
  cabIR: null,
};

/**
 * Every box on stage. `knobs` are 0..1 and are the settings "Reset" returns to.
 * `size` is width, depth, height in stage units (about 25 mm each).
 */
export const UNITS = {
  squealer: {
    name: 'Tube Squealer', kind: 'Overdrive',
    blurb: 'Warm, vocal grit that pushes the middle of the guitar forward. Dig in and it bites; back off and it cleans up.',
    size: [2.9, 4.9, 1.75], on: true,
    knobs: { drive: ['Drive', 0.42], tone: ['Tone', 0.5], level: ['Level', 0.7] },
  },
  muffin: {
    name: 'Big Muffin', kind: 'Fuzz',
    blurb: 'Two clipping stages in a row turn the guitar into a wall of wool. Try it before and after the delay.',
    size: [4.3, 5.2, 1.6], on: false,
    knobs: { volume: ['Volume', 0.6], tone: ['Tone', 0.5], sustain: ['Sustain', 0.6] },
  },
  phrase: {
    name: 'Phrase 90', kind: 'Phaser',
    blurb: 'Slow swirl or underwater wobble from a single knob. It has far more to chew on when it comes after fuzz.',
    size: [2.4, 4.4, 1.4], on: false,
    knobs: { speed: ['Speed', 0.3] },
  },
  copycat: {
    name: 'Carbon Copycat', kind: 'Analogue delay',
    blurb: 'Dark, slightly wonky echoes. Turn Regen right up and it feeds on itself; turn Delay while it does.',
    size: [2.6, 4.6, 1.5], on: true,
    knobs: { delay: ['Delay', 0.62], regen: ['Regen', 0.32], mix: ['Mix', 0.38] },
  },
  amp: {
    name: 'Fenderbender Twin Regret', kind: 'Valve amp', short: 'Amp',
    blurb: 'A clean American combo with real spring in its reverb. Push Volume past halfway and the valves start to growl.',
    knobs: { volume: ['Volume', 0.42], treble: ['Treble', 0.6], middle: ['Middle', 0.5], bass: ['Bass', 0.45], reverb: ['Reverb', 0.3] },
  },
};

export const DEFAULT_ORDER = ['squealer', 'muffin', 'phrase', 'copycat'];
