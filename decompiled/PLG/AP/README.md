# PLG150-AP register playback

The H8S runs in the local Windows probe. Its timestamped writes drive two 32-lane Rust SWX00 instances on the web. The part files contain register events, the MIDI SHA-256 and channel, with no audio or ROM. Select the same MIDI and its .apreg file, x575810.ic09 and x575910.ic11 in PLG150-AP. The other MIDI channels keep playing through their normal engines. Clear AP part to play a different MIDI. The four part files here match the sibling s-mu2000/build MIDI files of the same name.

From this directory in PowerShell, with the local S-MU2000 build and MAME objects present:

~~~powershell
$env:Path="C:\msys64\mingw64\bin;$env:Path"
$root='../../../../s-mu2000/build'
python ap-rebuild.py "$root/ap-live" ../../../../../MAME/builddev/mame-master
node ap-midi.mjs "$root/AP-high.mid" 16 "$root/ap-live/roms" target/high
rustc --edition 2024 --target wasm32-unknown-unknown --crate-type cdylib -C strip=symbols -O ap-wasm.rs -o target/ap-core.wasm
node ap-test.mjs target/ap-core.wasm "$root/ap-live/roms/plgap" target/high
rustc --edition 2024 --target x86_64-pc-windows-gnu -O ap-compare.rs -o target/ap-compare.exe
./target/ap-compare.exe "$root/ap-live/roms/plgap" target/high
~~~

For another song, change the MIDI path, the one-based AP channel and the output directory. Use the resulting part.apreg with the MIDI in the player. Only one AP part is rendered. The schedule forwards channel events and XG part bank/program changes. General bulk configuration and additional board SysEx are not replayed. AP uses the pre-DSP variation signal and a 44.1 kHz clock. Unmapped filter registers, SWX00 DSP and physical-board timing remain unverified. The test compares reconstructed PCM to the modified simulator, not to a physical board.

The private build updates the audio stream before timed writes, and separates the rate index from the high flag bit before indexing the 128-entry step table. For example, the captured C4 key release writes 0xc0ff. The reference used to read outside the array. Indexed writes and PCM files can be regenerated from the independent C++ probe without running Rust.

Portions based on MAME swx00.cpp, copyright Olivier Galibert and MAME contributors, BSD-3-Clause. See ../LICENSE. The bundled local probe is a build artifact for private verification.

