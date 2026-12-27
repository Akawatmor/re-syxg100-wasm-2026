# Local eVocaloid player

The web worker uses the desktop NSX renderer from the sibling evocaloid project. The default singer is eVY1. Auto reserves MIDI channel 1 for the entire song when at least one channel 1 Note On and a supported NSX lyric or pronunciation packet are present, regardless of their track. Plain text and karaoke lyrics do not activate it. Force reserves channel 1 even without lyrics. Off bypasses the renderer. Explicit DX, AN or AP conflicts produce an error.

The worker runs the 22050 Hz voice in timestamp order and interpolates to 44100 Hz. The Vocal mixer strip controls its own limiter and feeds the shared dry, reverb, chorus and variation buses. The panel reports note and syllable from the playback monitor. The singer is monophonic.

Run build-vocal.ps1 with -VocalRoot pointing to a built evocaloid tree and -Clang pointing to clang.exe with wasm32 support. This needs firmware/src, firmware/include, build/gen/dsp_tables.h and both voice-*.bank files. The renderer includes GPL-3.0-only code from evocaloid. Keep generated banks private. Do not distribute the local web directory. Run node --test test-evocal.mjs from this directory after building.
