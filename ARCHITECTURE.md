# Architecture and validation notes

## From a MIDI file to the speakers

1. [smf.mjs](decompiled/SYXG2026/web/smf.mjs) reads format 0 and 1 tracks. It converts event times to source frames at 44,100 Hz and allows two seconds for the release tail.
2. [midi.mjs](decompiled/SYXG2026/web/midi.mjs) interprets resets, map changes and part assignments. It coordinates AWM2, PVL and SG. The selected initial mode can change during playback.
3. [load.mjs](decompiled/SYXG2026/web/load.mjs) schedules events at offsets within a 128-frame block. Its sequence reader keeps unused frames across differently sized reads.
4. [render-worker.mjs](decompiled/SYXG2026/web/render-worker.mjs) renders ahead and can delegate PVL synthesis to a worker pool. Optional prebuffering allows up to 128 MiB of stereo Float32 PCM, excluding bank and engine memory.
5. [output-worklet.js](decompiled/SYXG2026/web/output-worklet.js) feeds the audio device using the [Rust output stage](decompiled/SYXG2026/src/lib.rs). The rate converter handles output rates other than 44.1 kHz.

## DSP sources

* [AWM2](decompiled/SYXG2026/src/awm.rs) models engine state in private memory. [lift.py](decompiled/SYXG2026/lift.py) translates reachable x86 routines to Rust. [simd.rs](decompiled/SYXG2026/src/simd.rs) provides vector operations.
* [PVL](decompiled/PVL/pvl_engine.c) combines a generated control table and frame preparation routine with [patch handling](decompiled/PVL/pvl_patch.c) and the [C renderer](decompiled/PVL/pvl_render.c).
* [SG](decompiled/SG/portable/src/lib.rs) uses generated Rust control routines, embedded factory tables and an [oscillator](decompiled/SG/portable/src/oscillator.rs). SG data can be embedded in the resulting WASM even when no separate SG bank is visible.

## AWM bank layout and compromises

[panel_catalog.py](decompiled/SYXG2026/panel_catalog.py) compares mappings rather than names. It filters silent entries and capital fallbacks. [panel_tables.py](decompiled/SYXG2026/panel_tables.py) decodes looping PCM16 descriptors. [panel_convert.py](decompiled/SYXG2026/panel_convert.py) writes additional voice records, key zones and kits into the AWM address space. The reference conversion uses 414 waveforms, 722 melodic zones across 100 elements and 704 drum assignments.

The panel bank uses 2006LE PCM, loop information and traced pitch behavior. Envelope, filter and some percussion settings come from corresponding MU voices. The result can differ substantially in loudness, attack and decay. This is software synthesis with converted resources, not cycle-accurate MU2000 hardware emulation.

[pack.py](decompiled/SYXG2026/pack.py) writes a manifest and SHA-256-named parts capped at 20,000,000 bytes. The reference image is 102,341,624 bytes across six parts. The loader validates names, lengths and total size and verifies hashes when Web Crypto is available. It assembles the whole bank before playback. Splitting files does not reduce total memory requirements.

## Historical measurements

These are observations from a private development machine, not guarantees for another build or browser.

| Experiment | Observation | Scope |
| --- | --- | --- |
| Native and Basic preview | 885 matching baseline probes and 65 changed, audible probes per mode | One representative note per address |
| Drum sweep | 704 non-silent assignments | Does not establish correct timbre |
| Chrome panel sweep | 18.25 s of audio, 1.799 s rendering, zero underruns | One short file |
| Mixed AWM2, PVL and SG | 3.15 s of audio, 0.778 s rendering, zero underruns | One short file |

A separate comparison against the old XGL path used 175 mono probes at velocity 110, each 32,768 frames. Median absolute RMS level difference was 4.013 dB. Median sample-domain relative RMS error was 132.836 percent, a phase-sensitive measure. One hi-hat probe at key 42 was 21.48 dB louder. These are individual-note results. No full-song error bound or universal real-time guarantee follows from them. The private reference recordings and historical measurement harness are not part of this repository.

## PVL scheduling

The portable C renderer clears only the requested output frames per plane. The WASM version computes the five cascaded second-order sections on four lanes with downward rounding. The scalar path remains available in C. Monitor reads follow a 3,675-frame clock quantized to the 128-frame block boundary.

The coordinator times 2,048-frame batches. With at least two PVL instances, three accumulated slow batches over 35 ms (a fast batch removes one) or a single batch over 90 ms trigger migration. The selection uses distinct candidate channels and hardware concurrency. More than four candidates on at least four logical processors select four PVL workers. Otherwise it selects two. It does not migrate back during the song.

[pvl-pool.mjs](decompiled/SYXG2026/web/pvl-pool.mjs) copies the engine state and pending MIDI at a block boundary. Each [worker](decompiled/SYXG2026/web/pvl-worker.mjs) owns its voices and transfers four stereo int16 planes per part. The coordinator mixes in the original insertion order before the AWM effects stage. Two batches can be in flight. Coordinator read time excludes prefetched work and is not a full render-speed measurement. The live queue holds up to twelve batches plus the output ring and in-flight work.
