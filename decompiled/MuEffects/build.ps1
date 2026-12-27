param([string]$SdkRoot=$env:EMSDK)
$ErrorActionPreference="Stop"
$sdk=(Resolve-Path $SdkRoot).Path
$env:EM_CONFIG="$sdk/.emscripten"
$env:Path="$sdk/upstream/emscripten;$sdk/upstream/bin;$env:Path"
em++.bat "$PSScriptRoot/rack.cpp" "-I$PSScriptRoot" -std=c++17 -O3 --no-entry -sSINGLE_FILE=1 -sWASM_ASYNC_COMPILATION=0 -sMODULARIZE=1 -sEXPORT_ES6=1 "-sENVIRONMENT=web,worker" "-sEXPORTED_RUNTIME_METHODS=HEAPF32,HEAP32" -sINITIAL_MEMORY=33554432 -o "$PSScriptRoot/../SYXG2026/web/mu-dsp.mjs"
if($LASTEXITCODE){throw "DSP build failed"}
Copy-Item "$PSScriptRoot/../SYXG2026/web/mu-dsp.mjs" "$PSScriptRoot/../../example/web/mu-dsp.mjs"
