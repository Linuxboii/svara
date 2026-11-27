# Nota Svara

A polyphonic synthesizer in a single web page. Play it with the mouse, a touchscreen, or your computer keyboard.

## The name

*Nota* is Latin for a mark or a written note. *Svara* (स्वर) is the Sanskrit word for a musical tone, the root of the sa-re-ga-ma scale. A note on paper and a note in the air.

## Features

- Eight-voice polyphony with voice stealing (oldest note goes first)
- Two detuned oscillators per voice: sine, triangle, saw or square
- ADSR amplitude envelope, plus an envelope-driven low-pass filter with cutoff and resonance
- Tempo delay with filtered feedback
- Convolution reverb using an impulse response generated in the browser (no sample files)
- Arpeggiator: up, down, up-and-down, random or as-played; quarter to sixteenth notes; 1 to 3 octaves; latch mode
- Live oscilloscope with a stabilised trigger so the waveform stands still
- Two-octave on-screen keyboard with glissando (drag across the keys) and multi-touch
- Audio only starts after you press Power on or play a note, as browsers require

## Run locally

No build step and no dependencies.

```sh
# either open the file directly
open index.html

# or serve the folder
python -m http.server 8000
# then visit http://localhost:8000
```

The folder is GitHub Pages ready: push it and enable Pages on the main branch.

## Usage

| Key | Does |
| --- | --- |
| `A S D F G H J K L ; '` | White keys, C up to F an octave higher |
| `W E T Y U O P` | Black keys |
| `Z` / `X` | Octave down / up (range 1 to 7) |
| Tab | Moves through every control; arrow keys adjust sliders |

A patch to start with: saw wave, detune 12, attack 0, decay 400 ms, sustain 20%, cutoff around 900 Hz, resonance 14, env amount 70%. Turn on the arpeggiator with Latch, hold a chord (`A`, `D`, `G`), set the pattern to Up and down at 128 bpm in sixteenths, and push the delay mix to 40%.

The readouts next to each control show the actual values, for example:

```
Cutoff      2.0 kHz
Resonance   6.0
Reverb size 2.2 s
Tempo       120 bpm
```

## Browser support

Any current Chrome, Edge, Firefox or Safari. Respects `prefers-color-scheme` for the panel and `prefers-reduced-motion` for interface transitions.

## License

MIT, see [LICENSE](LICENSE).
