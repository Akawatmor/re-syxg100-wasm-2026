# DX host audit — 02COLORS

The supplied 363.253 s MIDI has 10 model 64 scenes, 80 accepted plug-in
blocks, 20 framing packets and 1763 real-time edits (addresses 07,08,0A,0B).
All notes use channel 1. No MU insertion messages occur. The existing
PLG test confirms 1768 board writes counting restores. The CS6x-style host
uses web/plg-effects.mjs rather than the MU rack.

The local DX firmware render was tapped before PluginEffects and after the
host. The reference M4A was decoded to 44100 Hz stereo. Correlating changes
in the log RMS envelope at 10 ms steps put reference time at MIDI time
minus 1.70 s. For each scene skip 1.2 s at the start and 1 s at the end.
Compare mono magnitude spectra (50 ms Hann windows, non-overlapping,
first 600 FFT bins, unit L2 normalization, mean cosine similarity).
The EQ and insertion columns replayed the raw board tap through separate
host stages. The full replay agreed with the original wet measurement to
the displayed precision. Scores are neither percentages nor listening tests.

| MIDI s | Insert hex | Board | +EQ | +Insert | Full | L/R corr full | L/R corr ref |
|---:|---|---:|---:|---:|---:|---:|---:|
|1.08|08 00|.673|.686|.686|.676|.770|.807|
|36.82|0F 10|.724|.760|.767|.762|.764|.834|
|71.02|05 01|.935|.933|.913|.916|.751|.591|
|97.87|05 01|.636|.634|.621|.709|.644|.464|
|141.37|05 01|.824|.824|.811|.864|.626|.546|
|173.62|05 08|.801|.801|.707|.709|.513|.385|
|216.00|05 01|.839|.827|.784|.796|.806|.524|
|255.81|05 08|.856|.854|.834|.826|.694|.484|
|295.52|05 01|.827|.825|.810|.843|.673|.527|
|328.14|06 01|.785|.788|.776|.761|.457|.393|

The largest loss is the 05 08 insert in scene 6. The host currently
uses the same modulation law for 05 01 and 05 08, ignoring the subtype.
The board EG timing uses a DX7 proxy, while modulation and feedback scaling
use FS1R measurements (src/dx.rs). A mixed stereo recording cannot uniquely
identify these errors. A dry board recording and separate host impulse
responses would isolate them. No retuning was applied to DX.
