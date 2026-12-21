from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED
import json,hashlib
work=Path(__file__).resolve().parents[2]/'build/xg-analysis'
assets=work/'web-next'
manifest=json.loads((assets/'awm.json').read_text())
assert sum(p['length'] for p in manifest['parts'])==manifest['size']
for part in manifest['parts']:
 data=(assets/part['file']).read_bytes()
 assert len(data)==part['length'] and part['file']=='awm-'+hashlib.sha256(data).hexdigest()+'.dat'
assert len(json.loads((assets/'panel-voices.json').read_bytes()))==65
assert {p.name for p in assets.glob('*.wasm')}=={'syxg2026.wasm','sg.wasm','pvl.wasm'}
dest=work/'SYXG2026-AWM2-Panel.zip'
with ZipFile(dest.with_suffix('.pending'), 'w',ZIP_DEFLATED,compresslevel=5) as z:
 for f in sorted(assets.iterdir()):
  assert f.stat().st_size<=20_000_000 and 'xgl' not in f.name and f.name!='awm.dat'
  if f.suffix in ('.js','.mjs','.html'):
   assert 'xgl' not in f.read_text(encoding='utf8').lower()
  z.write(f,f.name)
with ZipFile(dest.with_suffix('.pending')) as z:
 assert z.testzip() is None
dest.with_suffix('.pending').replace(dest)
print(dest, dest.stat().st_size,manifest['size'])
