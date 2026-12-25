#include "pvl_render.h"
#include "pvl_float.h"
#ifdef __wasm_simd128__
#include "pvl_simd.h"
#endif

#include <string.h>

enum {
    RECONFIGURE_REQUEST = 0x095ec8,
    VOICE_UPDATE_ACTIVE = 0x095ecc,
    SAMPLE_RATE = 0x095ed0,
    INITIALIZED = 0x095ed4,
    VOICES_ENABLED = 0x095ed8,
    VOICE_TABLE = 0x095ee0,
    VOICE_BYTES = 0x9c64,
    NOTE_STATUS = 0x5d43,
    CURRENT_VOICE = 0x0e4200,
    VOICE_COUNT = 0x0e4204,
    CONTROL_PERIOD = 0x0e4208,
    CONTROL_REMAINING = 0x0e420c,
    CONTROL_PENDING = 0x0e4210,
    MIDI_HISTORY = 0x0e4218,
    MIDI_HISTORY_WRITE = 0x0e6218,
    CHANNEL_MESSAGE_LENGTHS = 0x0e6230,
    SYSTEM_MESSAGE_LENGTHS = 0x0e6238,
    VOICE_UPDATE_TICK = 0x0e6248,
    RECONFIGURE_ACTIVE = 0x0e624c,
    SEND_LOOKUP = 0x0e6258,
    LEFT_LOOKUP = 0x0e62d8,
    RIGHT_LOOKUP = 0x0e6358,
    MIX_LOOKUP_A = 0x0e63d8,
    MIX_LOOKUP_B = 0x0e63f8,
    RENDER_DEPTH = 0x0e67f8,
    PREVIOUS_TIMING = 0x0e67fc,
    TIMING_PER_FRAME = 0x0e6800,
    PREVIOUS_TIMING_PER_FRAME = 0x0e6804,
    MIX_TABLE = 0x15b034,
    DSP_GROUP_ADDRESS = 0x16d7b8,
    DSP_GROUPS = 0x70,
    DSP_GROUP_BYTES = 0x4aae0,
    PLANE_STRIDE = 0x2000
};

static uint32_t read_word(const PvlRender *pvl, uint32_t offset)
{
    const uint8_t *bytes = pvl->image + offset;
    return (uint32_t)bytes[0] | (uint32_t)bytes[1] << 8 |
           (uint32_t)bytes[2] << 16 | (uint32_t)bytes[3] << 24;
}

static void write_word(PvlRender *pvl, uint32_t offset, uint32_t value)
{
    uint8_t *bytes = pvl->image + offset;
    bytes[0] = (uint8_t)value;
    bytes[1] = (uint8_t)(value >> 8);
    bytes[2] = (uint8_t)(value >> 16);
    bytes[3] = (uint8_t)(value >> 24);
}

static uint16_t read_half(const uint8_t *address)
{
    return (uint16_t)(address[0] | (uint16_t)address[1] << 8);
}

static void write_half(uint8_t *address, uint16_t value)
{
    address[0] = (uint8_t)value;
    address[1] = (uint8_t)(value >> 8);
}

static uint8_t *select_voice(PvlRender *pvl, uint32_t index)
{
    uint32_t offset = VOICE_TABLE + VOICE_BYTES * index;
    write_word(pvl, CURRENT_VOICE, pvl->image_base + offset);
    return pvl->image + offset;
}

static uint8_t *selected_voice(PvlRender *pvl)
{
    return pvl->image + (read_word(pvl, CURRENT_VOICE) - pvl->image_base);
}

static uint32_t select_dsp_group(PvlRender *pvl, uint32_t voice)
{
    const uint32_t group = DSP_GROUPS + DSP_GROUP_BYTES * (voice / 4);
    write_word(pvl, DSP_GROUP_ADDRESS, pvl->image_base + group);
    return group;
}

/* The host holds the DSP state lock for the parameter and gate operations. */
int32_t pvl_commit_voice(PvlRender *pvl, uint32_t voice, int32_t selector,
                         uint32_t enabled) /* +0x1a928c */
{
    if (voice >= 8)
        return -1;
    const uint32_t group = select_dsp_group(pvl, voice);
    const uint32_t lane = voice % 4;
    const uint32_t value = enabled ? UINT32_MAX : 0;
    switch (selector) {
    case 1:
        write_word(pvl, group + 0x4aa50 + 4 * lane, value);
        break;
    case 2:
        write_word(pvl, group + 0x4aa60 + 4 * lane, value);
        write_word(pvl, group + 0x4aab0 + 8 * lane, value);
        write_word(pvl, group + 0x4aab4 + 8 * lane, value);
        break;
    case 3:
        write_word(pvl, group + 0x4aa70 + 4 * lane, value);
        break;
    default:
        return -1;
    }
    return 0;
}

static uint32_t write_mask_bit(PvlRender *pvl, uint32_t offset, uint32_t bit,
                              uint32_t enabled)
{
    const uint32_t mask = read_word(pvl, offset);
    const uint32_t next = enabled ? mask | bit : mask & ~bit;
    write_word(pvl, offset, next);
    return next;
}

int32_t pvl_set_voice_gate(PvlRender *pvl, uint32_t voice, uint32_t selector,
                           uint32_t enabled) /* +0x1a95b8 */
{
    if (voice >= 8)
        return -1;
    const uint32_t group = select_dsp_group(pvl, voice);
    const uint32_t lane = voice % 4;
    const uint32_t bit = 1u << lane;
    switch (selector) {
    case 1: {
        const uint32_t mask = write_mask_bit(pvl, group + 0x1700, bit, enabled);
        const uint32_t on = read_word(pvl, group + 0x1704);
        const uint32_t off = read_word(pvl, group + 0x1708);
        write_word(pvl, group + 0x16fc, (mask & on) | (~mask & off));
        break;
    }
    case 2:
        write_mask_bit(pvl, group + 0x4aad0, bit, enabled);
        write_mask_bit(pvl, group + 0x1714, bit, enabled);
        if (enabled) {
            write_word(pvl, group + 0x1720 + 4 * lane, read_word(pvl, 0x15b100));
            write_word(pvl, group + 0x1730 + 4 * lane, UINT32_MAX);
            write_mask_bit(pvl, group + 0x1710, bit, 0);
        }
        break;
    case 3:
        write_word(pvl, group + 0x1730 + 4 * lane, 0);
        write_word(pvl, group + 0x170c, 0x89d);
        write_mask_bit(pvl, group + 0x1710, bit, 0);
        break;
    }
    return 0;
}

static void store_dsp_parameter(PvlRender *pvl, uint32_t group, uint32_t lane,
                                uint32_t parameter, int32_t value) /* +0x1aeafc */
{
    const uint8_t mode = pvl->image[group + 0x16f0 + lane];
    switch (parameter) {
    case 0x23:
    case 0x24:
    case 0xa3:
        if (mode == 1)
            return;
        break;
    case 0x5c:
    case 0x8c:
    case 0x99:
        if (mode == 2)
            return;
        break;
    }

    const uint32_t coefficient = group + 16 * parameter + 4 * lane;
    const uint32_t extended = pvl->image[group + 0x1754 + parameter] & 0x80;
    float scale;
    memcpy(&scale, pvl->image + 0x16d910, sizeof(scale));
    const float scaled = (float)((long double)value * scale);
    memcpy(pvl->image + coefficient + (extended ? 0xaa0 : 0x40), &scaled, sizeof(scaled));
    if (extended && parameter >= 0x9b && parameter <= 0xa2)
        write_half(pvl->image + group + 0x16a0 + 8 * (parameter - 0x9b) + 2 * lane,
                   (uint16_t)value);
}

