#include "dsp/fx_slot.h"
#include <emscripten/emscripten.h>
using namespace smu2000::dsp;
static fx_slot slots[5];
static master_eq eq[17];
static float audio[256];
static int reg[128];
extern "C" {
EMSCRIPTEN_KEEPALIVE float* buffer(){return audio;}
EMSCRIPTEN_KEEPALIVE int* regs(){return reg;}
EMSCRIPTEN_KEEPALIVE void setup(){
 for(auto &s:slots){s.set_rate(44100);s.set_insertion(true);}
 for(auto &e:eq)e.set_rate(44100);
}
EMSCRIPTEN_KEEPALIVE int configure(int index,int type,int system){
 auto &s=slots[index];
 s.set_insertion(!system);
 auto d=xg::fx_find(type);
 if(!d||d->msb!=(type>>7)||d->lsb!=(type&127))return 0;
 int raw[32]={};
 for(int i=0;i<d->count && i<32;i++){
  auto &p=d->params[i];
  int addr=p.addr;
  if(index==4){
   // Variation parameters 1..10 use pairs, 11..16 use single bytes.
   if(addr>=0x30)addr=0x42+addr-0x30;
   else if(addr>=0x20)addr=0x70+addr-0x20;
   else addr=0x42+(addr-2)*2+1;
  }
  int v=reg[addr];
  if(p.size==2)v=v<0||reg[addr+1]<0?-1:v*128+reg[addr+1];
  if(v<0)v=!strcmp(p.label,"Dry/Wet")?127:(p.lo+p.hi)/2;
  if(system&&!strcmp(p.label,"Dry/Wet"))v=127;
  raw[i]=std::clamp(v,int(p.lo),int(p.hi));
 }
 s.set(type,raw,std::min(d->count,32));
 return int(s.current());
}
EMSCRIPTEN_KEEPALIVE void equalize(int index){
 int g[5],f[5],q[5];
 for(int i=0;i<5;i++){g[i]=reg[1+4*i];f[i]=reg[2+4*i];q[i]=reg[3+4*i];}
 eq[index].set_raw(g,f,q,reg[4],reg[20]);
}
EMSCRIPTEN_KEEPALIVE void process(int index){
 for(int i=0;i<256;i+=2){
  float l=audio[i],r=audio[i+1];
  if(index<5)slots[index].process(l,r,audio[i],audio[i+1]);
  else eq[index-5].process(l,r,audio[i],audio[i+1]);
 }
}
EMSCRIPTEN_KEEPALIVE void clear(int index){
 if(index<5)slots[index].reset();else eq[index-5].reset();
}
}
