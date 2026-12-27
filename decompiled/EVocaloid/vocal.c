// SPDX-License-Identifier: GPL-3.0-only
#include "nsx.h"
#include "dsp_tables.h"
#define NSX_DESKTOP
#undef NSX_BANK_CAPACITY
#define NSX_BANK_CAPACITY 1048576u
#include "voice.c"
static uint8_t bank_data[NSX_BANK_CAPACITY], packet[NSX_LYRIC_BYTES];
static int16_t samples[128];
uint8_t *bank_ptr(void){return bank_data;}
uint8_t *packet_ptr(void){return packet;}
int16_t *audio_ptr(void){return samples;}
int boot(unsigned size){return size<=sizeof bank_data && nsx_init(bank_data,size);}
void render(unsigned n){if(n<=128)nsx_render(samples,n);}
unsigned current(void){return playing_syllable;}
