#ifndef SG_PORTABLE_H
#define SG_PORTABLE_H
#include <stdint.h>
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct SgPlayer SgPlayer;
/* One owner per instance. Pass only live, non-null handles. 44100 is recommended. */
SgPlayer *sg_create(uint32_t hz);
void sg_free(SgPlayer *player);
/* Status zero means success. MIDI status is the low byte, then data1, data2. */
uint32_t sg_midi(SgPlayer *player,uint32_t message);
uint8_t *sg_message(SgPlayer *player); /* 65536 writable bytes, including F0/F7 */
uint32_t sg_sysex(SgPlayer *player,size_t bytes);
uint32_t sg_set_rate(SgPlayer *player,uint32_t hz);
uint32_t sg_phoneme(const SgPlayer *player); /* selected SG sequence code, 0 when unavailable */
typedef struct {
    uint16_t tone[8], noise[8]; /* absolute peaks before lane gates, not Hz */
    uint16_t gain_l, gain_r, selected_code;
    uint16_t expression, modulation, bend14, volume; /* last MIDI values, bend center 8192 */
    uint16_t length;
    uint8_t sequence[128]; /* latest 5D 03 0p 00 payload, capped at 128 */
    uint16_t part; /* raw PhoneSEQ part nibble */
} SgMonitor;
void sg_meter_enable(SgPlayer *player, uint32_t enabled); /* peaks off by default */
/* Reads and clears peak accumulators only. Channel 0..15, NULL otherwise.
   Copy before the next call. Sequence and oscillator data are engine-wide. */
const SgMonitor *sg_monitor(SgPlayer *player, uint32_t channel);
uint32_t sg_route_mask(SgPlayer *player);
const uint8_t *sg_program_name(SgPlayer *player); /* reuses message buffer, NUL after 8 bytes */
uint32_t sg_audio(SgPlayer *player,size_t frames); /* 1..2048 */
/* Four successive interleaved stereo planes, each 2*frames int16_t, valid until next render. */
const int16_t *sg_output(const SgPlayer *player);
#ifdef __cplusplus
}
#endif
#endif
