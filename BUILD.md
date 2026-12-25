# Building and testing

Run commands from the repository root. The public checks only need Node 22 and Python 3.11 or newer. The private build below was designed for Windows PowerShell with Rust, LLVM and the Emscripten sysroot. No Windows DLL or VxD is loaded by the browser.

## Public checks

```sh
node --test test.mjs
python -m compileall -q prepare.py decompiled
```

The GitHub Actions workflow checks JavaScript syntax too. CI has no synthesizer data. A green check says nothing about the fidelity of a private build.

## Private inputs

Run **python prepare.py --check** to list missing or mismatched inputs. An error on a fresh checkout is expected. [inputs.json](inputs.json) gives exact repository-relative paths, byte counts and SHA-256 fingerprints. These identify one research snapshot. Use only material you are entitled to use. No downloader is provided.

| Location | What the build expects |
| --- | --- |
| Yamaha MIDI Converter/runtime | Converted syxg50-engine.bin with the reference MU2000-derived resources already embedded |
| build/xg-analysis | init.raw, a captured initialized AWM state with a 0x17000 prefix and 0x144bf0 state bytes |
| build/pvl-frame-analysis | boot-callbacks.bin, a relocated PVL image of 0x1aecdc bytes |
| build/pvl-portable | init.dat for control initialization and factory.pvl for patch selection |
| build/sg-replacement/compile | original-image.bin, the SG image used for lifting |
| build/sg-port/assets | SG section files, manifest, program metadata and factory parameters |
| decompiled/SYXG2026 | panel-regions.json and panel-waves.bin from offline 2006LE tracing |

The original captures, Windows capture environment and commercial software are outside this snapshot. A retail installer or arbitrary MU ROM alone is insufficient. The generators use revision-specific offsets. A mismatch requires investigating the layout and validating a new baseline before changing fingerprints.

## Compile and run locally

Install a current Rust toolchain with Cargo, Python, PowerShell, and an initialized Emscripten SDK with cached wasm32-emscripten libc and compiler-rt archives. Point EMSCRIPTEN_UPSTREAM at the directory containing bin/clang, bin/wasm-ld, bin/llvm-objdump.exe and emscripten/cache/sysroot. Use a Python environment where python resolves to the interpreter with Capstone installed.

```powershell
python -m pip install capstone==5.0.7
rustup target add wasm32-unknown-unknown
$env:EMSCRIPTEN_UPSTREAM = 'C:\path\to\emsdk\upstream'
python prepare.py --check
./decompiled/SYXG2026/Build.ps1
python decompiled/SYXG2026/serve.py --no-open --port 8080
```

Visit http://127.0.0.1:8080/ in a SIMD-capable browser, choose a MIDI file and press Play. Use localhost or HTTPS for AudioWorklet. Serve .wasm as application/wasm and .mjs as text/javascript.

Build.ps1 runs prepare.py, which regenerates PVL control and frame code, SG control and constants, AWM Rust routines and lookup.bin. It then builds all three modules, packs build/xg-analysis/web-next and checks SIMD instructions. Edit the generators to change lifted code. The next build overwrites generated files.

## Optional private validation

* Place the original sxgbnw6l.tbl beside syxg50-engine.bin and run **python decompiled/SYXG2026/panel_catalog.py** to create build/xg-analysis/addresses.json. The CSV supplies labels and expected record IDs. The script computes bank presence independently.
* Put the old syxg2026.wasm and awm.dat in build/xg-analysis/web. Run **node decompiled/SYXG2026/test-panel-preview.mjs** to compare the baseline and new engine.
* With Google Chrome installed and Playwright available to Node, run **node decompiled/SYXG2026/test-panel-browser.cjs path/to/song.mid**. The harness starts a loopback server, plays the song in muted headless Chrome and checks worker count, missing frames, underruns and XGL requests.
* **python decompiled/SYXG2026/release-panel.py** checks the private web assets and writes a local ZIP containing sound data. Keep that archive out of the source repository.

## Optional panel research

The offline tracer requires a separate, historical web/xgl.wasm under build/xg-analysis plus xgl/lookup.bin, xgl/init.raw and addresses.json there. Run **node decompiled/SYXG2026/trace-panel-regions.mjs**. Review the resulting build/xg-analysis/panel-regions.json before placing it in decompiled/SYXG2026. Run **python decompiled/SYXG2026/extract-panel-waves.py** to construct the AWP1 sample file. The private build accepts only the reference pair. These tools are unnecessary if that pair is available.

## PVL regression checks

After a private build, run from the root with Node 22, Chrome and Playwright installed.

```sh
python decompiled/SYXG2026/make-pvl-test.py
node decompiled/SYXG2026/test-pvl-browser.cjs build/xg-analysis/pvl4.mid build/xg-analysis/pvl8.mid
node decompiled/SYXG2026/test-pvl-pool.mjs build/xg-analysis/pvl8.mid 2
node decompiled/SYXG2026/test-pvl-pool.mjs build/xg-analysis/pvl8.mid 4
```

The pool test arguments are the MIDI path, worker count, optional duration in seconds, migration batch and optional baseline PVL WASM path. Without a baseline it compares serial and parallel renders of the same build. The browser harness also accepts a local PRckStar.MID path. Keep the reference song and baseline module private.

## Optional AN and DX cards

Build [PLG WebAssembly](decompiled/PLG/README.md) before running the private packer to include AN and DX. Select local ROMs in the player. Keep ROMs outside the web root.
