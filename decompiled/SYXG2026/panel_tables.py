"""Append voice records and XG program rows to the native AWM2 address space."""
from struct import unpack_from, pack_into

BASE = 0x10000000
ROM_END = 0x9700000
ORIGINAL_ROM_END = 0x5700000
VOICE_BASE = 0xc008e
PCM_BASE = 0x11c340
WAVE_OFFSETS = 0xf937e
WAVE_TABLE = 0xf9f82


def decode_pcm16(xgl_snapshot, descriptor):
    """Read a 2006LE PCM16 descriptor and return the unsigned AWM2 sample."""
    table_start = 0x1919c0
    pcm_start = table_start + 0xaef50
    offset = table_start + descriptor
    position, lead, loop = unpack_from('<III', xgl_snapshot, offset)
    if xgl_snapshot[offset + 17] != 3 or not loop:
        raise ValueError('Expected a looping 16-bit 2006LE waveform')
    source = pcm_start + 4 * position - 2 * lead
    size = 2 * (lead + loop + 2)
    if source < pcm_start or source + size > len(xgl_snapshot):
        raise ValueError('Waveform extends past the 2006LE PCM data')
    # Convert signed little-endian PCM to the unsigned representation used by AWM2.
    pcm = bytearray(xgl_snapshot[source:source + size])
    for i in range(0, size, 2):
        pcm[i] ^= 0x5a
        pcm[i + 1] ^= 0xda
    return pcm, lead, loop

class XgVoiceRows:
    def __init__(self, image, append):
        self.image = image
        self.append = append
        native_map, program_base = (self.get(p) - BASE for p in (0x552e4, 0x552ec))
        basic_map = self.get(0x56dc4) - BASE + 8 + 6*128
        assert (native_map, program_base) == (0xa458e, 0xa8a8e)
        self.bank_maps = [bytearray(image[m:m + 128]) for m in (native_map, basic_map)]
        self.programs = bytearray(image[program_base:VOICE_BASE])
        assert len(self.programs) % 512 == 0
        self.cloned_rows = {}

    def get(self, offset):
        return unpack_from('<I', self.image, offset)[0]

    def set(self, offset, value):
        pack_into('<I', self.image, offset, value)

    def add(self, lsb, pc, record):
        address = self.append(record)
        for bank_map_index, mapping in enumerate(self.bank_maps):
            key = bank_map_index, lsb
            if key not in self.cloned_rows:
                old_row = mapping[lsb]
                if old_row == 255:
                    old_row = mapping[0]
                start = 512 * old_row
                row = self.programs[start:start + 512]
                assert len(row) == 512
                new_row = len(self.programs) // 512
                assert new_row < 255
                self.programs.extend(row)
                mapping[lsb] = self.cloned_rows[key] = new_row
            pack_into('<I', self.programs, mapping[lsb]*512 + pc*4, address - VOICE_BASE)
        return address

    def finish(self):
        self.set(0x552ec, BASE + self.append(self.programs))
        self.set(0x552e4, BASE + self.append(self.bank_maps[0]))
        # MAP2 stores all eight basic maps together, with XG LSB in map slot six.
        old_map = self.get(0x56dc4) - BASE
        appendix = self.image[old_map:old_map + 8 + 9*128]
        assert appendix[:4] == b'MAP2'
        start = 8 + 6*128
        appendix[start:start + 128] = self.bank_maps[1]
        self.set(0x56dc4, BASE + self.append(appendix))
        self.set(0x56dc8 + 6*4, self.get(0x552e4))