int32_t pvl_set_dsp_parameter(PvlRender *pvl, uint32_t voice, uint32_t parameter,
                              int32_t value) /* +0x1a8fd4 */
{
    if (voice >= 8 || parameter > 0xa5)
        return -1;
    const uint32_t group = select_dsp_group(pvl, voice);
    const uint32_t lane = voice % 4;
    const uint32_t bit = 1u << lane;
    if (parameter == 0x82) {
        write_mask_bit(pvl, group + 0x1704, bit, value != 0);
        const uint32_t mask = read_word(pvl, group + 0x1700);
        const uint32_t previous = read_word(pvl, group + 0x16fc);
        const uint32_t on = read_word(pvl, group + 0x1704);
        write_word(pvl, group + 0x16fc, (mask & on) | (~mask & previous));
    } else if (parameter == 0x66) {
        write_mask_bit(pvl, group + 0x1708, bit, value != 0);
        const uint32_t mask = read_word(pvl, group + 0x1700);
        const uint32_t previous = read_word(pvl, group + 0x16fc);
        const uint32_t off = read_word(pvl, group + 0x1708);
        write_word(pvl, group + 0x16fc, (mask & previous) | (~mask & off));
    }
    store_dsp_parameter(pvl, group, lane, parameter, value);
    return 0;
}

static int clamp_control(int value, int limit)
{
    if (value < 0)
        return 0;
    return value > limit ? limit : value;
}

static int interpolate_control(int low, int high, int morph)
{
    const int center = (low + high) >> 1;
    const int slope = (high - low) >> 1;
    return (int16_t)(64 * center + slope * morph);
}

static int16_t attenuation(const PvlRender *pvl, int index)
{
    if (index == 0)
        return 0x7fff;
    const int16_t fine = (int16_t)read_half(pvl->image + 0xe92c8 + 2 * (index & 0x3ff));
    return (int16_t)(fine >> ((index >> 10) & 31));
}

static void apply_voice_control(const PvlRender *pvl, const uint8_t *voice,
                                 void (*apply)(uint32_t, uint32_t, int32_t),
                                 uint32_t index, int16_t value)
{
    const uint32_t offset = (uint32_t)(voice - pvl->image);
    apply(read_word(pvl, offset), read_word(pvl, offset + 0x90bc + 4 * index), value);
}

int16_t pvl_compute_voice_control(PvlRender *pvl,
                                  void (*apply)(uint32_t, uint32_t, int32_t),
                                  uint32_t command, int16_t morph, int16_t controller,
                                  int16_t level, int16_t offset) /* recipe +0x195a50 */
{
    uint8_t *voice = selected_voice(pvl);
    const unsigned note = voice[0x8e40];
    switch (command) {
    case 0xc820e032: {
        const int value = interpolate_control(voice[0x6ee8 + note], voice[0x6f68 + note], morph);
        apply_voice_control(pvl, voice, apply, voice[0x900c], (int16_t)(clamp_control(value, 0x1fff) >> 1));
        break;
    }
    case 0xc45f100a: {
        const int pan = (voice[0x5762] & 0x3f) - (voice[0x5762] & 0x40);
        const int value = interpolate_control(voice[0x6fe8 + note], voice[0x7068 + note], morph);
        const int gain = clamp_control(value, 0x1fff) >> 4;
        apply_voice_control(pvl, voice, apply, voice[0x9011], (int16_t)((int16_t)(gain * ((pan + 65) >> 1)) >> 3));
        apply_voice_control(pvl, voice, apply, voice[0x9010], (int16_t)((int16_t)(gain * ((64 - pan) >> 1)) >> 3));
        break;
    }
    case 0x82020a3e: {
        const int value = interpolate_control(voice[0x70e8 + note], voice[0x7168 + note], morph);
        const int16_t adjustment = (int16_t)(4 * voice[0x5797] * (127 - controller));
        const int16_t index = (int16_t)((adjustment + 0x1fff - clamp_control(value, 0x1fff)) >> 1);
        const int16_t scaled = (int16_t)((level * attenuation(pvl, index)) >> 8);
        apply_voice_control(pvl, voice, apply, voice[0x900b], scaled);
        write_half(voice + 0x960c, (uint16_t)scaled);
        return scaled;
    }
    case 0x83bb4c58: {
        const int value = interpolate_control(voice[0x73e8 + note], voice[0x7468 + note], morph);
        const int16_t adjusted = (int16_t)(value - 4 * voice[0x5798] * (127 - controller));
        const int16_t scaled = attenuation(pvl, clamp_control(adjusted, 0x1fff) >> 1);
        apply_voice_control(pvl, voice, apply, voice[0x900d], scaled);
        break;
    }
    case 0xff0204e0: {
        const int low = (int16_t)read_half(voice + 0x71e8 + 2 * note);
        const int high = (int16_t)read_half(voice + 0x72e8 + 2 * note);
        const int center = (low + high) >> 1;
        const int16_t adjustment = (int16_t)(((high - low) >> 1) * morph);
        const int correction = (int16_t)read_half(voice + 0x8e3c);
        const int narrow = voice[0x57e7] != 0;
        int16_t index;
        if (voice[0x577d] == 1) {
            const int tuning = 0xffc - 85 * ((int)note - 69) - offset - correction;
            const int delta = (adjustment >> (narrow ? 4 : 2)) + center * (narrow ? 4 : 16);
            index = (int16_t)(tuning - delta);
        } else {
            const int16_t delta = (int16_t)((adjustment >> (narrow ? 3 : 1)) + center * (narrow ? 8 : 32));
            index = (int16_t)(0x1fff - clamp_control(offset + delta, 0x1fff) - correction);
        }
        const int16_t scaled = attenuation(pvl, clamp_control(index, 0x7fff));
        const uint16_t mode = read_half(voice + 0x8e4a);
        const uint32_t voice_offset = (uint32_t)(voice - pvl->image);
        const uint32_t reciprocal = scaled ? (uint32_t)(0x3fffffff / scaled) : 0x40000000;
        if (mode != 1)
            apply_voice_control(pvl, voice, apply, voice[0x900e], scaled);
        write_half(voice + 0x963a, (uint16_t)scaled);
        write_word(pvl, voice_offset + 0x8e4c, reciprocal);
        if (mode != 1) {
            write_word(pvl, voice_offset + 0x9634, (uint32_t)(int32_t)scaled);
            write_word(pvl, voice_offset + 0x9630, reciprocal);
        }
        voice[0x962c] = (uint8_t)mode;
        break;
    }
    }
    return 0;
}

static int16_t write_timbre_control(PvlRender *pvl, const PvlTimbreHost *control,
                                    uint8_t *voice, unsigned index, int16_t morph)
{
    return control->compute(read_word(pvl, 0xf2988 + 4 * index), morph,
                            (int8_t)voice[0x9608], (int8_t)voice[0x9609],
                            (int16_t)read_half(voice + 0x62e2));
}

void pvl_update_voice_timbre(PvlRender *pvl, const PvlTimbreHost *control) /* +0x197620 */
{
    const int8_t value = control->controller(0x17, 2);
    const int16_t shaped = control->scale_controller(5, 2, value);
    uint8_t *voice = selected_voice(pvl);
    const int16_t target = (int16_t)((int16_t)read_half(voice + 0x9600) +
                                    (int16_t)read_half(voice + 0x62cc) + shaped - 64);
    const int16_t morph = (int16_t)(clamp_control(target + 64, 127) - 64);
    if ((int8_t)voice[0x9623] != morph) {
        write_timbre_control(pvl, control, voice, 0, morph);
        write_word(pvl, (uint32_t)(voice - pvl->image) + 0xc, (uint32_t)(int32_t)morph);
        write_timbre_control(pvl, control, voice, 1, morph);
        write_half(voice + 0x960c, (uint16_t)write_timbre_control(pvl, control, voice, 2, morph));
        write_timbre_control(pvl, control, voice, 3, morph);
        write_timbre_control(pvl, control, voice, 4, morph);
        voice[0x9623] = (uint8_t)morph;
        return;
    }
    const int controller_changed = voice[0x961a] != voice[0x9608];
    if (controller_changed || voice[0x961b] != voice[0x9609])
        write_half(voice + 0x960c, (uint16_t)write_timbre_control(pvl, control, voice, 2, morph));
    if (controller_changed)
        write_timbre_control(pvl, control, voice, 3, morph);
    if (read_half(voice + 0x9624) != read_half(voice + 0x62e2) ||
        (int8_t)voice[0x962c] != (int16_t)read_half(voice + 0x8e4a))
        write_timbre_control(pvl, control, voice, 4, morph);
}

