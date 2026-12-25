// Minimal SH7043A bridge. No synthesis or MIDI scheduling lives here.
#include "plg_dx_cpu.h"
using namespace smu2000::plg;
#ifdef __EMSCRIPTEN__
#define API extern "C"
#else
#define API extern "C" __declspec(dllexport)
#endif
using writer = void (*)(void*,unsigned,uint8_t);
struct host {
    void* context = nullptr;
    writer emit;
    dx_cpu cpu;
    host(const uint8_t* rom, writer w):emit(w),cpu(std::vector<uint8_t>(rom,rom+0x100000),{
        [](uint32_t,unsigned){return 0;},
        [this](uint64_t,uint32_t a,unsigned size,uint32_t v){
            if(context && size==8 && a>=0x400000 && a<0x400400)emit(context,a-0x400000,uint8_t(v));
        },
        [this](int port,uint8_t data){if(context && port==1)emit(context,1024,data);}
    }){}
};
API host* cpu_open(const uint8_t* rom,writer w) try {return new host(rom,w);}catch(...){return nullptr;}
API void cpu_close(host* h){delete h;}
API uint64_t cpu_cycles(host* h){return h->cpu.cycles();}
API void cpu_reset(host* h){h->cpu.reset();}
API int cpu_rx(host* h,int port,uint8_t data){return h->cpu.receive(port,data);}
API int cpu_run(host* h,uint64_t until,void* context){
    h->context=context;
    bool ok=false;
    try {ok=h->cpu.run_until(until);}catch(...){}
    h->context=nullptr;
    return ok;
}
