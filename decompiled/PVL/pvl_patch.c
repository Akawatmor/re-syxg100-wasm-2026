#include "pvl_patch.h"
#include <string.h>

enum { USER = 0x28e0, MODEL = 0x55f3, BANK0 = 0x129720, BANK1 = 0xf9018 };
_Static_assert(USER + PVL_USER_SLOTS * PVL_PATCH_BYTES <= 0x4d42, "overlaps parts");
_Static_assert(MODEL + PVL_MODEL_BYTES == 0x5b5e, "model layout");

int pvl_install_bank(uint8_t *image, uint32_t size, const uint8_t *bank, uint32_t bytes)
{
    if (!image || !bank || size < BANK0 + PVL_BANK_BYTES / 2 || bytes != PVL_BANK_BYTES)
        return 0;
    memcpy(image + BANK0, bank, bytes / 2);
    memcpy(image + BANK1, bank + bytes / 2, bytes / 2);
    return 1;
}

int pvl_set_program(uint8_t *image, uint32_t size, unsigned bank, unsigned program,
                    const uint8_t *patch, uint32_t bytes)
{
    if (!image || !patch || bytes != PVL_PATCH_BYTES || bank > 1 || program >= 128)
        return 0;
    const unsigned start = (bank ? BANK1 : BANK0) + PVL_PATCH_BYTES * program;
    if (size < start + PVL_PATCH_BYTES) return 0;
    memmove(image + start, patch, PVL_PATCH_BYTES);
    return 1;
}

int pvl_store_user(uint8_t *voice, unsigned slot, const uint8_t *patch, uint32_t bytes)
{
    if (!voice || !patch || slot >= PVL_USER_SLOTS || bytes != PVL_PATCH_BYTES)
        return 0;
    memmove(voice + USER + slot * PVL_PATCH_BYTES, patch, bytes);
    return 1;
}

/* +0x189b40 / +0x189bc0. Common parameters are handled separately. */
int pvl_load_model(uint8_t *voice, const uint8_t *image, unsigned bank, unsigned program)
{
    if (!voice || bank > 2 || program >= (bank == 2 ? PVL_USER_SLOTS : 128u)
        || (bank != 2 && !image))
        return 0;
    const uint8_t *source = bank == 2 ? voice + USER : image + (bank ? BANK1 : BANK0);
    memcpy(voice + MODEL, source + program * PVL_PATCH_BYTES + PVL_COMMON_BYTES,
           PVL_MODEL_BYTES);
    return 1;
}

/* +0x188bc0 / +0x188bf0. The 15-entry permutation at +0xe8138
   is the identity for this revision. Preserve the two reserved fields. */
int pvl_select_patch(uint8_t *voice, const uint8_t *image, unsigned bank, unsigned program)
{
    if (!voice || voice[0x5be1] >= 16 || !pvl_load_model(voice,image,bank,program))
        return 0;
    const uint8_t *source = bank == 2 ? voice + USER : image + (bank ? BANK1 : BANK0);
    const uint8_t *patch = source + program * PVL_PATCH_BYTES;
    memcpy(voice + 0x55e4, patch, 11);
    memcpy(voice + 0x55e4 + 13, patch + 13, 2);
    static const uint8_t defaults[4] = {60,64,60,64};
    memcpy(voice + 0x542b + 29 * voice[0x5be1], defaults, sizeof defaults);
    return 1;
}

static int16_t signed16(const uint8_t *p)
{
    return (int16_t)(p[0] | (uint16_t)p[1] << 8);
}