static void step_voice_byte(uint8_t *voice) /* +0x173820 */
{
    const uint8_t target = voice[0x89f2];
    const uint8_t previous = voice[0x8e50];
    if (!voice[0x5bd5] || target == previous)
        return;
    const int delta = (int8_t)(target - previous);
    const int step = delta >= 0 ? delta / 4 : (delta - 3) / 4;
    const uint8_t next = (uint8_t)(previous + (step ? step : 1));
    voice[0x8e50] = next;
    voice[0x5c63] = next;
    voice[0x5c64] = (uint8_t)((next & 0xbf) << 1);
}

static void step_voice_envelope(PvlRender *pvl, uint8_t *voice) /* +0x19ea50 */
{
    if (voice[0x5bd6] != 2)
        return;
    const uint32_t offset = (uint32_t)(voice - pvl->image);
    const uint32_t level = read_word(pvl, offset + 0x8e60);
    const int32_t delta = (int32_t)(read_word(pvl, offset + 0x8e54) - level);
    const int32_t phase = (int16_t)read_half(voice + 0x8e6a);
    const int32_t coefficient = (int16_t)read_half(voice + 0x8e58 + 2 * phase);
    const int32_t product = (int32_t)((uint32_t)coefficient * (uint32_t)delta);
    const unsigned shift = delta > 0 ? 14 : 16;
    const uint32_t next = level + (uint32_t)(product >> shift);
    write_word(pvl, offset + 0x8e60, next);
    if (phase == 0 || phase == 1) {
        const int16_t remaining = (int16_t)read_half(voice + 0x8e66);
        if (remaining > 0) {
            write_half(voice + 0x8e66, (uint16_t)(remaining - 1));
        } else {
            write_half(voice + 0x8e6a, (uint16_t)(phase + 1));
            write_half(voice + 0x8e66, (uint16_t)(2u * read_half(voice + 0x8e68)));
        }
    }
    const uint8_t high_byte = (uint8_t)(next >> 8);
    if (voice[0x8e64] != high_byte) {
        voice[0x8e64] = high_byte;
        voice[0x5c03] = high_byte;
    }
}

uint32_t pvl_process_voices(PvlRender *pvl, const PvlControlHost *control) /* +0x173750 */
{
    const PvlHost *host = pvl->host;
    host->lock_voices();
    write_word(pvl, VOICE_UPDATE_ACTIVE, 1);
    control->begin_batch();
    for (uint32_t i = 0; i < read_word(pvl, VOICE_COUNT); ++i) {
        const uint32_t tick = read_word(pvl, VOICE_UPDATE_TICK);
        uint8_t *voice = select_voice(pvl, i);
        control->set_voice_gate(read_word(pvl, VOICE_TABLE + VOICE_BYTES * i), 1,
                                voice[0x594f]);
        if (tick & 1)
            step_voice_envelope(pvl, voice);
        else
            step_voice_byte(voice);
        control->update_parameters();
    }
    control->end_batch();
    write_word(pvl, VOICE_UPDATE_TICK, read_word(pvl, VOICE_UPDATE_TICK) + 1);
    write_word(pvl, VOICE_UPDATE_ACTIVE, 0);
    host->unlock_voices();
    return read_word(pvl, RECONFIGURE_REQUEST);
}

void pvl_receive_midi_byte(PvlRender *pvl, const PvlMidiHost *host,
                           uint32_t stream, uint8_t byte) /* +0x174d90 */
{
    enum {
        SYSEX_ACTIVE = 0x999e,
        SYSEX_DISCARD = 0x99a2,
        DATA_COUNT = 0x998e,
        CHANNEL_STATUS = 0x9ade,
        CHANNEL_BUFFER = 0x9ad2,
        CHANNEL_DATA_LENGTHS = 0x0e6808
    };
    const uint16_t index = (uint16_t)stream;
    uint8_t *voice = selected_voice(pvl);
    if ((byte & 0x80) && byte != 0xf0 && byte != 0xf7) {
        if (voice[SYSEX_ACTIVE + index] == 1) {
            host->finish_sysex(stream);
            voice = selected_voice(pvl);
            voice[CHANNEL_STATUS + index] = 0xff;
        }
        if (byte >= 0xf1 && byte <= 0xf6) {
            voice[CHANNEL_STATUS + index] = 0xff;
            return;
        }
    }
    if (byte == 0xf0) {
        host->begin_sysex(stream);
        return;
    }
    if (voice[SYSEX_ACTIVE + index] == 1) {
        if (byte == 0xf7) {
            host->finish_sysex(stream);
            return;
        }
        uint8_t *count = voice + DATA_COUNT + 2 * index;
        write_half(count, (uint16_t)(read_half(count) + 1));
        if (!voice[SYSEX_DISCARD + index])
            host->receive_sysex_payload(stream, byte);
        return;
    }

    uint8_t *running_status = voice + CHANNEL_STATUS + index;
    uint8_t *count = voice + DATA_COUNT + 2 * index;
    uint8_t *message = voice + CHANNEL_BUFFER + 3 * index;
    if (byte & 0x80) {
        if (byte < 0xf0) {
            *running_status = byte;
            message[0] = byte;
            write_half(count, 1);
        }
    } else if (*running_status != 0xff) {
        const uint16_t position = read_half(count);
        message[position] = byte;
        const uint16_t next = (uint16_t)(position + 1);
        write_half(count, next);
        if (next == pvl->image[CHANNEL_DATA_LENGTHS + ((*running_status >> 4) & 7)]) {
            write_half(count, 1);
            host->apply_channel_message(stream, message);
        }
    }
}

void pvl_write_dsp_register(PvlRender *pvl, const PvlRegisterHost *host,
                            uint32_t address, uint16_t value) /* +0x19a350 */
{
    if ((address & 0x00ff0000) != 0x00400000)
        return;
    const uint8_t reg = (uint8_t)address;
    uint8_t *voice = selected_voice(pvl);
    if (reg == 6 && (value & 0xf000) == 0xa000) {
        const uint32_t count = (value >> 8) & 0x0f;
        const uint32_t first = value & 0xff;
        const uint8_t *settings = voice + 0x94bc;
        for (uint32_t i = 0; i < count; ++i) {
            voice = selected_voice(pvl);
            uint32_t parameter;
            memcpy(&parameter, voice + 0x90bc + 4 * (first + i), sizeof(parameter));
            int16_t setting = (int16_t)read_half(settings + 2 * i);
            host->apply_parameter(parameter, setting);
        }
    } else if (reg == 0x30 || reg == 0x32) {
        uint32_t id;
        memcpy(&id, voice, sizeof(id));
        host->commit(id, (int16_t)value, (reg - 0x30) >> 1);
    } else if (reg >= 0x40 && reg <= 0x7e) {
        write_half(voice + 0x94bc + ((reg - 0x40) & ~1u), value);
    }
}

static uint32_t collect_part_changes(PvlRender *pvl) /* +0x173060 */
{
    static const uint16_t cached_offsets[] = {0x90b6, 0x90b8, 0x90ba};
    const PvlHost *host = pvl->host;
    uint32_t changes = 0;
    host->lock_voices();
    uint8_t *voice = select_voice(pvl, 0);
    const uint8_t *part = voice + 0x4d35 + 110 * voice[0x5be1];
    const uint16_t values[] = {
        (uint16_t)((uint16_t)part[0] * 256 + part[1]),
        part[2],
        read_half(voice + 4)
    };
    for (unsigned i = 0; i < 3; ++i) {
        uint8_t *cached = voice + cached_offsets[i];
        if (read_half(cached) != values[i]) {
            write_half(cached, values[i]);
            changes |= (0x10000u << i) | values[i];
        }
    }
    host->unlock_voices();
    return changes;
}

static void forward_short(PvlRender *pvl, uint8_t *voice,
                          uint32_t message) /* +0x1731f0 */
{
    const uint8_t status = (uint8_t)message;
    uint8_t count;
    if (status >= 0xf0) {
        count = pvl->image[SYSTEM_MESSAGE_LENGTHS + (status & 0x0f)];
        voice[0x90b5] = 0;
    } else if (status >= 0x80) {
        count = pvl->image[CHANNEL_MESSAGE_LENGTHS + ((status >> 4) & 7)];
        voice[0x90b5] = status;
    } else {
        const uint8_t running = voice[0x90b5];
        if (!running)
            return;
        count = (uint8_t)(pvl->image[CHANNEL_MESSAGE_LENGTHS + ((running >> 4) & 7)] - 1);
    }
    if (count > 3)
        return;
    for (uint8_t i = 0; i < count; ++i) {
        pvl->host->receive_midi_byte(3, (uint8_t)message);
        message >>= 8;
    }
}

