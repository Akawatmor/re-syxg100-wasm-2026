# VLMonitor display

The player shows up to eight active PVL instruments. It samples the engine once per 3,675 source frames, quantized to 128-frame DSP blocks. An AudioWorklet sends the display update back when the output reaches that source position, including during prebuffered playback. A previously active card stays dimmed between notes. The note label, model, velocity, pressure, modulation, breath, pitch bend and waveform come from PVL. The scope shows 64 decimated samples of the strongest channel of the four stereo sends in the sampled block.

## Local artwork

The source tree includes original schematic drawings. To enable the historical sprites locally, use a copy of VLMonitor.EXE that you have permission to use. Run these commands from the repository root.

```sh
python -m pip install Pillow
python decompiled/SYXG2026/extract-vlmonitor.py path/to/VLMonitor.EXE example/web/vl-art.json
python example/web/serve.py --port 8080
```

For a separate private build use build/xg-analysis/web-next/vl-art.json as the destination after packing. The JSON embeds losslessly encoded PNG resources and animation tables. It is excluded from Git. Do not redistribute Yamaha artwork without permission. The offline extractor only reads bytes. The web player does not load any Windows executable.

## Evidence and reconstruction

The reference is Yamaha VLMonitor.EXE, SHA-256 f60a6084389305741165f9ac0a80aa2ae593ea366a422918029a26b777a82688. The [Yamaha design archive](https://www.yamaha.com/en/tech-design/design/awards/good-design-award/2000-2004.html) lists the Soft VL Monitor Panel. Addresses below refer to this specific PE at image base 0x400000.

* The program lookup at 0x402281 through 0x40236b selects tables at 0x410040, 0x4101c8 and 0x410350. The first two cover MSB 33 with LSB 0 or 1. MSB 81 and 97 share a table. Indices are one-based.
* The name lookup starts at 0x40236f with 48 pointers at 0x4104d8 and class bytes at 0x410598. The jump table at 0x402558 links classes to instrument records. The default New Acoustic record is at 0x40e968.
* At 0x40e000 there are 24 records of 344 bytes including standby. Each has two 160-byte sprite descriptors containing a bitmap ID, x, y, width, height and 140 pose bytes. The note lookup at 0x4026b0 reads offsets 0x14 and 0xb4. Four resource IDs at offset 328 select large and small body and exciter images. The web renderer uses the large pair.
* Of 120 bitmap resources, 63 are extracted for the large display, including string vibration strips. The hand sprites and their placement come from the PE. The web renderer uses the current MIDI note for pose selection. Controller-dependent pitch transformations and the original Windows drawing loop have not been reproduced exactly.
* The green excitation overlay, breath particles and slow-motion displacement are a new visualization driven by sampled audio level, DSP values and controllers. They illustrate the mechanism rather than measure physical reed position. The source-only fallback uses drawn schematics when the local resource file is absent.

## Testing

```sh
python decompiled/SYXG2026/make-visual-test.py
node decompiled/SYXG2026/test-visual.cjs build/xg-analysis/visual8.mid
```

The Chrome test expects the private web build with artwork, Playwright and Chrome. It checks eight active panels, sprite loading, a changing canvas, monitor tick count, missing frames and underruns. PRckStar.MID exercises five distinct PVL channels because several assignments share channel 5.
