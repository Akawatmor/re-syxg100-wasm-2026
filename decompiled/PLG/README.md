# PLG150-AN and PLG150-DX for SYXG2026

From the repository root run `python example/web/serve.py`. The local player opens in the browser. AN automatically loads the private an-private.dat bank from loopback when available. Select the combined DX 1 MiB dump for DX and optionally override the AN bank with your own IC3 file in **PLG cards**, then choose **example/web/plg-demo.mid** and press Play. This five-second test plays DX on channel 1 and AN on channel 2. Each card has its own gain and mute. The player accepts a local File object and checks its size and SHA-256 before initializing the card on localhost. No ROM is served, uploaded or stored by the player. Ordinary tracks without these cards need no ROM.

Auto selects DX for CC0=35/67/83/99 and AN for CC0=36/84/100 and recognizes Yamaha XG Part Assign addresses 02 and 03. Explicit channel choices override bank selects and use DX 35/1 or AN 36/0. Select distinct channels for the two cards. Program changes and controllers are forwarded on the local card channel. For programmatic playback use createMidiStream(file,{parts:{AN:2,DX:1},roms:{AN:anFile,DX:dxFile}}). Omit parts for automatic routing.

AN XG bank addresses come from the IC3 ROM and were checked against the [Yamaha voice list](https://data.yamaha.com/files/download/brochure/5/317205/PLG150AN_catalogue.pdf#page=42). The player reads XG multipart bank/program changes and the bank/program fields of Yamaha 4C 10 00 plug-in voice blocks. Standalone bulk and performance dumps without Note On events display a message. Importing their custom patches into persistent user banks is outside this player. Run `node --test test.mjs decompiled/PLG/test-banks.mjs` for the routing checks.

## Build

Use Rust with the wasm32-unknown-emscripten target, Python, an initialized emsdk with cached sysroot and the s-mu2000 source used for the SH7043A interpreter. Run from the repository root.

```powershell
rustup target add wasm32-unknown-emscripten
./decompiled/PLG/wasm.ps1
node decompiled/PLG/test-plg.cjs
```

The script defaults to sibling roland-cm64/wasm/emsdk and s-mu2000/upstream/src. Set -SdkRoot and -CpuSource for alternative paths. It installs generated plg-core.mjs and plg-core.wasm in example/web and decompiled/SYXG2026/web. Run this before the main private build to include the module in web-next. The browser test requires Chrome, Playwright and AN_ROM / DX_ROM paths or the existing AP AN Live Resources path files. It serves only the demo directory on loopback and blocks .bin requests.

AN uses the Rust scene decoder and oscillator/filter model. DX uses Rust FM synthesis and firmware timing with the original C++ SH7043A interpreter compiled into WebAssembly. Web startup skips the native SCI1 catalogue query. The DSP returns 44.1 kHz float32 frames with dry, reverb, chorus and variation stereo pairs. The worker feeds the existing SYXG mixer before PVL pool staging and device resampling. Bit comparisons concern isolated board output before mixer gain and effects. These are models of the existing s-mu2000 implementation. Hardware accuracy has not been established. Multiple DX parts use independent CPUs and may require prebuffering on slower machines.



## Voice banks

Browse either card without a ROM. Search by name or MSB/LSB/PC (zero-based), then load the relevant local ROM for Preview. To override a song, choose a channel for the card and check Use on channel. A pinned voice takes priority over subsequent bank and program changes. Auto follows the song. The live display follows the queued audio.

| Card | MSB and address counts | MSB/LSB pairs | Addresses |
| --- | --- | ---: | ---: |
| AN | 36 (384), 84 (236), 100 (119) | 49 | 739 |
| DX | 35 (256), 67 (63), 83 (849), 99 (593) | 54 | 1761 |

These totals include aliases and factory contents of user slots (AN 36/2 and DX 35/0). AN 100/97/102 is flagged for both XG maps in IC3 but outside the published XG/B list. It is marked ROM only. The AN decoder uses the column lookup at 0xe0087, rows at 0xe0108 and user defaults at 0xe1370 in word-swapped IC3. DX names come from native firmware SCI1 replies. See the [DX board voice list](https://usa.yamaha.com/files/download/other_assets/1/319441/plg150dx.pdf#page=2).

Run pwsh -File decompiled/PLG/build-catalog.ps1 from the repository root to regenerate both metadata files. This requires PowerShell 7.3+, MinGW, Rust x86_64-pc-windows-gnu, Python and the sibling S-MU2000 build-plg library. Run node decompiled/PLG/test-all-banks.mjs to send each address to WASM with note 60, velocity 100, check dry output and compare AN aliases byte for byte. This checks signal presence, not hardware identity. Both commands use the same local ROM paths as the browser test.

## Standalone DSP package

See [DSP.md](DSP.md) for the source and prebuilt APIs. Run ./dsp.ps1 with the SDK and then python package-dsp.py to produce both archives in target/packages. Only the listed DSP files belong in these archives. Never publish the local web directory or its an-private.dat. DX MIDI still requires the original firmware. To check isolated PCM run node compare.mjs REFERENCE_WEB IC3_PATH BANK_PATH NEW_LOADER_PATH with DX_ROM set for the optional DX comparison. The final loader must support firmware when DX_ROM is set.
