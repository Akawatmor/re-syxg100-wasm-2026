from pathlib import Path
from hashlib import sha256
from struct import unpack_from
import json
d=Path('decompiled/SYXG2026')
data=Path('build/xg-analysis/xgl/init.raw').read_bytes()
rows=json.loads((d/'panel-regions.json').read_bytes())
ids=sorted({w['descriptor'] for row in rows for z in row.get('keys',[])+[z for e in row.get('elements',[]) for z in e['zones']] for w in z['waves']})
from sys import path
path.insert(0,str(d))
from panel_tables import decode_pcm16
from struct import pack
with (d/'panel-waves.bin').open('wb') as f:
 f.write(b'AWP1'+pack('<I',len(ids)))
 for i in ids:
  pcm,lead,loop=decode_pcm16(data,i)
  f.write(pack('<III',i,lead,loop))
  f.write(pcm)
print(len(ids),(d/'panel-waves.bin').stat().st_size)
