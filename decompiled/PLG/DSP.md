# PLG board DSP

This standalone subset uses the PLG source license in LICENSE. It contains no Yamaha firmware, factory banks, songs, CPU interpreter binary or captured register streams. It does not include the SYXG player. Keep locally generated AN data private.

## Prebuilt package

Run `node smoke.mjs` with a modern Node.js installation. For browser use, serve the directory over HTTP and import api.mjs as an ES module.

    import {createDSP} from './api.mjs';
    const dsp = await createDSP();
    const chip = dsp.dxRegisters();
    // Apply chip.write(address, value) before the corresponding frame.
    const frames = chip.render(128);
    chip.close();

DX starts silent. It accepts YMP706 register writes at addresses 0 through 1023 and a host decay control at 1024. It provides no MIDI interpreter or presets. The smoke test is a single synthetic operator test.

AN accepts a private AN01 bank via dsp.an(bytes) with a Uint8Array. Use send([0x90, 60, 100]), render(128), reset() and close() on the returned board. The library parses the bank structure. The SYXG web player also verifies its SHA-256. Both boards return interleaved float32 at 44100 Hz with stereo dry, reverb, chorus and variation pairs in that order. Request 1 to 1024 frames per call.

## Source package

Install Rust with wasm32-unknown-emscripten, Python and emsdk. Run ./dsp.ps1 -SdkRoot PATH_TO_EMSDK and copy api.mjs and smoke.mjs next to the generated target/dsp/plg-dsp.mjs and .wasm. Only the no-default-features DSP build is supported in this package.

For local AN conversion, run cargo run --no-default-features --example an_bank -- PATH_TO_IC3.bin an-private.dat using a native Rust toolchain. The result contains factory parameters and must stay outside the package. Place it beside example/web/index.html for automatic use on loopback in the updated SYXG player.