/* UI hints inferred from factory model names. Keep custom models unclassified. */
static uint8_t illustration(const char *name)
{
    static const struct { const char *key; uint8_t type; } hints[] = {
        {"flut",PVL_FLUTE},{"flt",PVL_FLUTE},{"picol",PVL_FLUTE},{"piccol",PVL_FLUTE},
        {"shaku",PVL_FLUTE},{"pan pipe",PVL_FLUTE},{"record",PVL_FLUTE},
        {"trump",PVL_TRUMPET},{"trmpt",PVL_TRUMPET},{"cornet",PVL_TRUMPET},
        {"shaketp",PVL_TRUMPET},{"flumpet",PVL_TRUMPET},{"flugl",PVL_TRUMPET},
        {"viol",PVL_STRING},{"vln",PVL_STRING},{"cello",PVL_STRING},{"bow",PVL_STRING},
        {"sordino",PVL_STRING},{"contrabass",PVL_STRING},{"sax",PVL_SAX},
        {"sopr",PVL_SAX},{"tenor",PVL_SAX},{"alto",PVL_SAX},{"oboe",PVL_REED},
        {"clari",PVL_REED},{"reed",PVL_REED},{"basoon",PVL_REED},{"horn",PVL_BRASS},
        {"tuba",PVL_BRASS},{"bone",PVL_BRASS},{"gtr",PVL_GUITAR},{"guit",PVL_GUITAR},
        {"bass",PVL_BASS},{"harp",PVL_HARMONICA},{"syn",PVL_SYNTH},{"lead",PVL_SYNTH},
        {"mad tube",PVL_SYNTH},{"wave",PVL_SYNTH},{"square",PVL_SYNTH}
    };
    char lower[11];
    for (unsigned i = 0; i < 11; ++i)
        lower[i] = name[i] >= 'A' && name[i] <= 'Z' ? name[i] + 32 : name[i];
    for (unsigned i = 0; i < sizeof hints / sizeof hints[0]; ++i)
        if (strstr(lower, hints[i].key))
            return hints[i].type;
    return PVL_UNKNOWN;
}

int pvl_monitor(const uint8_t *v, uint32_t size, PvlMonitor *out)
{
    if (!v || !out || size < PVL_VOICE_BYTES)
        return 0;
    memset(out, 0, sizeof *out);
    memcpy(out->model, v + MODEL, 10);
    for (int i = 9; i >= 0 && out->model[i] == ' '; --i)
        out->model[i] = 0;
    out->illustration = illustration(out->model);
    out->active = v[0x5d43] != 0xff;
    out->part = v[0x5be1];
    out->model_note = v[0x8e40];
    out->midi_note = v[0x9b4a];
    out->morph = (int8_t)v[0x9623];
    out->controller = (int8_t)v[0x9608];
    out->level = (int8_t)v[0x9609];
    out->offset = signed16(v + 0x62e2);
    out->control_result = signed16(v + 0x960c);
    out->attenuation = signed16(v + 0x963a);
    return 1;
}

static uint32_t word(const uint8_t *p)
{
    return p[0] | (uint32_t)p[1]<<8 | (uint32_t)p[2]<<16 | (uint32_t)p[3]<<24;
}

static float sample(const uint8_t *p)
{
    uint32_t bits = word(p);
    float x;
    memcpy(&x, &bits, sizeof x);
    return x;
}

