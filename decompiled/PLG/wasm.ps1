param([string]$SdkRoot=$env:EMSDK,[string]$CpuSource=$env:SMU_CPU_SOURCE)
$ErrorActionPreference='Stop'
Push-Location $PSScriptRoot
$oldPath=$env:Path
$oldConfig=$env:EM_CONFIG
$oldCache=$env:EM_CACHE
try {

$parent=if(Test-Path '../../s-mu2000'){'../..'}else{'../../..'}
if(!$CpuSource){$CpuSource="$parent/s-mu2000/upstream/src"}
$base=(Resolve-Path $CpuSource).Path
if(!$SdkRoot){$SdkRoot="$parent/roland-cm64/wasm/emsdk"}
$sdk=(Resolve-Path $SdkRoot).Path
$env:EM_CONFIG="$sdk/.emscripten"
$env:EM_CACHE="$PSScriptRoot/target/emcache"
New-Item -ItemType Directory -Force target | Out-Null
if(!(Test-Path $env:EM_CACHE)){Copy-Item "$sdk/upstream/emscripten/cache" $env:EM_CACHE -Recurse}
$env:Path="$sdk/upstream/emscripten;$sdk/upstream/bin;$env:Path"
$src=@('plg_dx_cpu.cpp','compat/compat.cpp')+(@('sh','sh2','sh2_jit','sh7042','sh_adc','sh_bsc','sh_cmt','sh_dmac','sh_intc','sh_mtu','sh_port','sh_sci')|ForEach-Object {"mame/cpu/$_.cpp"})
$files=$src|ForEach-Object {"$base/$_"}
New-Item -ItemType Directory -Force target/web | Out-Null
cargo build --lib --release --target wasm32-unknown-emscripten
if($LASTEXITCODE){throw 'Rust build failed'}
& python "$sdk/upstream/emscripten/em++.py" -Wno-inconsistent-missing-override -std=c++20 -O3 -DNDEBUG -fexceptions "-I$base" "-I$base/compat" host.cpp @files target/wasm32-unknown-emscripten/release/libplg_rust.a --no-entry -sMODULARIZE=1 -sEXPORT_ES6=1 "-sENVIRONMENT=web,worker,node" -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=2097152 "-sEXPORTED_FUNCTIONS=_malloc,_free,_plg_open,_plg_send,_plg_render,_plg_drop,_plg_reset" "-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32" -o target/web/plg-core.mjs
if($LASTEXITCODE){throw 'WASM link failed'}



if(Test-Path '../SYXG2026/web'){
 foreach($dest in '../SYXG2026/web','../../example/web'){
  Copy-Item -LiteralPath target/web/plg-core.wasm,target/web/plg-core.mjs -Destination $dest
 }
}
} finally {
 $env:Path=$oldPath
 $env:EM_CONFIG=$oldConfig
 $env:EM_CACHE=$oldCache
 Pop-Location
}
