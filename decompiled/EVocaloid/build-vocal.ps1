param([string]$VocalRoot,[string]$Clang)
$ErrorActionPreference='Stop'
$symbols='bank_ptr','packet_ptr','audio_ptr','boot','render','current','nsx_midi','nsx_sysex','nsx_reset','nsx_sequence','nsx_select','nsx_active'
$exports=$symbols | ForEach-Object {"-Wl,--export=$_"}
& $Clang --target=wasm32 -O3 -nostdlib -fno-builtin "-I$VocalRoot/firmware/include" "-I$VocalRoot/firmware/src" "-I$VocalRoot/build/gen" "$PSScriptRoot/vocal.c" "-Wl,--no-entry" "-Wl,--export-memory" @exports -o "$PSScriptRoot/evocal.wasm"
if($LASTEXITCODE){throw 'Vocal build failed'}

foreach($web in "$PSScriptRoot/../../example/web","$PSScriptRoot/../SYXG2026/web"){
 Copy-Item -LiteralPath "$PSScriptRoot/evocal.wasm" -Destination $web
 foreach($voice in 'evy1','miku'){
  Copy-Item -LiteralPath "$VocalRoot/build/gen/voice-$voice.bank" -Destination "$web/voice-$voice.dat"
 }
}
