# re-syxg100-2026

I work on this in my spare time for fun. I wanted to see how much of an old Yamaha software synth setup I could get running in a browser. I used **OpenAI Codex** extensively for reverse engineering, writing and refactoring code, designing tests, debugging and preparing this documentation. AI-assisted interpretations and my own assumptions can be wrong. Reproducible corrections are welcome.

This is an independent, experimental project. Yamaha has no affiliation with it. The year in the repository name identifies this experiment. It is not an official Yamaha product or release.

**Source and demo recordings.** You can run the public tests immediately. Building a playable synthesizer also requires specific private captures, converted sound data and generated code. A clean checkout cannot play MIDI on its own. See [Build and inputs](BUILD.md) before installing toolchains.

## Real-time PVL playback

The player starts on one rendering worker. If PVL processing puts playback at risk, it moves running instruments to two or four dedicated workers. Eight independent channels can run as 4 + 4 or 2 + 2 + 2 + 2. The coordinator retains AWM2, SG and shared effects. The PVL monitor samples activity 12 times per second of source audio.

The previous player ran out of audio on PRckStar.MID. On the development machine, Chrome completed that song and synthetic four- and eight-channel tests with zero underruns using the adaptive player. These are measurements on one machine. Buffering adds some delay to live mixer changes.

One routing limitation remains. PRckStar.MID assigns eight PVL slots to five distinct MIDI channels. The player still groups assignments by channel, so that song exercises five instances. The eight-channel stress test uses eight distinct channels. Matching the original driver's allocation of multiple slots on a single channel needs further investigation.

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

## Demo recordings and MIDI files

| Example | Video | MIDI |
| --- | --- | --- |
| Grand Reunion Player · two PVL instruments | [Watch or download MP4](./example/grplayer.mp4) | [GRPlayer.mid](./example/GRPlayer.mid) |
| SG Mura · Japanese folk song | [Watch or download MP4](./example/sg_mura.mp4) | [SG_mura.MID](./example/SG_mura.MID) |

## Web player and engine mixer

The [example player](./example/web/index.html) has independent AWM2, SG and PVL sliders from 0 to 200 percent. Each Mute button preserves its slider setting. Reset mix restores all three engines to 100 percent. Higher levels can clip. The controls act before shared effects, so reverb can linger after muting.

If you have the local demo with its generated assets, run this command from the repository root.

```sh
python example/web/serve.py --port 8080
```

Open [the local player](http://127.0.0.1:8080/), click **Choose MIDI**, select a file from the example folder and press **Play**. Leave prebuffering off to adjust the mix during playback. With prebuffering enabled, set levels before pressing Play.

The public checkout excludes the compiled modules, bank parts and generated manifests. To build a playable copy with your own private inputs, follow [BUILD.md](BUILD.md) and serve the generated build/xg-analysis/web-next directory. The editable player sources live in [decompiled/SYXG2026/web](./decompiled/SYXG2026/web).

## Experimental Work

Partial functionality of the DX and AP engine is kinda working but the insertion effect still not working really wel as demo midi come with the card still sound not right.

PVL worker is automatically assign but if the machine have hight cpu usage or the cpu is not powerful enough, the sound will be stutter.

## Future work

I am considering experiments with additional AWM2 instruments such as AP. These are ideas for future research. Compatibility, data availability and redistribution rights still need investigation.

## PVL instrument visualizer

Play [the eight-instrument demo](example/visual8.mid) to see the instrument cards, finger positions, excitation details and individual waveforms. The source-only player draws schematics. Local builds can read an optional artwork pack extracted from Yamaha VLMonitor. See [VLMonitor implementation and setup](decompiled/SYXG2026/VLMONITOR.md) for the resource layout, verification steps and limitations.

## SG Formant Singing monitor

Open a local copy of SG_mura.MID and listen from 15.7 seconds. The illustrated singer follows the selected phone and the SG signal. Compare Yamaha PhoneSEQ data with MIDI expression, pitch bend, tone and noise peaks, and the live audio spectrum. The preset and phone code come from the engine. Mouth poses and vowel labels are estimates.

See the [monitor guide, C interface and Yamaha references](decompiled/SYXG2026/SGMONITOR.md) for timing, measurement details and limitations.
