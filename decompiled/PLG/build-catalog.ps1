# PowerShell 7, MinGW, Rust GNU and the local S-MU2000 build.
$ErrorActionPreference='Stop'
& {
 Set-Location $PSScriptRoot
 $base=(Resolve-Path '../../../s-mu2000').Path
 $resource="$base/S-MU2000 EX PLG - AP AN Live/S-MU2000 EX PLG.vst3/Contents/Resources"
 $an=$env:AN_ROM ?? (Get-Content "$resource/an-rom.txt" -Raw).Trim()
 $dx=$env:DX_ROM ?? (Get-Content "$resource/dx-rom.txt" -Raw).Trim()
 New-Item -ItemType Directory -Force target | Out-Null
 $env:Path="C:\msys64\mingw64\bin;$PWD\target;$env:Path"
 $src="$base/upstream/src"
 g++ -O3 -DNDEBUG -std=gnu++20 -I. "-I$src" "-I$src/compat" host.cpp "$base/build-plg/libsmu2000_core.a" -shared -static -o target/plg_host.dll
 if($LASTEXITCODE){throw 'Host build failed'}
 rustc --edition 2024 --crate-name plg_rust --crate-type rlib -O --target x86_64-pc-windows-gnu src/lib.rs --cfg 'feature="firmware"' -o target/libbank.rlib
 if($LASTEXITCODE){throw 'Library build failed'}
 rustc --edition 2024 -O --target x86_64-pc-windows-gnu export.rs --extern plg_rust=target/libbank.rlib -L target -o target/export.exe
 if($LASTEXITCODE){throw 'Exporter build failed'}
 ./target/export.exe $an $dx > target/banks.tsv
 if($LASTEXITCODE){throw 'Export failed'}
 python catalog.py target/banks.tsv target/plg-catalog.mjs
 if($LASTEXITCODE){throw 'Invalid catalogue'}
 foreach($web in '../../example/web','../SYXG2026/web'){Copy-Item target/plg-catalog.mjs "$web/plg-catalog.mjs"}
}