int pvl_monitor_dsp(const uint8_t *image, uint32_t size, unsigned index, PvlDspMonitor *out)
{
    if (!image || !out || size < 0xe4208 || index >= 8 || index >= word(image+0xe4204))
        return 0;
    const uint8_t *v = image + 0x95ee0 + PVL_VOICE_BYTES * index;
    uint32_t id = word(v);
    if (id >= 8) return 0;
    const uint8_t *lane = image + 0x70 + (id/4)*0x4aae0 + 4*(id%4);
    pvl_monitor(v, PVL_VOICE_BYTES, &out->voice);
    out->velocity = v[0x9b48];
    out->breath = v[0x5c03];
    out->modulation = v[0x5c02];
    out->pressure = v[0x5c61];
    out->cc16 = v[0x5c11];
    out->cc17 = v[0x5c12];
    out->cc18 = v[0x5c13];
    out->cc19 = v[0x5c14];
    out->pitch_bend = (uint16_t)((v[0x5c63] << 7) | v[0x5c64]);
    out->bank_msb = out->bank_lsb = out->program = 0xff;
    if (out->voice.part < 16) {
        const uint8_t *part = v + 0x4d35 + 110 * out->voice.part;
        out->bank_msb = part[0];
        out->bank_lsb = part[1];
        out->program = part[2];
        if (!out->voice.illustration && part[0]==33 && part[1]<2) {
            const unsigned p=part[2];
            if (part[1]==0) {
                out->voice.illustration = p>=26 && p<=55 ? PVL_BASS :
                    p>=70 && p<=84 ? PVL_GUITAR : PVL_SYNTH;
            } else {
                out->voice.illustration = p>=16 && p<=31 ? PVL_BRASS :
                    p>=32 && p<=42 ? PVL_STRING : p>=43 && p<=58 ? PVL_FLUTE :
                    p>=65 && p<=88 ? PVL_SAX : p>=89 && p<=107 ? PVL_REED : PVL_SYNTH;
            }
        }
    }
    memcpy(out->patch,v+0x55e4,8);
    out->patch[8]=0;
    out->dsp_voice = id;
    out->body_input = sample(lane + 0x4aa10);
    out->filtered_body = sample(lane + 0x4aa20);
    out->output = sample(lane + 0x1720);
    for (unsigned i=0; i<166; ++i) {
        out->current[i] = sample(lane + 0xaa0 + 16*i);
        out->target[i] = sample(lane + 0x40 + 16*i);
    }
    return 1;
}

const char *pvl_illustration_path(unsigned illustration)
{
    static const char *const paths[] = {
        "M6 32H20L26 18L34 48L42 10L52 55L60 22L66 39L73 32H90",
        "M6 12H90V52H6ZM6 27H90M18 27V52M30 27V52M42 27V52M54 27V52M66 27V52M78 27V52M14 19H30M62 19H66M74 19H78",
        "M5 27H91V37H5ZM12 27V37M24 27V37M80 27V37M32 32h2m6 0h2m6 0h2m6 0h2m6 0h2m6 0h2M39 27v-6h6M55 27v-6h6M71 27v-6h6",
        "M5 25V35M5 30H61Q77 30 89 14V46Q77 34 61 34H27Q17 34 17 43T27 52H57Q69 52 69 41V35M32 20V44M42 20V44M52 20V44M28 20H36M38 20H46M48 20H56",
        "M51 23Q58 11 68 17Q77 23 68 30Q63 36 72 40Q83 44 76 54Q68 63 57 51L43 37Q32 27 41 20Q45 17 51 23ZM46 26L24 5L19 10L41 32M23 9L67 53M51 42L62 31M13 55L80 5",
        "M16 9H29Q39 9 41 18L52 47Q57 55 65 47L71 34L63 26L87 32L78 38L72 52Q59 67 45 54L33 21Q31 15 24 15H16ZM43 24L49 22M46 31L52 29M49 38L55 36",
        "M43 6H50L52 16V43L60 57H34L42 43V16ZM42 16H52M42 41H52M46 22H48M46 28H48M46 34H48",
        "M8 15H32C58 15 74 53 46 55C18 57 19 27 40 27C60 27 57 46 43 46C34 46 34 36 42 36H63L86 19V55L63 40H55M8 11V19",
        "M36 32Q39 22 30 20Q20 19 18 30Q3 32 7 46Q9 60 24 56Q36 54 34 46Q47 46 45 37L79 14L89 12L86 5L76 8ZM16 45L24 50M21 48L83 9M27 36a5 5 0 1 0 1 0",
        "M10 43Q9 26 24 31Q35 18 44 25L32 33L79 9L88 8L88 15L80 16L37 40Q43 54 29 55Q12 61 10 43ZM20 40L24 49M29 36L33 45M54 23L57 30M65 18L68 24",
        "M8 22L80 15L89 22V43L16 50L8 43ZM8 22L16 29L89 22M16 29V50M23 35V44M33 34V43M43 33V42M53 32V41M63 31V40M73 30V39M83 29V38"
    };
    return paths[illustration < sizeof paths / sizeof paths[0] ? illustration : 0];
}
