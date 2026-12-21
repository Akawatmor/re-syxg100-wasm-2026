# Credits and provenance

This page distinguishes the research baseline, conversion tools, naming references and implementation tools. A citation does not imply endorsement. No upstream Git commit ID was available for the local Hybrid and SXG-Create-NF snapshots. The links below identify projects, not pinned revisions. [inputs.json](inputs.json) fingerprints the actual private build inputs.

## Research lineage

| Project or contributor | Relevance to this work |
| --- | --- |
| Yamaha Corporation | Original S-YXG100, S-YXG50, S-YXG2006LE, XG, MU-series instruments and associated synthesis technology and sound data |
| [Andre Louis / OnjLouis, S-YXG100 Hybrid](https://github.com/OnjLouis/syxg100-hybrid) | Windows preservation wrapper and hybrid reference environment for AWM, PVL and SG. The local README identifies version 0.1.9. See the [MIT notice](notices/syxg100-hybrid.txt). |
| [NightFright2k19, SXG-Create-NF](https://github.com/NightFright2k19/SXG-Create-NF) | External converter used in the parent workspace to embed MU-derived bank data in an S-YXG50 engine. See the [BSD-3-Clause notice](notices/SXG-Create-NF.txt). |
| [Soundshock, SXG-Create](https://github.com/Soundshock/SXG-Create) | Original conversion project credited by the NF fork |
| [VEG / Evgeny Vrublevsky, S-YXG50](https://veg.by/en/projects/syxg50/) | Software synth packaging and background for the S-YXG50 conversion workflow |

The local conversion used MU2000 v2.01 program images and shared wave images identified as xv364a0.ic49, xv365a0.ic50, xw848a0.ic53 and xw849a0.ic54. The parent conversion invoked SXG-Create-NF in embedded mode. Upstream Hybrid documentation also describes an MU1000-derived configuration. That configuration should not be confused with the MU2000 conversion measured here.

The NF project's own credits identify [tarboh's S-MU2000](https://github.com/tarboh/S-MU2000) for comparisons, [TaleTN's MUTable](https://github.com/TaleTN/MUTable) for table research, and [MAME contributors](https://github.com/mamedev/mame), TaleTN, tarboh and hockinsk for DPCM work. These are upstream acknowledgments. The converter and its DPCM implementation are not bundled here.

## Voice identification

The CSV contains project observations and cross-referenced labels. The 2006LE bank table determines whether an address exists. The converted AWM map determines the mu column. A label match in a manual cannot establish PCM identity. In particular, “undocumented” means absent from the MidRadio V7 list used in this comparison.

* [Yamaha MidRadio V7 voice and effect list](https://download.music-eclub.com/midradio/help_v7/sgp2.html) is the primary XGlite naming reference.
* [MU50 Sound List and MIDI Data, p. 25](https://data.yamaha.com/files/download/other_assets/2/318072/MU50E2.pdf#page=25) supports the MU50 cross-check.
* [PSR-3000 Data List, p. 2](https://data.yamaha.com/files/download/other_assets/5/328165/psr3000_en2.pdf#page=2), [GM2 table, p. 10](https://data.yamaha.com/files/download/other_assets/5/328165/psr3000_en2.pdf#page=10), [Tyros2 Data List, p. 2](https://data.yamaha.com/files/download/other_assets/7/313437/tyros2_en2_b1.pdf#page=2), [PSR-E343 manual, p. 48](https://data.yamaha.com/files/download/other_assets/6/329476/psre343_en_om_b0.pdf#page=48) and [Yamaha keyboard manual, p. 58](https://data.yamaha.com/download/files/2091832#page=58) provide candidate names for panel and GM2 addresses.
* [Yamaha MIDI help](https://sheetmusic.jp.yamaha.com/pages/help-midi-05), [CSP-170 Data List, p. 73](https://data.yamaha.com/files/download/other_assets/2/1101222/csp170_en_dl_a0.pdf#page=73), [Roland SCB-55 manual, p. 21](https://cdn.roland.com/assets/media/pdf/SCB-55_OM.pdf#page=21) and [ltgcgo/midi-db GS table at the recorded revision](https://github.com/ltgcgo/midi-db/blob/64bb6ad86cd29239dd0b0e6d48ae4aa53c7b834a/bank/gs.tsv) are additional address and compatibility references.

## Tools and standards

* [Capstone](https://www.capstone-engine.org/) supplies x86 decoding for the Python translation scripts. It is not a browser dependency.
* [Rust wasm32-unknown-unknown](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-unknown.html), [LLVM](https://llvm.org/) and [Emscripten](https://emscripten.org/) supply the compilers, linker, C sysroot and instruction inspection tools.
* [WebAssembly SIMD](https://github.com/WebAssembly/simd), [Web Audio](https://www.w3.org/TR/webaudio/) and [Playwright](https://playwright.dev/) are the vector, playback and browser testing references.
* OpenAI Codex assisted with analysis, implementation, test design, debugging and writing. Generated explanations are hypotheses until supported by a trace or test. The project maintainer is responsible for publication decisions.
