"""Build two synthetic multichannel PVL stress files without any song data."""
from pathlib import Path
from struct import pack
out=Path('build/xg-analysis')
out.mkdir(parents=True,exist_ok=True)
for count in (8,):
    track=bytearray()
    for ch in range(count):
        track.extend([0,240,8,67,16,76,112,0,ch,ch,247])
        track.extend([0,176+ch,0,33,0,176+ch,32,[1,1,1,1,1,0,1,1][ch],0,192+ch,[16,25,76,46,32,70,89,59][ch]])
    for j in range(24):
        for ch in range(count):
            track.extend([0,144+ch,52+ch+j%3,90])
        for ch in range(count):
            track.extend([96 if ch==0 else 0,128+ch,52+ch+j%3,0])
    track.extend([0,255,47,0])
    header=b'MThd'+pack('>IHHH',6,0,1,96)+b'MTrk'+pack('>I',len(track))
    (out/f'visual{count}.mid').write_bytes(header+track)
