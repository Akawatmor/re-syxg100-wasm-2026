"""Read the 2001 VLMonitor PE as data. Requires Pillow. Never executes the file."""
import argparse, base64, hashlib, io, json, struct
from pathlib import Path
from PIL import Image

cli=argparse.ArgumentParser(description=__doc__)
cli.add_argument('image',type=Path)
cli.add_argument('output',type=Path)
args=cli.parse_args()
data=args.image.read_bytes()
digest=hashlib.sha256(data).hexdigest()
if digest!='f60a6084389305741165f9ac0a80aa2ae593ea366a422918029a26b777a82688':
    raise SystemExit('Unsupported VLMonitor revision. Verify the PE layout before extracting.')
def read(fmt,at):
    return struct.unpack_from('<'+fmt,data,at)
def offset(va):
    return va-0x40e000+53248 if va<0x412000 else va-0x412000+66560
def entries(relative):
    start=84992+(relative&0x7fffffff)
    return dict(read('II',start+16+8*i) for i in range(sum(read('HH',start+12))))
bitmaps=entries(entries(0)[2])
images={}
def bitmap(key):
    if key not in images:
        entry=next(iter(entries(bitmaps[key]).values()))
        rva,size=read('II',84992+entry)
        start=84992+rva-0x17000
        dib=Image.open(io.BytesIO(data[start:start+size]),formats=['DIB'])
        buf=io.BytesIO()
        dib.save(buf,'PNG')
        images[key]='data:image/png;base64,'+base64.b64encode(buf.getvalue()).decode()
        sizes[key]=dib.size
    return sizes[key]
sizes={}
models=[]
# 0x402403 dispatches classes 2..23 via the jump table at 0x402558.
# Class 1 falls back to New Acoustic. Two 160-byte hand records per pose.
for index in range(24):
    pos=offset(0x40e000)+344*index
    body,driver=read('HH',pos+328)
    bitmap(body);bitmap(driver)
    hands=[]
    if index:
        for t in [pos,pos+160]:
            key,x,y,w,h=read('5I',t)
            if not key:continue
            width,height=bitmap(key)
            notes=list(data[t+20:t+160])
            assert max(notes)*w+w<=width and height==h and x+w<=230 and y+h<=196
            hands.append(dict(key=key,x=x,y=y,w=w,h=h,notes=notes))
    models.append(dict(body=body,driver=driver,hands=hands))
# 0x402281..0x40236b selects bank, then indexes with a one-based program.
banks=[list(data[offset(a)+1:offset(a)+129]) for a in (0x410040,0x4101c8,0x410350)]
aliases={}
for i in range(48):
    addr=offset(read('I',offset(0x4104d8)+4*i)[0])
    aliases[data[addr:addr+8].decode('ascii').strip()]=data[offset(0x410598)+i]
for i in (324,325,326):bitmap(i)
args.output.write_text(json.dumps(dict(digest=digest,models=models,banks=banks,aliases=aliases,images=images),separators=(',',':')),encoding='ascii')
print(len(bitmaps),'bitmaps in PE,',len(images),'used,',sum(len(m['hands']) for m in models),'hand records')
