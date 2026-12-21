#ifndef PVL_PATCH_H
#define PVL_PATCH_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

enum {
    PVL_PATCH_BYTES = 1550, PVL_COMMON_BYTES = 163,
    PVL_MODEL_BYTES = PVL_PATCH_BYTES - PVL_COMMON_BYTES,
    PVL_BANK_BYTES = 256 * PVL_PATCH_BYTES, PVL_USER_SLOTS = 6,
    PVL_VOICE_BYTES = 0x9c64
};
enum PvlIllustration {
    PVL_UNKNOWN, PVL_SYNTH, PVL_FLUTE, PVL_TRUMPET, PVL_STRING,
    PVL_SAX, PVL_REED, PVL_BRASS, PVL_GUITAR, PVL_BASS, PVL_HARMONICA
};
typedef struct {
    char model[11];
    uint8_t illustration, active, part, model_note, midi_note;
    int8_t morph, controller, level;
    int16_t offset, control_result, attenuation;
} PvlMonitor;

typedef struct {
    PvlMonitor voice;
    uint32_t dsp_voice;
    float body_input, filtered_body, output;
    float current[166], target[166];
    uint8_t velocity, breath, modulation, pressure;
    uint8_t cc16, cc17, cc18, cc19;
    uint16_t pitch_bend;
    uint8_t bank_msb, bank_lsb, program;
    char patch[9];
} PvlDspMonitor;

/* Read after a render block. Each array index is the DSP parameter number.
   SVG path data uses viewBox="0 0 96 64", stroke, round joins and no fill. */
int pvl_monitor_dsp(const uint8_t *image, uint32_t size, unsigned index, PvlDspMonitor *out);
const char *pvl_illustration_path(unsigned illustration);

/* All voice pointers refer to one mutable PVL_VOICE_BYTES record.
   Call between audio blocks on the rendering thread. No borrowed output. */
int pvl_install_bank(uint8_t *image, uint32_t size, const uint8_t *bank, uint32_t bytes);
/* Override a program in a private engine image before selecting it via MIDI. */
int pvl_set_program(uint8_t *image, uint32_t size, unsigned bank, unsigned program,
                    const uint8_t *patch, uint32_t bytes);
int pvl_select_patch(uint8_t *voice, const uint8_t *image, unsigned bank, unsigned program);
int pvl_store_user(uint8_t *voice, unsigned slot, const uint8_t *patch, uint32_t bytes);
int pvl_load_model(uint8_t *voice, const uint8_t *image, unsigned bank, unsigned program);
int pvl_monitor(const uint8_t *voice, uint32_t size, PvlMonitor *out);
#ifdef __cplusplus
}
#endif
#endif
