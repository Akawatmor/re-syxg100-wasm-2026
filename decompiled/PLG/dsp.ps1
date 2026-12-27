param([string]$SdkRoot=$env:EMSDK)
$ErrorActionPreference='Stop'
Push-Location $PSScriptRoot
$oldPath=$env:Path
$oldConfig=$env:EM_CONFIG
try {
 $sdk=(Resolve-Path $SdkRoot).Path
 $env:EM_CONFIG="$sdk/.emscripten"
 $env:Path="$sdk/upstream/emscripten;$sdk/upstream/bin;$env:Path"
 New-Item -ItemType Directory -Force target/dsp | Out-Null
 cargo build --offline --lib --release --no-default-features --target wasm32-unknown-emscripten
 if($LASTEXITCODE){throw 'Rust build failed'}
 & python "$sdk/upstream/emscripten/em++.py" -O3 target/wasm32-unknown-emscripten/release/libplg_rust.a --no-entry -sMODULARIZE=1 -sEXPORT_ES6=1 "-sENVIRONMENT=web,worker,node" -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=2097152 "-sEXPORTED_FUNCTIONS=_malloc,_free,_plg_open,_plg_send,_plg_render,_plg_drop,_plg_reset,_dx_new,_dx_write,_dx_render,_dx_drop" "-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32" -o target/dsp/plg-dsp.mjs
 if($LASTEXITCODE){throw 'WASM link failed'}
} finally {
 $env:Path=$oldPath
 $env:EM_CONFIG=$oldConfig
 Pop-Location
}
