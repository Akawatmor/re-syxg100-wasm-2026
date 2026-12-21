"""Compare mapped XG addresses, excluding capital and silent fallback pointers."""
from pathlib import Path
import struct,json,csv
root=Path(__file__).resolve().parents[2]
work=root/'build/xg-analysis'
def catalog():
 b=(root/'Yamaha MIDI Converter/runtime/syxg50-engine.bin').read_bytes()
 x=(root/'Yamaha MIDI Converter/runtime/sxgbnw6l.tbl').read_bytes()
 a=0x99a28-0x1000
 pos=a+100
 s=[]
 for n in struct.unpack_from('<17I',b,a+32):
  s.append(b[pos:pos+n]);pos+=n
 assert b[pos:pos+4]==b'MAP2'
 labels={}
 with (root/'voices.csv').open(encoding='utf8',newline='') as stream:
  for row in csv.DictReader(stream):
   labels[int(row['msb']),int(row['lsb']),int(row['pc'])]=(row['name'],int(row['record']),row['source'])
 rows=[]
 for m in (0,64,118,119,120,121,126,127):
  for l in range(128):
   bank=x[64+m*128+l]
   if bank==255:continue
   for p,i in enumerate(struct.unpack_from('<128H',x,0x4040+bank*256)):
    if i==65535:continue
    name,j,source=labels[m,l,p]
    assert i==j
    if m in (118,120,126,127):
     kits=s[{118:0,127:1,126:2,120:3}[m]]
     k=kits[p]
     present=(not p or k!=kits[0]) and any(v!=255 for v in s[4][256*k:256*k+256])
    else:
     lookup={119:7,64:8,0:9,121:10}[m]
     programs=s[11 if m==119 else 12]
     row=s[lookup][m if m==64 else l]
     def ptr(r):return struct.unpack_from('<I',programs,512*r+4*p)[0] if r*512<len(programs) else 0
     present=0<ptr(row)<len(s[13])+len(s[14]) and (m==119 or ptr(row)!=ptr(0)) and (not l or ptr(row)!=ptr(s[lookup][0]))
    rows.append(dict(msb=m,lsb=l,pc=p,name=name,record=i,source=source,mu=present))
 assert len(rows)==950
 return rows
if __name__=='__main__':
 rows=catalog()
 (work/'addresses.json').write_text(json.dumps(rows,indent=2))
 from collections import Counter
 print(Counter((r['msb'],r['mu']) for r in rows))
 print(Counter(r['source'] for r in rows if not r['mu']))
