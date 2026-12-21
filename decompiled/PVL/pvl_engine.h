#ifndef PVL_ENGINE_H
#define PVL_ENGINE_H
#include "pvl_patch.h"
#ifdef __cplusplus
extern "C" {
#endif
typedef struct PvlEngine PvlEngine;
enum { PVL_INITIAL_BYTES=0x16d9c0, PVL_MAX_FRAMES=2048, PVL_OUTPUT_SAMPLES=16384 };
/* Allocate pvl_engine_size() bytes with malloc or equivalent alignment.
   Use only the matched initial data and bank. One rendering thread per instance. */
uint32_t pvl_engine_size(void);
int pvl_init(PvlEngine *, const uint8_t *initial, uint32_t size,
             const uint8_t *bank, uint32_t bytes);
int pvl_midi(PvlEngine *, uint32_t packed);
int pvl_sysex(PvlEngine *, const uint8_t *data, uint32_t count);
int pvl_prepare(PvlEngine *);
/* Always provide PVL_OUTPUT_SAMPLES int16 values. Four stereo planes
   begin at offsets 0, 4096, 8192, 12288. 1..2048 frames at 44100 Hz. */
int pvl_audio(PvlEngine *, int16_t *planes, uint32_t frames);
/* Use a complete trusted 1550-byte patch. Reselect via MIDI afterwards. */
int pvl_program(PvlEngine *,unsigned bank,unsigned program,const uint8_t *patch,uint32_t bytes);
int pvl_user_patch(PvlEngine *,unsigned slot,const uint8_t *patch,uint32_t bytes);
uint32_t pvl_fault(PvlEngine *);
int pvl_snapshot(PvlEngine *, unsigned voice, PvlDspMonitor *);
#ifdef __cplusplus
}
#endif
#endif
