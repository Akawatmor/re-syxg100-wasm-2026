"""Pack only the mapped constants, initial state and resource section for the web engine."""
from pathlib import Path
import json
from panel_convert import convert_bank
import shutil
here=Path(__file__).resolve().parent
root=here.parents[1]
work=root/'build/xg-analysis'
assets=work/'web-next'
assets.mkdir(exist_ok=True)
state=(work/'init.raw').read_bytes()
assert len(state)==0x17000+0x144bf0
with (assets/'awm.dat').open('wb') as out:
 out.write((work/'lookup.bin').read_bytes())
 out.write(state[:0x17000])
 out.write(bytes(0x4000))
 with (root/'Yamaha MIDI Converter/runtime/syxg50-engine.bin').open('rb') as f:
  f.seek(0x5a000)
  shutil.copyfileobj(f,out)
 assert out.tell()<=0x5700000
 out.seek(0x5700000)
 out.write(state[0x17000:])
selected = convert_bank(assets/'awm.dat')
(assets/'panel-voices.json').write_text(json.dumps(selected,indent=2),encoding='utf8')
shutil.copyfile(here/'target/wasm32-unknown-unknown/release/syxg2026.wasm',here/'web/syxg2026.wasm')
shutil.copyfile(work/'pvl.wasm',assets/'pvl.wasm')
for name in ('factory.pvl','init.dat'):
 shutil.copyfile(root/'build/pvl-portable'/name,assets/name)
shutil.copyfile(here.parent/'SG/portable/target/wasm32-unknown-unknown/release/sg_portable.wasm',assets/'sg.wasm')
for f in (here/'web').iterdir():
 if f.name not in ('part-pool.mjs','xgl.mjs','xgl-worker.mjs','xgl.wasm') and f.suffix in ('.js','.mjs','.wasm','.json','.html'):shutil.copyfile(f,assets/f.name)
# Captured host configuration strings are not needed by the browser.
for name,offsets in [('awm.dat',[0x55438,0x56b98])]:
 with (assets/name).open('r+b') as f:
  for at in offsets:
   f.seek(at)
   buf=f.read(260).split(b'\0')[0]
   if buf.endswith((b'.exe',b'.ini')):
    f.seek(at)
    f.write(bytes(len(buf)))
shutil.copyfile(here/'serve.py',assets/'serve.py')

import hashlib
parts=[]
raw=assets/'awm.dat'
with raw.open('rb') as f:
 while chunk:=f.read(20_000_000):
  name='awm-'+hashlib.sha256(chunk).hexdigest()+'.dat'
  (assets/name).write_bytes(chunk)
  parts.append(dict(file=name,length=len(chunk)))
(assets/'awm.json').write_text(json.dumps(dict(size=raw.stat().st_size,parts=parts),indent=2))
raw.unlink()
for path in assets.glob('awm-*.dat'):
 if path.name not in {p['file'] for p in parts}:path.unlink()
assert all(p.stat().st_size<=20_000_000 for p in assets.iterdir() if p.is_file())
shutil.copyfile(here/'web/plg-demo.mid',assets/'plg-demo.mid')
