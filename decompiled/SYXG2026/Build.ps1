# Run from the repository root. Rebuilding Rust does not need a VST host.
param([string]$Upstream=$env:EMSCRIPTEN_UPSTREAM)
if (!$Upstream) {throw "Set EMSCRIPTEN_UPSTREAM or supply -Upstream"}
$Upstream=(Resolve-Path $Upstream).Path
$oldflags=$env:RUSTFLAGS
$ErrorActionPreference='Stop'
$here=$PSScriptRoot
Push-Location (Resolve-Path "$here/../..")
try {
    python prepare.py
    if ($LASTEXITCODE) {throw "Source generation failed"}
    $env:RUSTFLAGS="$oldflags -C target-feature=+simd128"
    python "$here/../PVL/build_wasm.py" "$Upstream" "build/xg-analysis/pvl.wasm" --simd128
    if ($LASTEXITCODE) {throw 'PVL build failed'}
    cargo build --manifest-path "$here/../SG/portable/Cargo.toml" --release --target wasm32-unknown-unknown
    if ($LASTEXITCODE) {throw 'SG build failed'}
    cargo build --manifest-path "$here/Cargo.toml" --release --target wasm32-unknown-unknown
    if ($LASTEXITCODE) {throw 'SYXG2026 build failed'}
    python "$here/pack.py"
    if ($LASTEXITCODE) {throw 'Asset packing failed'}
    python "$here/audit-simd.py" "$Upstream/bin/llvm-objdump.exe"
    if ($LASTEXITCODE) {throw 'SIMD instruction audit failed'}
} finally {$env:RUSTFLAGS=$oldflags; Pop-Location}
