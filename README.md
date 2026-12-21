# re-syxg100-2026

I work on this in my spare time for fun. I wanted to see how much of an old Yamaha software synth setup I could get running in a browser. I used **OpenAI Codex** extensively for reverse engineering, writing and refactoring code, designing tests, debugging and preparing this documentation. AI-assisted interpretations and my own assumptions can be wrong. Reproducible corrections are welcome.

This is an independent, experimental project. Yamaha has no affiliation with it. The year in the repository name identifies this experiment. It is not an official Yamaha product or release.

**Source-only snapshot.** You can run the public tests immediately. Building a playable synthesizer also requires specific private captures, converted sound data and generated code. A clean checkout cannot play MIDI on its own. See [Build and inputs](BUILD.md) before installing toolchains.

## Try the public tests

With Node.js 22, from the repository root:

```sh
node --test test.mjs
```

These tests synthesize a tiny MIDI track in memory, exercise running status and timing, split stereo blocks across uneven reads, and reject malformed bank metadata. They require no ROM, browser or npm dependencies. They do not evaluate sound quality.

## What runs in the browser

| Module | Implementation | Responsibility |
| --- | --- | --- |
| syxg2026.wasm | Rust | S-YXG50-derived AWM2 processing, MU2000-derived bank, extra panel voices and output resampling |
| pvl.wasm | C11 | PVL physical modeling, patch state and frame preparation |
| sg.wasm | Rust | SG voice control and oscillator processing |

The web player requires WebAssembly SIMD128 and AudioWorklet. A dedicated worker renders audio. The worklet feeds the device. There is no scalar fallback or fourth XGL runtime. The offline 2006LE analysis adapter remains in the source tree for tracing.

## How duplicate voices are handled

[voices.csv](voices.csv) records 950 mapped addresses from the specific 2006LE build examined here. Each key is a zero-based (MSB, LSB, PC) triple. On a MIDI channel send CC 0, CC 32, then Program Change. Some user interfaces display program numbers starting at 1.

* **885** mapped addresses keep the existing MU voice. Equal addresses do not imply equal samples.
* **65** addresses add 56 melodic XG voices, one XG kit and eight GM2 kits. Of the 57 XG additions, 32 appear in the MidRadio list and 25 are absent from that list.
* Try GalaxyEP at 0/114/4, HyperTines at 0/113/5, or DanceKit at 127/0/112. GalaxyEP changes layers at velocity 107.

In the CSV, **mu** records whether the reference converted bank had a mapping, **record** is the 2006LE record index, and **source** identifies a naming reference. Names inferred from other devices are provisional. They do not establish which device supplied a waveform.

## Read further

* [Build, local playback and verification](BUILD.md)
* [Signal path, bank conversion, measurements and limitations](ARCHITECTURE.md)
* [Credits, reference documents and provenance](REFERENCES.md)
* [Rights and contribution boundaries](NOTICE.md)

For a bug report, include the browser and OS, build revision, mode, map, MIDI address, note, velocity and a minimal event sequence. Please leave commercial binaries, bank dumps and private captures out of issues and pull requests.
# re-syxg100-2026