uint32_t pvl_send_short(PvlRender *pvl, uint32_t message) /* +0x172fc0 */
{
    if (!read_word(pvl, INITIALIZED))
        return 0;
    const uint32_t index = read_word(pvl, MIDI_HISTORY_WRITE);
    write_word(pvl, MIDI_HISTORY + 4 * index, message);
    write_word(pvl, MIDI_HISTORY_WRITE, (index + 1) & 0x7ff);

    uint32_t fp_state[35];
    const PvlHost *host = pvl->host;
    host->begin_reconfigure(fp_state, 0x400);
    host->lock_voices();
    for (uint32_t i = 0; i < read_word(pvl, VOICE_COUNT); ++i)
        forward_short(pvl, select_voice(pvl, i), message & 0x007f7fff);
    host->unlock_voices();
    host->end_reconfigure(fp_state);
    return collect_part_changes(pvl);
}

uint32_t pvl_send_sysex(PvlRender *pvl, const uint8_t *bytes,
                        uint32_t count) /* +0x173320 / +0x1733c0 */
{
    if (!read_word(pvl, INITIALIZED))
        return 0;
    uint32_t fp_state[35];
    const PvlHost *host = pvl->host;
    host->begin_reconfigure(fp_state, 0x400);
    host->lock_voices();
    for (uint32_t i = 0; i < read_word(pvl, VOICE_COUNT); ++i) {
        select_voice(pvl, i);
        for (uint32_t index = 0; index < count; ++index)
            host->receive_midi_byte(3, bytes[index]);
    }
    host->unlock_voices();
    host->end_reconfigure(fp_state);
    return collect_part_changes(pvl);
}

static uint32_t clear_planes(uint32_t result, int16_t *planes[PVL_PLANES],
                             uint32_t frames) /* +0x173e00 */
{
    for (unsigned i = 0; i < PVL_PLANES; ++i)
        memset(planes[i], 0, frames * sizeof(int16_t) * 2);
    return result;
}

static int has_active_voice(const PvlRender *pvl)
{
    if (read_word(pvl, VOICES_ENABLED) != 0) {
        uint32_t count = read_word(pvl, VOICE_COUNT);
        for (uint32_t i = 0; i < count; ++i) {
            if (pvl->image[VOICE_TABLE + VOICE_BYTES * i + NOTE_STATUS] != 0xff)
                return 1;
        }
    }
    return 0;
}

static uint8_t saturate_byte(unsigned value)
{
    return value > 255 ? 255 : (uint8_t)value;
}

static void mix_indices(const PvlRender *pvl, const uint8_t *voice,
                        uint8_t indices[5]) /* +0x173f70 */
{
    memset(indices, 0xff, 5);
    if (!read_word(pvl, INITIALIZED) || !read_word(pvl, VOICES_ENABLED) ||
        voice[NOTE_STATUS] == 0xff)
        return;

    const uint8_t part = voice[0x5be1];
    const uint8_t enabled = voice[0x5ba1];
    if (!enabled && part == voice[0x5ba2]) {
        indices[4] = 0;
        return;
    }

    const uint8_t *part_state = voice + 0x4d42 + 110 * part;
    const uint8_t pan = part_state[0] ? part_state[0] : 0x40;
    const uint8_t *send = pvl->image + SEND_LOOKUP;
    const unsigned level = enabled ? send[part_state[3]] : 0;
    indices[0] = saturate_byte(pvl->image[LEFT_LOOKUP + pan] + level);
    indices[1] = saturate_byte(pvl->image[RIGHT_LOOKUP + pan] + level);
    indices[2] = send[part_state[5]];
    indices[3] = send[part_state[4]];
    if (enabled)
        indices[4] = send[part_state[6]];
}

static void prepare_mix(PvlRender *pvl, uint32_t mix[PVL_MIX_WORDS])
{
    /* +0x173e90 computes five rows of eight coefficient slots. */
    pvl->host->lock_voices();
    for (uint32_t i = 0; i < read_word(pvl, VOICE_COUNT); ++i) {
        uint32_t voice_offset = VOICE_TABLE + VOICE_BYTES * i;
        uint8_t indices[5];
        write_word(pvl, CURRENT_VOICE, pvl->image_base + voice_offset);
        mix_indices(pvl, pvl->image + voice_offset, indices);
        for (unsigned row = 0; row < 5; ++row) {
            uint32_t table = row < 3 ? MIX_LOOKUP_A : MIX_LOOKUP_B;
            mix[8 * row + i] = read_word(pvl, table + 4 * indices[row]);
        }
    }
    pvl->host->unlock_voices();
    /* +0x1a9d88 copies all 40 words. Its return value is always zero. */
    for (unsigned i = 0; i < PVL_MIX_WORDS; ++i)
        write_word(pvl, MIX_TABLE + 4 * i, mix[i]);
}

static uint32_t render_blocks(PvlRender *pvl, int16_t *planes[PVL_PLANES],
                               uint32_t frames, uint32_t timing) /* +0x173a00 */
{
    const PvlHost *host = pvl->host;
    uint32_t start = host->ticks();
    if (!read_word(pvl, INITIALIZED))
        return clear_planes(UINT32_MAX, planes, frames);
    if ((int32_t)frames <= 0)
        return 0;

    const uint32_t depth = read_word(pvl, RENDER_DEPTH);
    if ((int32_t)depth > 0)
        return clear_planes(0, planes, frames);
    write_word(pvl, RENDER_DEPTH, depth + 1);

    const uint32_t previous_timing = read_word(pvl, PREVIOUS_TIMING);
    uint32_t timing_per_frame = read_word(pvl, TIMING_PER_FRAME);
    if (previous_timing) {
        timing = (timing + previous_timing) >> 1;
        timing_per_frame = (timing_per_frame +
                            read_word(pvl, PREVIOUS_TIMING_PER_FRAME)) >> 1;
        write_word(pvl, TIMING_PER_FRAME, timing_per_frame);
    }
    write_word(pvl, PREVIOUS_TIMING, timing);
    write_word(pvl, PREVIOUS_TIMING_PER_FRAME, timing_per_frame);

    uint32_t fp_state[34];
    uint32_t mix[PVL_MIX_WORDS] = {0};
    host->save_fp(fp_state, 0x400);
    prepare_mix(pvl, mix);
    uint32_t elapsed = host->ticks() - start;
    start = host->ticks();
    uint32_t budget = ((timing - timing_per_frame) * frames) / frames;
    uint32_t result = 1;

    const uint32_t total_frames = frames;
    while (frames) {
        if (read_word(pvl, CONTROL_PENDING))
            result = host->process_voices();

        uint32_t count = frames;
        const uint32_t requested = read_word(pvl, RECONFIGURE_REQUEST);
        uint32_t remaining = read_word(pvl, CONTROL_REMAINING);
        if ((frames << 10) >= remaining) {
            const uint32_t period = read_word(pvl, CONTROL_PERIOD);
            write_word(pvl, CONTROL_PENDING, 1);
            count = frames / (((frames << 10) - remaining) / period + 1);
            remaining += period;
        } else {
            write_word(pvl, CONTROL_PENDING, 0);
        }
        write_word(pvl, RECONFIGURE_ACTIVE, requested);
        write_word(pvl, CONTROL_REMAINING, remaining - (count << 10));

        if (requested) {
            uint32_t reconfigure_state[34];
            host->begin_reconfigure(reconfigure_state, 0x400);
            host->set_rate(read_word(pvl, SAMPLE_RATE));
            host->end_reconfigure(reconfigure_state);
            write_word(pvl, CONTROL_REMAINING, 0);
            planes[0][0] = 0;
            write_word(pvl, RECONFIGURE_ACTIVE, 0);
            if (read_word(pvl, CONTROL_PERIOD))
                break;
        }

        elapsed += host->ticks() - start;
        result = has_active_voice(pvl)
            ? host->render_active(planes, mix, count, budget)
            : clear_planes(0, planes, count); /* +0x174210 */
        if (result)
            break;
        start = host->ticks();
        frames -= count;
        for (unsigned i = 0; i < PVL_PLANES; ++i)
            planes[i] += 2 * count;
    }

    write_word(pvl, RENDER_DEPTH, 0);
    host->restore_fp(fp_state);
    elapsed += host->ticks() - start;
    write_word(pvl, TIMING_PER_FRAME, (uint32_t)((int32_t)elapsed / (int32_t)total_frames));
    return result;
}

