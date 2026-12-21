"""Build a native AWM2 audition image from traced 2006LE PCM regions."""
import json
from math import log2
from pathlib import Path
from struct import pack, pack_into, unpack_from

from panel_tables import (
    BASE, ORIGINAL_ROM_END, PCM_BASE, ROM_END, VOICE_BASE, WAVE_OFFSETS,
    WAVE_TABLE, XgVoiceRows,
)

WORK = Path(__file__).resolve().parents[2] / 'build' / 'xg-analysis'
ZONE_MAX = 127


class PanelBank:
    def __init__(self, original_rom, samples, regions):
        self.image = bytearray(original_rom)
        self.samples = samples
        self.regions = regions
        self.sample_addresses = {}
        self.wave_banks = {}
        self.rows = XgVoiceRows(self.image, self.append)
        self.header = self.append(b'PVB1' + bytes(12))
        assert self.header == ORIGINAL_ROM_END

    def append(self, data):
        address = len(self.image)
        self.image.extend(data)
        if len(self.image) % 4:
            self.image.extend(bytes(4 - len(self.image) % 4))
        if len(self.image) > ROM_END:
            raise ValueError('AWM2 panel overlay exceeds the reserved ROM space')
        return address

    def sample(self, zone, *, pitch_key=None):
        wave, = zone['waves']
        offset = wave['descriptor']
        if offset not in self.sample_addresses:
            pcm, lead, loop = self.samples[offset]
            loop_address = self.append(pcm) + lead * 2 - PCM_BASE
            self.sample_addresses[offset] = lead, loop, loop_address
        lead, loop, loop_address = self.sample_addresses[offset]
        # XGL publishes its per-frame phase increment in Q15.
        played_key = (zone['note'] if pitch_key is None else pitch_key) - 12 * log2(wave['step'] / 32768)
        root = min(127, max(0, round(played_key)))
        fine = min(127, max(-128, round(100 * (root - played_key))))
        return lead, loop, loop_address, root, fine

    def wave_bank(self, zones):
        records = bytearray()
        last_key = -1
        for zone in sorted(zones, key=lambda z:z['lo']):
            low, high = zone['lo'], zone['hi']
            if low <= last_key:
                raise ValueError('Overlapping key ranges inside one 2006LE element')
            lead, loop, address, root, fine = self.sample(zone)
            records.extend(bytes([0, root, fine & 255]))
            records.extend(lead.to_bytes(3,'big') + loop.to_bytes(3,'big'))
            records.extend(address.to_bytes(4,'big'))
            records.extend(bytes([0,low,255 if high == ZONE_MAX else high]))
            last_key = high
        if not records:
            raise ValueError('Missing 2006LE wave regions')
        if records[-1] != 255:
            # Terminator with no playable key. The element constrains its allowed key range.
            records.extend(records[-16:-2] + bytes([255,255]))
        bank = bytes(records)
        if bank not in self.wave_banks:
            slot = next(i for i in range(512,768) if not self.rows.get(WAVE_OFFSETS + i*4))
            address = self.append(bank)
            self.rows.set(WAVE_OFFSETS + slot*4,address - WAVE_TABLE)
            self.wave_banks[bank] = slot - 512
        return self.wave_banks[bank]

    def template(self, pc, element_index):
        offset = self.rows.bank_maps[0][0]*512 + pc*4
        entry, = unpack_from('<I', self.rows.programs, offset)
        start = VOICE_BASE + entry
        count = 2 if self.image[start+1] & 2 else 1
        pos = start + 2 + 78*min(count-1,element_index)
        return bytearray(self.image[pos:pos+78]), self.image[start]

    def voice(self, pc, elements):
        records = bytearray()
        for region in elements:
            header, zones = region['header'], region['zones']
            element, level = self.template(pc,header[0])
            low, high = min(z['lo'] for z in zones), max(z['hi'] for z in zones)
            (minimum, maximum), = {(z['min'],z['max']) for z in zones}
            # The audition bank inherits MU envelopes and filter treatment for the same program.
            # Root note and fine tuning are already accounted for in the wave records.
            element[0:5] = bytes([self.wave_bank(zones),low,high,minimum,maximum])
            element[13:15] = bytes([64,64])
            element[65] = min(14, round(header[7]*14/127))
            element[75:77] = bytes(2)
            records.extend(element)
        return bytes([level,3 if len(elements)==2 else 1])+records

    def melodic(self, region):
        lsb,pc,elements = region['lsb'],region['pc'],region['elements']
        if len(elements) <= 2:
            self.rows.add(lsb,pc,self.voice(pc,elements))
            return
        assert region['record']==86 and len(elements)==4
        low = self.rows.add(lsb,pc,self.voice(pc,elements[:2]))
        high = self.append(self.voice(pc,elements[2:]))
        split = min(z['min'] for e in elements[2:] for z in e['zones'])
        pack_into('<IIB',self.image,self.header+4,BASE+low,BASE+high,split)

    def drums(self, regions):
        kit_maps_address = self.rows.get(0x552c8) - BASE
        drum_voices_address = self.rows.get(0x552f4) - BASE
        ext_voices_address = self.rows.get(0x552f0) - BASE
        kit_tables = self.image[kit_maps_address:drum_voices_address]
        voice_table = self.image[drum_voices_address:ext_voices_address]
        extensions = self.image[ext_voices_address:self.rows.get(0x552d8)-BASE]
        assert len(kit_tables)%256==0
        for msb,pointer,slot in [(127,0x552cc,1),(120,0x552e8,3)]:
            native_address = self.rows.get(pointer) - BASE
            native = self.image[native_address:native_address+128]
            basic_address = self.rows.get(0x56dc4) - BASE + 8 + 128*slot
            base_kit = native[0]
            for region in (row for row in regions if row['msb']==msb):
                kit = len(kit_tables)//256
                assert kit<255
                keys = bytearray(b'\xff'*256)
                for zone in region['keys']:
                    key = zone['note']
                    template_offset, = unpack_from('<H',kit_tables,base_kit*256+key*2)
                    if template_offset==65535:
                        template_offset, = unpack_from('<H',kit_tables,base_kit*256+38*2)
                    drum = bytearray(voice_table[template_offset:template_offset+30])
                    if len(zone['waves']) == 1:
                        lead,loop,loop_address,root,_ = self.sample(zone,pitch_key=60)
                        drum[10] = root
                        drum[16:28] = b'\xff\xff'+lead.to_bytes(3,'big')+loop.to_bytes(3,'big')+loop_address.to_bytes(4,'big')
                    else:
                        # The GM2 SFX kit has two-layer keys. Use the native extended drum voice index.
                        assert len(zone['waves']) == 2
                        layers = [dict(header=[i,1,0,60,0,0,0,64],zones=[
                            dict(zone,waves=[wave],lo=0,hi=127,min=1,max=127)
                        ]) for i,wave in enumerate(zone['waves'])]
                        sound = self.append(self.voice(127,layers))
                        drum[10] = key
                        drum[16:30] = pack('<H',len(extensions)//4)+bytes(12)
                        extensions.extend(pack('<I',sound-VOICE_BASE))
                    pack_into('<H',keys,key*2,len(voice_table))
                    voice_table.extend(drum)
                kit_tables.extend(keys)
                native[region['pc']] = kit
                self.image[basic_address+region['pc']] = kit
            new_native = BASE+self.append(native)
            self.rows.set(pointer,new_native)
            self.rows.set(0x56dc8+4*slot,new_native)
        assert len(voice_table)<65535
        self.rows.set(0x552c8,BASE+self.append(kit_tables))
        self.rows.set(0x552f4,BASE+self.append(voice_table))
        self.rows.set(0x552f0,BASE+self.append(extensions))

    def convert(self):
        for row in self.regions:
            if not 'keys' in row:
                self.melodic(row)
        self.drums(self.regions)
        self.rows.finish()


def convert_bank(path):
    state = path.read_bytes()
    regions = json.loads(Path(__file__).with_name('panel-regions.json').read_bytes())
    selected = [{key:row[key] for key in ('msb','lsb','pc','name','record','source')} for row in regions]
    assert len({(r['msb'],r['lsb'],r['pc']) for r in selected}) == 65
    data = Path(__file__).with_name('panel-waves.bin').read_bytes()
    assert data[:4] == b'AWP1'
    samples = {}
    pos = 8
    for _ in range(unpack_from('<I',data,4)[0]):
        descriptor,lead,loop = unpack_from('<III',data,pos)
        pos += 12
        end = pos + 2*(lead+loop+2)
        samples[descriptor] = data[pos:end],lead,loop
        pos = end
    assert pos == len(data) and len(samples) == 414
    bank = PanelBank(state[:ORIGINAL_ROM_END], samples, regions)
    bank.convert()
    with path.open('wb') as output:
        output.write(bank.image[:ORIGINAL_ROM_END])
        output.write(state[ORIGINAL_ROM_END:])
        output.write(bank.image[ORIGINAL_ROM_END:])
    print(len(bank.wave_banks), 'wave banks,',len(bank.sample_addresses),'samples,',
          len(bank.image)-ORIGINAL_ROM_END,'bytes of AWM2 overlay')
    return selected
