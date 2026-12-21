#ifndef PVL_RENDER_H
#define PVL_RENDER_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum { PVL_PLANES = 4, PVL_MIX_WORDS = 40 };

/* Native callbacks retained by the translated paths. */
typedef struct {
    uint32_t (*ticks)(void);
    void (*save_fp)(void *state, uint32_t control);
    void (*restore_fp)(const void *state);
    void (*lock_voices)(void);
    void (*unlock_voices)(void);
    uint32_t (*process_voices)(void);
    void (*begin_reconfigure)(void *state, uint32_t control);
    void (*end_reconfigure)(const void *state);
    void (*set_rate)(uint32_t rate);
    uint32_t (*render_active)(int16_t *planes[PVL_PLANES], uint32_t *mix,
                              uint32_t frames, uint32_t budget);
    uint32_t (*query)(uint32_t voice, uint32_t command);
    void (*receive_midi_byte)(uint32_t stream, uint32_t value);
} PvlHost;

typedef struct {
    uint8_t *image;
    uint32_t image_base;
    const PvlHost *host;
} PvlRender;

typedef struct {
    uint32_t timing;
    uint32_t frames;
    uint32_t reserved_08;
    uint32_t pcm_address;
    uint32_t result;
} PvlDescriptor32;

typedef struct {
    void (*begin_sysex)(uint32_t stream);
    void (*finish_sysex)(uint32_t stream);
    void (*receive_sysex_payload)(uint32_t stream, uint32_t byte);
    void (*apply_channel_message)(uint32_t stream, const uint8_t *message);
} PvlMidiHost;

uint32_t pvl_service7(PvlRender *pvl, PvlDescriptor32 *descriptor,
                      int16_t *pcm);
uint32_t pvl_send_short(PvlRender *pvl, uint32_t message);
uint32_t pvl_send_sysex(PvlRender *pvl, const uint8_t *bytes, uint32_t count);
void pvl_receive_midi_byte(PvlRender *pvl, const PvlMidiHost *host,
                           uint32_t stream, uint8_t byte);

typedef struct {
    void (*apply_parameter)(uint32_t parameter, int32_t value);
    int32_t (*commit)(uint32_t voice, int32_t selector, uint32_t enabled);
} PvlRegisterHost;

void pvl_write_dsp_register(PvlRender *pvl, const PvlRegisterHost *host,
                            uint32_t address, uint16_t value);

typedef struct {
    void (*begin_batch)(void);
    void (*end_batch)(void);
    int32_t (*set_voice_gate)(uint32_t voice, uint32_t selector, uint32_t enabled);
    void (*update_parameters)(void);
} PvlControlHost;

uint32_t pvl_process_voices(PvlRender *pvl, const PvlControlHost *control);
int32_t pvl_commit_voice(PvlRender *pvl, uint32_t voice, int32_t selector,
                         uint32_t enabled);
int32_t pvl_set_voice_gate(PvlRender *pvl, uint32_t voice, uint32_t selector,
                           uint32_t enabled);
int32_t pvl_set_dsp_parameter(PvlRender *pvl, uint32_t voice, uint32_t parameter,
                              int32_t value);
int16_t pvl_compute_voice_control(PvlRender *pvl,
                                  void (*apply)(uint32_t voice, uint32_t parameter, int32_t value),
                                  uint32_t command, int16_t morph, int16_t controller,
                                  int16_t level, int16_t offset);

typedef struct {
    int8_t (*controller)(uint32_t parameter, uint32_t source);
    int16_t (*scale_controller)(uint32_t curve, uint32_t source, int32_t value);
    int16_t (*compute)(uint32_t command, int16_t morph, int16_t controller,
                       int16_t level, int16_t offset);
} PvlTimbreHost;

void pvl_update_voice_timbre(PvlRender *pvl, const PvlTimbreHost *control);

typedef struct {
    uint32_t coefficient_offset;
    uint32_t rate_offset;
} PvlCoefficientStep;

/* Advance an initialized DSP state, without MIDI or control ticks.
   Output is four contiguous stereo int16 planes, 8*frames samples. */
int pvl_render_dsp(uint8_t *image, uint32_t size, uint32_t base,
                   int16_t *output, uint32_t frames);
/* Requires a complete 0x1aecdc byte PVL image with relocated state. */
int pvl_prepare_frame(uint8_t *image, uint32_t base);
int pvl_advance_coefficients(uint8_t *image, uint32_t base);
void pvl_step_coefficients(uint8_t *state, const PvlCoefficientStep *first,
                           const PvlCoefficientStep *end);
void pvl_mix_frame(const float signal[4], const float gains[5][4],
                   int16_t *planes[PVL_PLANES], uint32_t frame);
void pvl_excitation_step(PvlRender *pvl, uint8_t *state, float output[2][4]);
void pvl_body_step(PvlRender *pvl, uint8_t *state, const float input[2][4],
                   float output[4]);

typedef struct {
    void (*prepare_frame)(void);
    void (*excitation)(float output[2][4]);
    void (*body)(float output[4], const float input[2][4]);
    void (*mix)(const float signal[4], const float gains[5][4],
                int16_t *planes[PVL_PLANES], uint32_t frame);
} PvlSampleHost;

uint32_t pvl_render_samples(PvlRender *pvl, const PvlSampleHost *host,
                            int16_t *planes[PVL_PLANES], uint32_t first_frame,
                            const float gains[5][4], uint32_t count);
uint32_t pvl_render_active(PvlRender *pvl, const PvlSampleHost *host,
                           void (*advance_idle)(void),
                           int16_t *planes[PVL_PLANES],
                           const uint32_t mix[PVL_MIX_WORDS], uint32_t frames);

#ifdef __cplusplus
}
#endif
#endif