uint32_t pvl_service7(PvlRender *pvl, PvlDescriptor32 *descriptor,
                      int16_t *pcm) /* +0x1722b0, previously dispatched by service 7 */
{
    uint32_t start = pvl->host->ticks();
    int16_t *planes[PVL_PLANES];
    for (unsigned i = 0; i < PVL_PLANES; ++i)
        planes[i] = pcm + i * (PLANE_STRIDE / sizeof(int16_t));

    render_blocks(pvl, planes, descriptor->frames, descriptor->timing);
    /* Only the 0x11 branch of +0x174300 is used by service 7. */
    uint32_t status = 1;
    if (has_active_voice(pvl))
        status = pvl->host->query(UINT32_MAX, 1) != 0;
    descriptor->timing = pvl->host->ticks() - start;
    descriptor->result = status ? 0 : pvl->host->query(UINT32_MAX, 6);
    return status;
}

void pvl_step_coefficients(uint8_t *state, const PvlCoefficientStep *first,
                           const PvlCoefficientStep *end) /* +0x1ac928 */
{
    for (; first < end; ++first) {
        float target[4], current[4], rate[4];
        uint32_t offset = first->coefficient_offset;
        memcpy(target, state + 0x40 + offset, sizeof(target));
        memcpy(current, state + 0xaa0 + offset, sizeof(current));
        memcpy(rate, state + 0x2380 + first->rate_offset, sizeof(rate));
        for (unsigned lane = 0; lane < 4; ++lane) {
            float delta = dsp_sub(target[lane], current[lane]);
            float step = dsp_mul(delta, rate[lane]);
            current[lane] = dsp_add(current[lane], step);
        }
        memcpy(state + 0xaa0 + offset, current, sizeof(current));
    }
}

static uint32_t rounded_down_word(float value)
{
    /* The native mixer runs CVTPS2PI with MXCSR set to round down. */
    if (!(value >= -0x1p31f && value < 0x1p31f))
        return 0x80000000u;
    int32_t whole = (int32_t)value;
    if (value < (float)whole)
        --whole;
    return (uint32_t)whole;
}

static int16_t saturate_sample(int32_t value)
{
    if (value > INT16_MAX)
        return INT16_MAX;
    if (value < INT16_MIN)
        return INT16_MIN;
    return (int16_t)value;
}

void pvl_mix_frame(const float signal[4], const float gains[5][4],
                   int16_t *planes[PVL_PLANES], uint32_t frame) /* +0x1a7745 */
{
    int16_t sums[5];
    for (unsigned output = 0; output < 5; ++output) {
        uint32_t bits = 0;
        for (unsigned lane = 0; lane < 4; ++lane)
            bits += rounded_down_word(dsp_mul(signal[lane], gains[output][lane]));
        int32_t sum;
        memcpy(&sum, &bits, sizeof(sum)); /* PADDD wraps before PACKSSDW. */
        sums[output] = saturate_sample(sum);
    }
    for (unsigned plane = 0; plane < PVL_PLANES; ++plane) {
        int16_t *samples = planes[plane] + 2 * frame;
        samples[0] = saturate_sample(samples[0] + sums[plane ? plane + 1 : 0]);
        samples[1] = saturate_sample(samples[1] + sums[plane + 1]);
    }
}

static float read_lane(const uint8_t *memory, uint32_t offset, unsigned lane)
{
    float value;
    memcpy(&value, memory + offset + 4 * lane, sizeof(value));
    return value;
}

static void write_lane(uint8_t *memory, uint32_t offset, unsigned lane, float value)
{
    memcpy(memory + offset + 4 * lane, &value, sizeof(value));
}

static float limit_lane(float value, float lower, float upper)
{
    /* SSE MINPS/MAXPS return the second operand for equal or unordered inputs. */
    value = value < upper ? value : upper;
    return value > lower ? value : lower;
}

void pvl_excitation_step(PvlRender *pvl, uint8_t *state,
                          float output[2][4]) /* +0x1aa714 */
{
    enum {
        DELAY_LINE = 0x227d0,
        CURSOR = 0x16d7bc,
        INDEX = 0x16d7c0,
        INTERPOLATION_PHASE = 0x16d7c4,
        INTERPOLATION_SCALE = 0x16d7d0,
        INTERPOLATION_MASK = 0x16d7e0
    };
    const uint8_t *image = pvl->image;
    uint32_t index = read_word(pvl, CURSOR) & 0x7ff;
    write_word(pvl, INDEX, index);

    for (unsigned lane = 0; lane < 4; ++lane) {
        const float lower = read_lane(image, 0x95a40, lane);
        const float upper = read_lane(image, 0x95a50, lane);
        const float filter_scale = read_lane(image, 0x95ab0, lane);
        const float delay = dsp_mul((dsp_mul(read_lane(state, 0xcf0, lane), read_lane(state, 0xf60, lane))), read_lane(image, INTERPOLATION_SCALE, lane));
        uint32_t rounded = rounded_down_word(delay);
        int32_t integer_delay;
        memcpy(&integer_delay, &rounded, sizeof(integer_delay));
        uint16_t phase = read_half(image + INTERPOLATION_PHASE + 2 * lane);
        uint16_t mask = read_half(image + INTERPOLATION_MASK + 2 * lane);
        uint32_t tap = (((uint16_t)saturate_sample(integer_delay) + phase) << 4) & mask;
        if ((lane & 1) == 0)
            tap &= 0x7ff0;
        const float first = read_lane(state, DELAY_LINE + tap, lane);
        const float next = read_lane(state, DELAY_LINE + tap + 16, lane);
        const float interpolated = dsp_add(dsp_mul((dsp_sub(delay, (float)integer_delay)), (dsp_sub(next, first))), first);

        const float delayed_input = dsp_mul(read_lane(state, 0x2a800, lane), read_lane(state, 0xbb0, lane));
        const float delayed_feedback = dsp_mul(read_lane(state, 0x2a7e0, lane), read_lane(state, 0x1000, lane));
        write_lane(state, 0x2a800, lane, read_lane(image, 0x95a10, lane));
        write_lane(state, 0x2a7e0, lane, read_lane(image, 0x959b0, lane));
        const float input_history = read_lane(state, 0x2a810, lane);
        float smoothed = dsp_add(dsp_mul((dsp_sub(delayed_input, input_history)), read_lane(state, 0xb80, lane)), input_history);
        write_lane(state, 0x2a810, lane, smoothed);
        float input = limit_lane(dsp_sub(delayed_input, smoothed), lower, upper);
        const float delay_history = read_lane(state, 0x2a7f0, lane);
        const float delay_difference = dsp_sub(interpolated, delay_history);
        smoothed = dsp_add(dsp_mul(delay_difference, read_lane(state, 0x11b0, lane)), delay_history);
        write_lane(state, 0x2a7f0, lane, smoothed);
        input = dsp_mul(limit_lane(dsp_mul((dsp_mul(input, read_lane(state, 0xb70, lane))), filter_scale),
                           lower, upper), read_lane(state, 0xb60, lane));
        float feedback = limit_lane(delay_difference, lower, upper);
        feedback = limit_lane(dsp_mul((dsp_mul(feedback, read_lane(state, 0xfe0, lane))), filter_scale),
                              lower, upper);

        const float line_input = dsp_mul(read_lane(image, 0x95a20, lane), read_lane(state, 0x1200, lane));
        write_lane(state, DELAY_LINE + index * 16, lane, line_input);
        if (!index)
            write_lane(state, DELAY_LINE + 0x8000, lane, line_input);
        const float blend = read_lane(state, 0x1060, lane);
        feedback = limit_lane(dsp_add(dsp_mul((dsp_mul(feedback, blend)), input), (dsp_sub(input, dsp_mul(input, blend)))),
                              lower, upper);
        const float excitation = limit_lane(dsp_add(delayed_feedback, feedback), lower, upper);
        write_lane(pvl->image, 0x95630, lane, excitation);

        const float first_history = read_lane(state, 0x2a820, lane);
        const float second_history = read_lane(state, 0x2a830, lane);
        float difference = dsp_sub(dsp_mul(excitation, read_lane(state, 0xf70, lane)), dsp_mul(first_history, read_lane(state, 0xff0, lane)));
        difference = limit_lane(dsp_sub(limit_lane(difference, lower, upper), second_history),
                                lower, upper);
        const float integration = read_lane(state, 0xf80, lane);
        const float first_next = limit_lane(dsp_add(dsp_mul(difference, integration), first_history),
                                            lower, upper);
        const float second_next = limit_lane(dsp_add(dsp_mul(first_next, integration), second_history),
                                             lower, upper);
        write_lane(state, 0x2a820, lane, first_next);
        write_lane(state, 0x2a830, lane, second_next);
        float filtered = dsp_add(dsp_mul(excitation, read_lane(state, 0xfa0, lane)), dsp_mul(second_history, read_lane(state, 0xfb0, lane)));
        filtered = dsp_add(filtered, dsp_add(dsp_mul(difference, read_lane(state, 0xfc0, lane)), dsp_mul(first_next, read_lane(state, 0xf90, lane))));
        filtered = dsp_add(filtered, dsp_mul(second_next, read_lane(state, 0xfd0, lane)));
        filtered = limit_lane(filtered, lower, upper);
        write_lane(pvl->image, 0x95640, lane, filtered);

        const float stage = dsp_mul(read_lane(state, 0x2a840, lane), read_lane(state, 0x1100, lane));
        output[0][lane] = stage;
        write_lane(state, 0x2a840, lane, filtered);
        const float stage_input = limit_lane(dsp_mul(stage, read_lane(state, 0x1440, lane)),
                                              lower, upper);
        const float stage_first = read_lane(state, 0x2a850, lane);
        const float stage_next = dsp_add(dsp_mul((dsp_sub(stage_input, stage_first)), read_lane(state, 0x1050, lane)), stage_first);
        write_lane(state, 0x2a850, lane, stage_next);
        const float stage_second = read_lane(state, 0x2a860, lane);
        const float stage_final = dsp_add(dsp_mul((dsp_sub(stage_next, stage_second)), read_lane(state, 0x10f0, lane)), stage_second);
        write_lane(state, 0x2a860, lane, stage_final);
        output[1][lane] = limit_lane(dsp_sub(stage_next, stage_final), lower, upper);
    }
}

