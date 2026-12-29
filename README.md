# Wadcutter Blues pedalboard

Four pedals, an amp and a box of leads. Pull the plugs out, put them back in any
order and hear what happens to the guitar, live in the browser.

## Run it

It's a plain static site with nothing to build.

    npm start        # http://localhost:8080 (needs Python 3)
    npm test         # checks the audio engine (needs Node 18+)

Opening `index.html` straight from disk won't work; browsers block modules there.

## Where it lives

<https://beez.ly/chungy-s-pedal-sim/>, served by GitHub Pages from `main`. Pushing
to `main` updates it. Keep HTTPS enforced: browsers block the audio engine without
it. If the address changes, update `og:image` in `index.html`.

## Swap in the real thing

| What | Where |
| --- | --- |
| Guitar recording | Put the file in `assets/audio/`, set `track` in `js/config.js`, and `credit` to `null` |
| Default knob settings, names, descriptions | `UNITS` in `js/config.js` |
| Default pedal order | `DEFAULT_ORDER` in `js/config.js` |
| Logo | `assets/logo.webp` |
| A recorded speaker impulse response | set `cabIR` in `js/config.js` |

The recording should be a **dry DI**: guitar straight into an interface, no amp,
mic or reverb. Trim it so it loops. It should be a 16-bit WAV if
you want `npm test` to use it.

## How the sound works

`js/rig-worklet.js` runs in the browser's audio thread and works in volts. The
clipping circuits run at four times the sample rate.

- **Tube Squealer**: op-amp clipping stage with its diode equation solved every sample; tone control derived from the schematic.
- **Big Muffin**: gain stage, two diode clippers in series, passive scooped tone stack. The transistor stages are simplified.
- **Phrase 90**: four swept all-pass stages with feedback.
- **Carbon Copycat**: bucket-brigade style delay whose bandwidth falls as the time goes up.
- **Amp**: three 12AX7 stages from Koren's valve equations, American tone stack, spring reverb, push-pull output with feedback and sag.
- **Speaker** (`js/cab.js`): built from a typical 1x12 response curve, not measured from a real cab.

Component values are typical published ones, not measurements of particular units.

Add `?debug` to the address to get `window.sim` in the console.

## Credits

The guitar is `P3_music/directinput_06` from
[Guitar-TECHS](https://zenodo.org/records/14963133) by Hegel Pedroza, Wallace
Abreu, Ryan M. Corey and Iran R. Roman (ICASSP 2025), licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: trimmed to 32
seconds, mixed to mono, low rumble filtered, level raised.

three.js (MIT). Barlow Condensed, Yellowtail, Righteous and Chango fonts (open
licences, via Fontsource). The pedal and amp names are parodies; this project
isn't connected to any manufacturer.
