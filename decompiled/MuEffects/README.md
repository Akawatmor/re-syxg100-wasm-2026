# MU effects for the browser player

The canonical modules live in ../SYXG2026/web. Copy changes to ../../example/web as well.
The renderer is fixed at 44100 Hz, 128 stereo frames. AWM2 owns one MuRouter,
also when pvl-pool replays a batch. Without an active effect there is no extra
AWM instance or DSP runtime. Existing S-YXG50 reverb, chorus and ordinary
variation remain in the main engine.

* mu-router.mjs decodes XG parameter changes (43 1n 4C), tracks Part sends,
  splits new note-ons, and adds processed stereo back to the four host planes.
  In this build +32768 injected into a dry plane produced -1 at the output.
* mu-parts.mjs shares a second AWM bank among affected Parts. The known
  wasm32 Engine layout is guarded by offsets and initial pointer values.
  Separate instances are used for a different layout. When changing the Rust
  memory layout rerun live.mjs and recheck writable ranges. Sharing trades
  memory for CPU. The JS layer cannot migrate a note that already started.
* mu-effects.mjs owns parameter state, four inserts, an extra variation
  processor, 16 two-shelf Part EQs and a five-band master. Slot order is
  ascending for a shared assignment. Unknown types bypass. Master presets
  are approximate curves. Explicit EQ writes override the curve.
* rack.cpp is the WASM adapter. dsp and xg/fx_params.h come from tarboh
  s-mu2000 standalone DSP under the included BSD license. compat supplies
  only the integer aliases. This port maps Karaoke to a delay instead of
  vocal cancellation. To add a type, extend FX_DEFS and its parameter
  table, kind_of and apply in dsp/fx_slot.h, then rebuild and test.
  The 116 table entries include aliases and later variants. Many share
  family algorithms. Parameter defaults use range midpoints and wet=127
  when omitted. No firmware coefficient generator or MEG bit accuracy.

## Commands from repository root

    ./decompiled/MuEffects/build.ps1 -SdkRoot ../roland-cm64/wasm/emsdk
    node decompiled/MuEffects/check.mjs
    node decompiled/MuEffects/live.mjs
    node --test test.mjs decompiled/PLG/test-banks.mjs decompiled/PLG/test-catalog.mjs

Use the initialized Emscripten SDK. The generated single-file module is
included in both web trees. live.mjs needs the local example bank/WASM and
exercises four unshared instances as a reference, requiring substantial RAM.

## Scope

The split is on the 16 AWM MIDI channels. It assumes the default Part/channel
mapping. Dynamic receive-channel remaps, drum individual sends, controller
depths, bulk dumps, port B-D and external PLG/SG/PVL insert assignment are
not implemented here. Existing external sends still enter the main mixer.
Switches take effect at AWM block boundaries. The dry sub-engine is retained
until reset. Setup replay is bounded and cannot reconstruct every RPN history.
Send laws, preset values, additional Variation selection and cross-sends are
approximations. The original system DSP has not been extended for every
MU-only Reverb or Chorus type. No hardware equivalence is claimed.

## Live playback and regression tests

A dry AWM Part disables its own reverb, chorus and variation, since the main
mixer owns those effects. When multiple Parts share a bank, sequenceReader
plans up to 16 dry blocks per Part, stopping before a message for that
channel, global SysEx or the end of the current read. The SG phoneme stream
does not enter the dry instances. Effects, sends and mixer state still run
in 128-frame order. The PVL pool path uses the original serial dry reads.

The output worklet keeps up to eight additional 2048-frame transfers beside
the WASM resampler. In live mode the producer normally keeps four more.
Repeated reads over 32 ms raise that producer limit to 32 for the rest of the
song. This can delay audible mixer edits by up to about two seconds with
full queues. Full Prebuffer remains available for machines that consistently
render slower than playback. In the browser, use the final Buffer underruns
counter to diagnose starvation. Transfer time alone is not a dropout count.

    node decompiled/MuEffects/lookahead.mjs
    node decompiled/MuEffects/queue-test.mjs

The first compares batched and serial audio including controller changes,
reset and irregular reads. The second exercises the real resampler at 44.1
and 48 kHz with an artificial producer stall, partial transfers and EOF.


## Peak control

The main WASM mixer sums normal and inserted AWM2 dry/send contributions
before applying linked peak gain. Isolated Part renders skip the detector.
The new awm_part_buses export requires rebuilding syxg2026.wasm together
with awm.mjs. The four bus pairs for each of SG, PVL, AN, DX and AP use
independent state in limiter.mjs. A stereo master after EQ catches summed
peaks. The worklet protects resampled output as well.

Ceiling is -1 dBFS sample peak. The generator and master detectors use a
128-frame block peak and roughly 100 ms exponential release. There is no
extra audio queue. The worklet guard uses a per-sample detector. This is
not an oversampled true-peak meter. Saturation inside a source before its
output reaches the mixer cannot be undone.

    node decompiled/MuEffects/limiter-test.mjs
    node decompiled/MuEffects/queue-test.mjs