static float sum_weighted_taps(const uint8_t *state, const float taps[4],
                               unsigned lane)
{
    float sum = dsp_mul(taps[0], read_lane(state, 0xab0, lane));
    for (unsigned tap = 1; tap < 4; ++tap)
        sum = dsp_add(sum, dsp_mul(taps[tap], read_lane(state, 0xab0 + 16 * tap, lane)));
    return sum;
}

static float step_body_delay(PvlRender *pvl, uint8_t *state, unsigned lane,
                             uint32_t index, float sample, float lower, float upper)
{
    const uint32_t first_line = 0x2a880;
    const uint32_t second_line = 0x3a8c0;
    const uint32_t stride = 0x4010;
    float first[4], second[4];
    for (unsigned tap = 0; tap < 4; ++tap) {
        uint32_t first_phase = read_half(state + 0x16a8 + 16 * tap + 2 * lane);
        uint32_t second_phase = read_half(state + 0x16a0 + 16 * tap + 2 * lane);
        uint32_t first_offset = ((index + first_phase) << 4) & 0x3ff0;
        uint32_t second_offset = ((index + second_phase) << 4) & 0x3ff0;
        float first_sample = read_lane(state, first_line + stride * tap + first_offset, lane);
        float second_sample = read_lane(state, second_line + stride * tap + second_offset, lane);
        uint32_t history_offset = 0x4a9d0 + 16 * tap;
        first[tap] = limit_lane(dsp_add(dsp_mul(first_sample, read_lane(state, 0xc50 + 16 * tap, lane)), dsp_mul(read_lane(state, history_offset, lane), read_lane(state, 0x1160 + 16 * tap, lane))), lower, upper);
        write_lane(state, history_offset, lane, first[tap]);
        second[tap] = dsp_mul(second_sample, read_lane(state, 0xc90 + 16 * tap, lane));
        write_lane(pvl->image, 0x956a0 + 16 * tap, lane, second[tap]);
    }

    const float scale = read_lane(pvl->image, 0x95a90, lane);
    const float first_sum = limit_lane(dsp_mul(sum_weighted_taps(state, first, lane), scale),
                                      lower, upper);
    const float previous = read_lane(state, 0x4a9c0, lane);
    const float carry = dsp_mul(previous, read_lane(state, 0xcd0, lane));
    const float forward = limit_lane(dsp_add(first_sum, dsp_mul(carry, read_lane(state, 0xbf0, lane))),
                                     lower, upper);
    const float backward = limit_lane(dsp_add(dsp_mul(sum_weighted_taps(state, second, lane), scale), dsp_mul(carry, read_lane(state, 0xbe0, lane))), lower, upper);
    const float output = limit_lane(dsp_add(dsp_mul(previous, read_lane(state, 0xce0, lane)), dsp_mul(first_sum, read_lane(state, 0x14d0, lane))), lower, upper);
    write_lane(state, 0x4a9c0, lane, sample);
    write_lane(pvl->image, 0x95660, lane, output);
    for (unsigned tap = 0; tap < 4; ++tap) {
        const float left = limit_lane(dsp_sub(backward, second[tap]), lower, upper);
        const float right = limit_lane(dsp_sub(forward, first[tap]), lower, upper);
        const uint32_t left_base = first_line + stride * tap;
        const uint32_t right_base = second_line + stride * tap;
        write_lane(state, left_base + index * 16, lane, left);
        write_lane(state, right_base + index * 16, lane, right);
        if (!index) {
            write_lane(state, left_base + 0x4000, lane, left);
            write_lane(state, right_base + 0x4000, lane, right);
        }
    }
    return output;
}

#ifdef __wasm_simd128__
/* FastTwoSum reconstructs the residual for each finite binary32 sum.
   Correct upward rounding by one ULP, including cancellation to -0. */
static inline v128_t filter_add(v128_t a,v128_t b)
{
    v128_t z=wasm_f32x4_add(a,b),zero=wasm_i32x4_splat(0);
    v128_t bigger=wasm_f32x4_gt(wasm_f32x4_abs(a),wasm_f32x4_abs(b));
    v128_t hi=wasm_v128_bitselect(a,b,bigger),lo=wasm_v128_bitselect(b,a,bigger);
    v128_t over=wasm_f32x4_gt(wasm_f32x4_sub(z,hi),lo);
    v128_t step=wasm_v128_or(wasm_i32x4_shr(z,31),wasm_i32x4_splat(1));
    v128_t sign=wasm_i32x4_splat(INT32_MIN);
    v128_t cancel=wasm_v128_and(wasm_f32x4_eq(z,zero),wasm_v128_or(a,b));
    z=wasm_i32x4_sub(z,wasm_v128_and(step,over));
    v128_t tiny=wasm_i32x4_eq(wasm_v128_and(z,wasm_i32x4_splat(0x7f800000)),zero);
    return wasm_v128_bitselect(wasm_v128_and(wasm_v128_or(z,cancel),sign),z,tiny);
}
#endif

