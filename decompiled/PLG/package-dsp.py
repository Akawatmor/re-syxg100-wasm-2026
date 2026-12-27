"""Package only the listed DSP sources and outputs. Never copy the web tree."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import hashlib
base = Path(__file__).resolve().parent
out = base / 'target' / 'packages'
out.mkdir(parents=True, exist_ok=True)
common = ['LICENSE', 'DSP.md', 'api.mjs', 'smoke.mjs']
source = ['Cargo.toml', 'Cargo.lock', 'examples/an_bank.rs', 'dsp.ps1',
          'src/lib.rs', 'src/an.rs', 'src/dx.rs', 'src/registers.rs', 'src/web.rs']
for name, files in [('source', source), ('wasm', ['target/dsp/plg-dsp.mjs', 'target/dsp/plg-dsp.wasm'])]:
    path = out / f'plg-dsp-{name}.zip'
    with ZipFile(path, 'w', ZIP_DEFLATED) as z:
        for f in common + files:
            data = (base / f).read_bytes()
            if f == 'Cargo.toml':
                data = data.replace(b'default=["firmware"]', b'default=[]')
                assert b'default=[]' in data
            z.writestr(f.removeprefix('target/dsp/'), data)
    with ZipFile(path) as z:
        assert z.testzip() is None
    print(path, hashlib.sha256(path.read_bytes()).hexdigest())
