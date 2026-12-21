#include "pvl_engine.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static void *read_file(const char *name,size_t n)
{
    FILE *f=fopen(name,"rb");
    void *p=malloc(n);
    if(!f || !p || fread(p,1,n,f)!=n) exit(2);
    fclose(f); return p;
}
static PvlEngine *e;
static int16_t buf[16384],pcm[4][18688];
static unsigned pos;
static void check(int ok,int line)
{
    if(!ok) {fprintf(stderr,"fault %x line %d pos %u\n",pvl_fault(e),line,pos);exit(1);}
}
#define CHECK(x) check(x,__LINE__)
static void render(unsigned n)
{
    CHECK(pvl_audio(e,buf,n));
    for(int i=0;i<4;i++)memcpy(pcm[i]+pos,buf+4096*i,n*4);
    pos+=n*2;
}
int main(void)
{
    void *initial=read_file("init.dat",0x16d9c0), *bank=read_file("factory.pvl",396800);
    e=malloc(pvl_engine_size());
    for(unsigned i=0;i<2;i++){
        pos=0;
        CHECK(pvl_init(e,initial,0x16d9c0,bank,396800));
        CHECK(pvl_midi(e,0x2100b0));
        CHECK(pvl_midi(e,0x20b0));
        CHECK(pvl_midi(e,0xc0|(i<<8)));
        uint8_t syx[]={0xf0,0x7f,0x7f,4,1,0x7f,0x7f,0xf7};
        CHECK(pvl_sysex(e,syx,8));
        CHECK(pvl_prepare(e));
        render(256);
        CHECK(pvl_midi(e,0x663c90));
        render(2048);
        PvlDspMonitor mon;
        CHECK(pvl_snapshot(e,0,&mon));
        printf("%s %u %g\n",mon.voice.model,mon.voice.midi_note,mon.output);
        CHECK(pvl_midi(e,0x5000e0));render(1024);
        CHECK(pvl_midi(e,0x6002b0));CHECK(pvl_midi(e,0x140ab0));
        CHECK(pvl_midi(e,0x645bb0));CHECK(pvl_midi(e,0x645db0));CHECK(pvl_midi(e,0x645eb0));
        render(2048);CHECK(pvl_midi(e,0x3c80));render(2048);
        CHECK(pvl_midi(e,0x594390));render(1920);
        int16_t *ref=read_file(i?"blocks/1.pcm":"blocks/0.pcm",sizeof pcm);
        int diff=0;
        for(unsigned j=0;j<sizeof pcm/2;j++)if(ref[j]!=((int16_t*)pcm)[j]){
            if(diff++<4)printf("%u: %d != %d\n",j,ref[j],((int16_t*)pcm)[j]);
        }
        printf("%d differences\n",diff);
        free(ref);
        if(diff)return 1;
    }
    free(e);free(bank);free(initial);
}