void pvl_body_step(PvlRender *pvl, uint8_t *state, const float input[2][4],
                   float output[4]) /* +0x1aac58 */
{
    uint32_t delay_modes;
    memcpy(&delay_modes, state + 0x16f0, sizeof(delay_modes));
    const uint32_t index = read_word(pvl, 0x16d7bc) & 0x3ff;
    write_word(pvl, 0x16d7c0, index);
#ifdef __wasm_simd128__
    /* Independent lanes share a coefficient layout. Keep section order and
       both histories identical to the portable C recurrence below. */
    v128_t x=wasm_v128_load(input[1]);
    v128_t x1=wasm_v128_load(state+0x4a900),x2=wasm_v128_load(state+0x4a960);
    wasm_v128_store(state+0x4a900,x);
    wasm_v128_store(state+0x4a960,x1);
    for(unsigned section=0;section<5;++section){
        uint8_t *h=state+0x4a910+16*section,*c=state+0x1500+80*section;
        v128_t y1=wasm_v128_load(h),y2=wasm_v128_load(h+0x60);
        v128_t y=pvl_mul4(x,wasm_v128_load(c));
        y=filter_add(y,pvl_mul4(x1,wasm_v128_load(c+16)));
        y=filter_add(y,pvl_mul4(x2,wasm_v128_load(c+32)));
        y=filter_add(y,pvl_mul4(y1,wasm_v128_load(c+48)));
        y=filter_add(y,pvl_mul4(y2,wasm_v128_load(c+64)));
        x=pvl_mul4(y,wasm_v128_load(pvl->image+0x95ab0));
        v128_t upper4=wasm_v128_load(pvl->image+0x95a50),lower4=wasm_v128_load(pvl->image+0x95a40);
        x=wasm_v128_bitselect(x,upper4,wasm_f32x4_lt(x,upper4));
        x=wasm_v128_bitselect(x,lower4,wasm_f32x4_gt(x,lower4));
        wasm_v128_store(h,x);wasm_v128_store(h+0x60,y1);
        x1=y1;x2=y2;
    }
    float cascade[4];
    wasm_v128_store(cascade,x);
#endif
    for (unsigned lane = 0; lane < 4; ++lane) {
        const float lower = read_lane(pvl->image, 0x95a40, lane);
        const float upper = read_lane(pvl->image, 0x95a50, lane);
        const float filter_scale = read_lane(pvl->image, 0x95ab0, lane);
        write_lane(pvl->image, 0x95690, lane, input[0][lane]);

        /* Five cascaded second-order sections, with per-section clipping. */
#ifdef __wasm_simd128__
        float sample=cascade[lane];
#else
        float sample = input[1][lane];
        float input_previous = read_lane(state, 0x4a900, lane);
        float input_older = read_lane(state, 0x4a960, lane);
        write_lane(state, 0x4a900, lane, sample);
        write_lane(state, 0x4a960, lane, input_previous);
        for (unsigned section = 0; section < 5; ++section) {
            const uint32_t current = 0x4a910 + 16 * section;
            const uint32_t older = current + 0x60;
            const uint32_t coefficients = 0x1500 + 80 * section;
            const float previous = read_lane(state, current, lane);
            const float previous2 = read_lane(state, older, lane);
            float next = dsp_mul(sample, read_lane(state, coefficients, lane));
            next = dsp_add(next, dsp_mul(input_previous, read_lane(state, coefficients + 16, lane)));
            next = dsp_add(next, dsp_mul(input_older, read_lane(state, coefficients + 32, lane)));
            next = dsp_add(next, dsp_mul(previous, read_lane(state, coefficients + 48, lane)));
            next = dsp_add(next, dsp_mul(previous2, read_lane(state, coefficients + 64, lane)));
            sample = limit_lane(dsp_mul(next, filter_scale), lower, upper);
            write_lane(state, current, lane, sample);
            write_lane(state, older, lane, previous);
            input_previous = previous;
            input_older = previous2;
        }

#endif
        sample = limit_lane(dsp_mul(sample, filter_scale), lower, upper);
        sample = dsp_add(dsp_mul(sample, read_lane(state, 0xf50, lane)), dsp_mul(input[0][lane], read_lane(state, 0xb20, lane)));
        sample = limit_lane(dsp_mul(sample, read_lane(pvl->image, 0x95aa0, lane)), lower, upper);
        write_lane(pvl->image, 0x95670, lane, sample);
        float body = read_lane(state, 0x4aa10, lane);
        if (delay_modes & 0x02020202)
            body = step_body_delay(pvl, state, lane, index, sample, lower, upper);
        else
            write_lane(state, 0x4a9c0, lane, sample);

        const float history = read_lane(state, 0x4aa20, lane);
        const float filtered = dsp_add(dsp_mul((dsp_sub(body, history)), read_lane(pvl->image, 0x95680, lane)), history);
        write_lane(state, 0x4aa20, lane, filtered);
        output[lane] = dsp_mul(limit_lane(dsp_sub(body, filtered), lower, upper), read_lane(state, 0xaf0, lane));
        write_lane(pvl->image, 0x95650, lane, output[lane]);
        write_lane(state, 0x4aa10, lane, sample);
    }
}

static uint8_t *current_dsp(PvlRender *pvl)
{
    return pvl->image + (read_word(pvl, 0x16d7b8) - pvl->image_base);
}

static void select_lane_values(PvlRender *pvl, const uint8_t *state,
                               unsigned mode_offset, unsigned lane_values)
{
    for (unsigned lane = 0; lane < 4; ++lane) {
        const uint16_t mode = read_half(state + mode_offset + 2 * lane);
        const unsigned table = mode >= 2 && mode <= 6 ? mode - 1 : 0;
        const float value = read_lane(pvl->image, 0x959b0 + 16 * table, lane);
        write_lane(pvl->image, lane_values, lane, value);
    }
}

static void update_quiet_state(PvlRender *pvl, uint8_t *state,
                               const float signal[4])
{
    int quiet = 1;
    for (unsigned lane = 0; lane < 4; ++lane) {
        /* The sample pass compares against the two vectors at image +0x50. */
        const float lower = read_lane(pvl->image, 0x50, lane);
        const float upper = read_lane(pvl->image, 0x60, lane);
        uint32_t bits = (signal[lane] < lower || !(signal[lane] <= upper))
            ? UINT32_MAX : 0;
        float predicate;
        memcpy(&predicate, &bits, sizeof(predicate));
        if (predicate < read_lane(pvl->image, 0x95b20, lane) ||
            !(predicate <= read_lane(pvl->image, 0x95b30, lane)))
            quiet = 0;
    }
    uint32_t remaining;
    memcpy(&remaining, state + 0x170c, sizeof(remaining));
    if (quiet) {
        if ((int32_t)remaining > 0)
            --remaining;
        const uint32_t zero = 0;
        memcpy(state + 0x4aad0, &zero, sizeof(zero));
    } else {
        remaining = 0x89d;
    }
    memcpy(state + 0x170c, &remaining, sizeof(remaining));
}

static int step_body_coefficients(PvlRender *pvl)
{
    uint8_t *state = current_dsp(pvl);
    const uint32_t base = read_word(pvl, DSP_GROUP_ADDRESS);
    const uint32_t offset = (uint32_t)(state - pvl->image);
    uint32_t first = read_word(pvl, offset + 0x1d2c) - base;
    uint32_t last = read_word(pvl, offset + 0x1d30) - base;
    if (first < 0x17fc || last > 0x1d2c || first > last || (last-first)%8)
        return 0;
    for (; first < last; first += 8) {
        PvlCoefficientStep step;
        memcpy(&step, state + first, sizeof step);
        if (step.coefficient_offset > 0xa50 || step.rate_offset > 0x190) return 0;
        pvl_step_coefficients(state, &step, &step + 1);
    }
    return 1;
}

uint32_t pvl_render_samples(PvlRender *pvl, const PvlSampleHost *host,
                            int16_t *planes[PVL_PLANES], uint32_t first_frame,
                            const float gains[5][4], uint32_t count) /* +0x1a7530 */
{
    enum { CURSOR = 0x16d7bc, PHASE = 0x16d7c4, PHASE_STEP = 0x159fd0 };
    if ((int32_t)count <= 0)
        return count;
    float (*scratch)[2][4] = (float (*)[2][4])(pvl->image + 0x30);
    for (uint32_t i = 0; i < count; ++i) {
        if (host) host->prepare_frame();
        else if (read_word(pvl, 0x15a010) &&
                 !pvl_prepare_frame(pvl->image, pvl->image_base)) return UINT32_MAX;
        const uint8_t *state = current_dsp(pvl);
        select_lane_values(pvl, state, 0x4aa40, 0x95a10);
        select_lane_values(pvl, state, 0x4aa48, 0x95a20);
        if (host) host->excitation(scratch[i]);
        else pvl_excitation_step(pvl, current_dsp(pvl), scratch[i]);
        write_word(pvl, CURSOR, read_word(pvl, CURSOR) - 1);
#ifdef __wasm_simd128__
        const v128_t phase = wasm_v128_load64_zero(pvl->image + PHASE);
        const v128_t step = wasm_v128_load64_zero(pvl->image + PHASE_STEP);
        wasm_v128_store64_lane(pvl->image + PHASE, wasm_i16x8_sub(phase,step), 0);
#else
        for (unsigned lane = 0; lane < 4; ++lane) {
            uint8_t *phase = pvl->image + PHASE + 2 * lane;
            write_half(phase, (uint16_t)(read_half(phase) -
                                         read_half(pvl->image + PHASE_STEP + 2 * lane)));
        }
#endif
    }
    write_word(pvl, CURSOR, read_word(pvl, CURSOR) + count);
    for (uint32_t i = 0; i < count; ++i) {
        float signal[4], scaled[4];
        if (host) host->body(signal, (const float (*)[4])scratch[i]);
        else {
            if (!step_body_coefficients(pvl)) return UINT32_MAX;
            pvl_body_step(pvl, current_dsp(pvl), (const float (*)[4])scratch[i], signal);
        }
        uint8_t *state = current_dsp(pvl);
#ifdef __wasm_simd128__
        v128_t raw = wasm_v128_load(signal);
        v128_t active = wasm_v128_and(raw, wasm_v128_load(state + 0x1730));
        wasm_v128_store(scaled, pvl_mul4(active, wasm_v128_load(pvl->image + 0x95af0)));
        wasm_v128_store(state + 0x1720, raw);
#else
        for (unsigned lane = 0; lane < 4; ++lane) {
            uint32_t unmasked;
            memcpy(&unmasked, &signal[lane], sizeof(unmasked));
            uint32_t mask;
            memcpy(&mask, state + 0x1730 + 4 * lane, sizeof(mask));
            uint32_t masked = unmasked & mask;
            float active;
            memcpy(&active, &masked, sizeof(active));
            scaled[lane] = dsp_mul(active, read_lane(pvl->image, 0x95af0, lane));
            write_lane(state, 0x1720, lane, signal[lane]);
        }
#endif
        (host ? host->mix : pvl_mix_frame)(scaled, gains, planes, first_frame + i);
        update_quiet_state(pvl, state, signal);
        write_word(pvl, CURSOR, read_word(pvl, CURSOR) - 1);
    }
    return first_frame + count;
}

static uint32_t dsp_word(const uint8_t *state, uint32_t offset)
{
    uint32_t word;
    memcpy(&word, state + offset, sizeof(word));
    return word;
}

static void write_dsp_word(uint8_t *state, uint32_t offset, uint32_t value)
{
    memcpy(state + offset, &value, sizeof(value));
}

static int body_is_idle(const PvlRender *pvl, const uint8_t *state)
{
    if (!dsp_word(state, 0x1714) && !dsp_word(state, 0x16fc) &&
        !dsp_word(state, 0x170c)) {
        int quiet = 1;
        for (unsigned lane = 0; lane < 4; ++lane) {
            const float sample = read_lane(state, 0x4aa90, lane);
            if (sample < read_lane(pvl->image, 0x95b20, lane) ||
                !(sample <= read_lane(pvl->image, 0x95b30, lane)))
                quiet = 0;
        }
        if (quiet)
            return 1;
    }
    return dsp_word(state, 0x1710) == 0xf;
}

uint32_t pvl_render_active(PvlRender *pvl, const PvlSampleHost *host,
                           void (*advance_idle)(void),
                           int16_t *planes[PVL_PLANES],
                           const uint32_t mix[PVL_MIX_WORDS],
                           uint32_t frames) /* decoded +0x1a9dac, gate zero */
{
    enum {
        DSP_STATE = 0x16d7b8,
        DSP_CURSOR = 0x16d7bc,
        DSP_PHASE_LO = 0x16d7c4,
        DSP_PHASE_HI = 0x16d7c8,
        DSP_CLOCK = 0x16d7cc,
        DSP_GROUPS = 0x15a020,
        PENDING_COEFFICIENTS = 0x159fdc,
        DSP_STATE_LOCK = 0x15a018,
        DSP_STATE_STRIDE = 0x4aae0
    };
    const uint32_t cursor = read_word(pvl, DSP_CURSOR);
    const uint32_t phase_lo = read_word(pvl, DSP_PHASE_LO);
    const uint32_t phase_hi = read_word(pvl, DSP_PHASE_HI);
    const uint32_t groups = read_word(pvl, DSP_GROUPS);
    for (uint32_t group = 0; group < groups; ++group) {
        write_word(pvl, DSP_STATE_LOCK, read_word(pvl, DSP_STATE_LOCK) + 1);
        write_word(pvl, DSP_STATE, pvl->image_base + 0x70 + DSP_STATE_STRIDE * group);
        uint8_t *state = current_dsp(pvl);
        if (body_is_idle(pvl, state)) {
            int32_t hold = (int32_t)(dsp_word(state, 0x170c) - frames);
            write_dsp_word(state, 0x170c, hold > 0 ? (uint32_t)hold : 0);
            if (read_word(pvl, PENDING_COEFFICIENTS)) {
                for (uint32_t frame = 0; frame < frames; ++frame)
                    if (advance_idle) advance_idle();
                    else if (!pvl_advance_coefficients(pvl->image, pvl->image_base) ||
                             !step_body_coefficients(pvl)) goto invalid;
            }
        } else {
            write_dsp_word(state, 0x1714, 0);
            float gains[5][4];
            for (unsigned row = 0; row < 5; ++row) {
                for (unsigned lane = 0; lane < 4; ++lane) {
                    int32_t gain;
                    const uint32_t slot = 8 * row + 4 * group + lane;
                    memcpy(&gain, &mix[slot], sizeof(gain));
                    gains[row][lane] = dsp_mul((float)gain, read_lane(pvl->image, 0x95b00, lane));
                }
            }
            write_word(pvl, DSP_CURSOR, cursor);
            write_word(pvl, DSP_PHASE_LO, phase_lo);
            write_word(pvl, DSP_PHASE_HI, phase_hi);
            for (uint32_t frame = 0; frame < frames; ++frame)
                if (pvl_render_samples(pvl, host, planes, frame,
                                       (const float (*)[4])gains, 1) == UINT32_MAX)
                    goto invalid;
        }
        write_word(pvl, DSP_STATE_LOCK, read_word(pvl, DSP_STATE_LOCK) - 1);
    }
    write_word(pvl, DSP_CLOCK, read_word(pvl, DSP_CLOCK) + frames);
    return 0;
invalid:
    write_word(pvl, DSP_STATE_LOCK, read_word(pvl, DSP_STATE_LOCK) - 1);
    return 1;
}

int pvl_render_dsp(uint8_t *image, uint32_t size, uint32_t base,
                   int16_t *output, uint32_t frames)
{
    if (!image || !output || size < 0x1aecdc || !frames || frames > 2048) return 0;
    PvlRender pvl = {image, base, NULL};
    const uint32_t recipe = read_word(&pvl, 0x15a010);
    const uint32_t groups = read_word(&pvl, 0x15a020);
    if (!groups || groups > 2 || (recipe && recipe != base + 0x1acea4)) return 0;
    int16_t *planes[PVL_PLANES];
    uint32_t mix[PVL_MIX_WORDS];
    memcpy(mix, image + MIX_TABLE, sizeof mix);
    memset(output, 0, 8 * frames * sizeof *output);
    for (unsigned i = 0; i < PVL_PLANES; ++i) planes[i] = output + 2 * frames * i;
    return pvl_render_active(&pvl, NULL, NULL, planes, mix, frames) == 0;
}
