#include "pvl_engine.h"
#include "pvl_float.h"
#include "pvl_render.h"
#include <string.h>
#include <stddef.h>


enum { BASE=0x10000000, STACK=0x70000000, ESP=4, EBP=5 };
typedef struct {
    uint32_t value;
    uint8_t kind, size, base, index, scale;
} Operand;
typedef struct { uint32_t pc; uint16_t op,a,b,c; } Operation;
typedef struct { uint32_t address, target; } TableEntry;
enum {
    OP_mov,OP_movsx,OP_movzx,OP_add,OP_sub,OP_inc,OP_dec,OP_push,OP_pop,
    OP_pushfd,OP_popfd,OP_call,OP_ret,OP_leave,OP_xor,OP_and,OP_or,OP_not,
    OP_test,OP_neg,OP_cmp,OP_imul,OP_cdq,OP_idiv,OP_sar,OP_shr,OP_shl,OP_lea,
    OP_jmp,OP_je,OP_jne,OP_jle,OP_jg,OP_jge,OP_jl,OP_ja,OP_js,OP_jb,OP_jae,
    OP_jbe,OP_sete,OP_adc,OP_sbb,OP_nop,OP_rep_stosd,OP_stosb,OP_hook,OP_unsupported,
    OP_fld,OP_fild,OP_fmul,OP_fsub,OP_fstp,OP_fxch,OP_fsubrp,OP_fistp,
    OP_movaps,OP_movss,OP_shufps,OP_xorps
};
#include "pvl_control.inc"
#define COUNT(a) (sizeof(a)/sizeof((a)[0]))
_Static_assert(COUNT(program) < 65536, "control table index exceeds 16 bits");
_Static_assert(sizeof(float)==4 && sizeof(double)==8, "requires binary32 and binary64");
_Static_assert(offsetof(PvlDspMonitor, velocity)==1372, "monitor ABI mismatch");

struct PvlEngine {
    uint8_t image[0x1aecdc], stack[65536];
    uint32_t fault, pc, budget, sp, warm;
    uint16_t targets[0x3ed00];
    PvlRender render;
};
static _Thread_local PvlEngine *engine;
typedef struct {
    double fp[8];
    unsigned top;
    uint32_t vec[8][4];
    uint32_t r[9], zero, negative, carry, overflow;
} Cpu;
static uint32_t mask(unsigned n) { return n==1 ? 255 : n==2 ? 65535 : UINT32_MAX; }
static int32_t sx(uint32_t v,unsigned n)
{
    return n==1 ? (int8_t)v : n==2 ? (int16_t)v : (int32_t)v;
}
static void fail(uint32_t pc) { if (!engine->fault) engine->fault=pc?pc:1; }
static uint8_t *memory(uint32_t addr,unsigned n)
{
    if (addr-BASE<=sizeof engine->image-n) return engine->image+(addr-BASE);
    if (addr-STACK<=sizeof engine->stack-n) return engine->stack+(addr-STACK);
    fail(engine->pc);
    return engine->stack;
}
static uint32_t get(uint32_t a,unsigned n)
{
    uint32_t result=0;
    memcpy(&result,memory(a,n),n);
    return result;
}
static void put(uint32_t a,unsigned n,uint32_t v) { memcpy(memory(a,n),&v,n); }
static uint32_t ea(Cpu *c,const Operand *o)
{
    return o->value+c->r[o->base]+c->r[o->index]*o->scale;
}
static uint32_t read_op(Cpu *c,const Operand *o)
{
    if (!o->kind) return o->value;
    if (o->kind==1) return (c->r[o->base]>>o->scale)&mask(o->size);
    return get(ea(c,o),o->size);
}
static void write_op(Cpu *c,const Operand *o,uint32_t x)
{
    if (o->kind==2) put(ea(c,o),o->size,x);
    else if (o->kind==1) {
        uint32_t m=mask(o->size)<<o->scale;
        c->r[o->base]=(c->r[o->base]&~m)|((x<<o->scale)&m);
    } else fail(engine->pc);
}
static void push(Cpu *c,uint32_t x) { c->r[ESP]-=4; put(c->r[ESP],4,x); }
static uint32_t pop(Cpu *c) { uint32_t a=c->r[ESP]; c->r[ESP]+=4; return get(a,4); }
static uint32_t invoke(uint32_t pc,unsigned count,uint32_t a,uint32_t b,uint32_t d);
static void apply(uint32_t v,uint32_t p,int32_t x) { pvl_set_dsp_parameter(&engine->render,v,p,x); }
static void setting(uint32_t p,int32_t x) { apply(get(get(BASE+0xe4200,4),4),p,x); }
static int32_t commit(uint32_t v,int32_t sel,uint32_t on)
{ return pvl_commit_voice(&engine->render,v,sel,on); }
static int32_t gate(uint32_t v,uint32_t sel,uint32_t on)
{ return pvl_set_voice_gate(&engine->render,v,sel,on); }
static int8_t controller(uint32_t p,uint32_t src) { return (int8_t)invoke(0x196710,2,p,src,0); }
static int16_t scale(uint32_t p,uint32_t src,int32_t value)
{ return (int16_t)invoke(0x196c10,3,p,src,(uint32_t)value); }
static int16_t compute(uint32_t cmd,int16_t m,int16_t c,int16_t l,int16_t off)
{ return pvl_compute_voice_control(&engine->render,apply,cmd,m,c,l,off); }
static void begin(void) { put(BASE+0xf1f64,4,1); }
static void end(void) { put(BASE+0xf1f64,4,0); }
static void hook(Cpu *c,uint32_t pc)
{
    const PvlRegisterHost reg={setting,commit};
    const PvlTimbreHost timbre={controller,scale,compute};
    uint32_t sp=c->r[ESP];
    uint8_t *voice=memory(get(BASE+0xe4200,4),PVL_VOICE_BYTES);
#define ARG(i) get(sp+4*(i),4)
    engine->sp=sp;
    switch(pc) {
    case 0x197620: pvl_update_voice_timbre(&engine->render,&timbre); break;
    case 0x1a8fd4: c->r[0]=pvl_set_dsp_parameter(&engine->render,ARG(1),ARG(2),ARG(3)); break;
    case 0x1a928c: c->r[0]=commit(ARG(1),ARG(2),ARG(3)); break;
    case 0x1a95b8: c->r[0]=gate(ARG(1),ARG(2),ARG(3)); break;
    case 0x19a350: pvl_write_dsp_register(&engine->render,&reg,ARG(1),ARG(2)); break;
    case 0x189b40: case 0x189bc0:
        pvl_load_model(voice,engine->image,pc==0x189b40?2:ARG(2)&255,ARG(1)&255); break;
    case 0x188bc0: case 0x188bf0:
        pvl_select_patch(voice,engine->image,pc==0x188bc0?2:ARG(2)&255,ARG(1)&255); break;
    case 0x195a10: c->r[0]=compute(ARG(1),ARG(2),ARG(3),ARG(4),ARG(5)); break;
    case 0x195730: begin(); break;
    case 0x1959a0: end(); break;
    default: break; /* lock, host FPU save/restore, callback generation */
    }
#undef ARG
}
static uint32_t switch_target(uint32_t address)
{
    size_t lo=0,hi=COUNT(switches);
    while (lo<hi) {
        size_t mid=(lo+hi)/2;
        if (switches[mid].address<address) lo=mid+1; else hi=mid;
    }
    if (lo==COUNT(switches) || switches[lo].address!=address) { fail(engine->pc); return 0; }
    return switches[lo].target;
}
static void floating(Cpu *c,unsigned op,const Operand *l,const Operand *r)
{
    #define FP(n) c->fp[(c->top+(n))&7]
    if (op>=OP_movaps) {
        void *dest=l->kind==1 ? (void*)c->vec[l->base] : (void*)memory(ea(c,l),16);
        if (op==OP_xorps) memset(dest,0,16);
        else if (op==OP_shufps) {
            for (int i=1;i<4;i++) c->vec[l->base][i]=c->vec[l->base][0];
        } else {
            unsigned bytes=op==OP_movss ? 4 : 16;
            void *src=r->kind==1 ? (void*)c->vec[r->base] : (void*)memory(ea(c,r),bytes);
            if (bytes==4) memset(dest,0,16);
            memmove(dest,src,bytes);
        }
        return;
    }
    double x=0;
    float y;
    if (l->kind==1) x=FP(l->base);
    else if (l->size==8) memcpy(&x,memory(ea(c,l),8),8);
    else { memcpy(&y,memory(ea(c,l),4),4); x=y; }
    switch(op) {
    case OP_fild: x=(int32_t)read_op(c,l); /* fall through */
    case OP_fld: --c->top; FP(0)=x; break;
    case OP_fmul:
        if (l->kind==1) FP(l->base)*=FP(0); else FP(0)*=x;
        break;
    case OP_fsub: FP(0)-=x; break;
    case OP_fsubrp: FP(l->base)=FP(0)-x; ++c->top; break;
    case OP_fxch: x=FP(r->base); FP(r->base)=FP(0); FP(0)=x; break;
    case OP_fistp: write_op(c,l,(uint32_t)(int32_t)FP(0)); ++c->top; break;
    case OP_fstp:
        if (l->size==8) memcpy(memory(ea(c,l),8),&FP(0),8);
        else { y=down(FP(0)); memcpy(memory(ea(c,l),4),&y,4); }
        ++c->top; break;
    }
    #undef FP
}

static uint32_t invoke(uint32_t pc,unsigned count,uint32_t a,uint32_t b,uint32_t d)
{
    Cpu cpu={0}, *c=&cpu;
    uint32_t saved=engine->sp, cursor=0;
    c->r[ESP]=saved;
    if (count>2) push(c,d);
    if (count>1) push(c,b);
    if (count) push(c,a);
    push(c,0);
    for (;;) {
        if (engine->fault) break;
        if (pc) {
            if (pc-0x172000>=COUNT(engine->targets) || !engine->targets[pc-0x172000]) {
                fail(pc); break;
            }
            cursor=engine->targets[pc-0x172000]-1;
            pc=0;
        }
        if (cursor>=COUNT(program) || !engine->budget--) { fail(engine->pc); break; }
        const Operation *ins=program+cursor++;
        engine->pc=ins->pc;
        const Operand *l=operands+ins->a,*r=operands+ins->b;
        uint32_t x=0,y=0,z=0,m=mask(l->size),sign=(m>>1)+1;
        unsigned op=ins->op;
        if (op>=OP_fld) { floating(c,op,l,r); continue; }
        if (op>=OP_jmp && op<=OP_jbe) {
            int lt=c->negative!=c->overflow;
            int take=op==OP_jmp || (op==OP_je && c->zero) || (op==OP_jne && !c->zero)
                || (op==OP_jle && (lt||c->zero)) || (op==OP_jg && !lt&&!c->zero)
                || (op==OP_jge && !lt) || (op==OP_jl && lt)
                || (op==OP_ja && !c->carry&&!c->zero) || (op==OP_js && c->negative)
                || (op==OP_jb && c->carry) || (op==OP_jae && !c->carry)
                || (op==OP_jbe && (c->carry||c->zero));
            if (take) pc=l->kind==2 ? switch_target(ea(c,l)-BASE) :
                         l->kind==1 ? read_op(c,l)-BASE : l->value;
            continue;
        }
        switch(op) {
        case OP_nop: continue;
        case OP_mov: case OP_movzx: write_op(c,l,read_op(c,r)); continue;
        case OP_movsx: write_op(c,l,sx(read_op(c,r),r->size)); continue;
        case OP_lea: write_op(c,l,ea(c,r)); continue;
        case OP_sete: write_op(c,l,c->zero); continue;
        case OP_push: push(c,read_op(c,l)); continue;
        case OP_pop: write_op(c,l,pop(c)); continue;
        case OP_pushfd: push(c,0); continue;
        case OP_popfd: pop(c); continue;
        case OP_leave: c->r[ESP]=c->r[EBP]; c->r[EBP]=pop(c); continue;
        case OP_call:
            pc=read_op(c,l)-(l->kind?BASE:0);
            push(c,program[cursor].pc);
            continue;
        case OP_hook: hook(c,ins->pc); /* fall through */
        case OP_ret:
            pc=pop(c);
            if (op==OP_ret) c->r[ESP]+=l->value;
            if (!pc) goto done;
            continue;
        case OP_cdq: c->r[2]=(uint32_t)((int32_t)c->r[0]>>31); continue;
        case OP_idiv: {
            int64_t dividend=(int64_t)(((uint64_t)c->r[2]<<32)|c->r[0]);
            int32_t divisor=sx(read_op(c,l),l->size);
            if (!divisor || (dividend==INT64_MIN && divisor==-1)) { fail(ins->pc); continue; }
            c->r[0]=(uint32_t)(dividend/divisor); c->r[2]=(uint32_t)(dividend%divisor);
            continue;
        }
        case OP_rep_stosd:
            while (c->r[1] && !engine->fault) {
                put(c->r[7],4,c->r[0]); c->r[7]+=4; --c->r[1];
            }
            continue;
        case OP_stosb: put(c->r[7]++,1,c->r[0]); continue;
        case OP_unsupported: fail(ins->pc); continue;
        }
        x=read_op(c,l); y=read_op(c,r)&m;
        switch(op) {
        case OP_not: write_op(c,l,~x); continue;
        case OP_neg: y=x; x=0; break;
        case OP_inc: case OP_dec: y=1; break;
        case OP_adc: case OP_sbb: y+=c->carry; break;
        default: break;
        }
        switch(op) {
        case OP_add: case OP_adc: case OP_inc:
            z=(x+y)&m;
            if (op!=OP_inc) c->carry=z<x;
            c->overflow=!!(~(x^y)&(x^z)&sign); break;
        case OP_cmp: case OP_sub: case OP_sbb: case OP_neg: case OP_dec:
            z=(x-y)&m;
            if (op!=OP_dec) c->carry=x<y;
            c->overflow=!!((x^y)&(x^z)&sign); break;
        default:
            c->overflow=c->carry=0;
            switch(op) {
            case OP_xor: z=x^y; break;
            case OP_and: case OP_test: z=x&y; break;
            case OP_or: z=x|y; break;
            case OP_imul: z=ins->c ? y*read_op(c,operands+ins->c) : x*y; break;
            case OP_sar: z=(uint32_t)(sx(x,l->size)>>(y&31)); break;
            case OP_shr: z=x>>(y&31); break;
            case OP_shl: z=x<<(y&31); break;
            default: fail(ins->pc);
            }
        }
        z&=m;
        c->zero=!z; c->negative=!!(z&sign);
        if (op!=OP_cmp && op!=OP_test) write_op(c,l,z);
    }
done:
    engine->sp=saved;
    return c->r[0];
}
static void syx_start(uint32_t s) { invoke(0x174fc0,1,s,0,0); }
static void syx_end(uint32_t s) { invoke(0x1751f0,1,s,0,0); }
static void syx_byte(uint32_t s,uint32_t v) { invoke(0x175b90,2,s,v,0); }
static void channel(uint32_t s,const uint8_t *p)
{ invoke(0x17ba40,2,s,BASE+(uint32_t)(p-engine->image),0); }
static void midi_byte(uint32_t s,uint32_t x)
{
    static const PvlMidiHost host={syx_start,syx_end,syx_byte,channel};
    pvl_receive_midi_byte(&engine->render,&host,s,(uint8_t)x);
}
static void update(void) { invoke(0x1963e0,0,0,0,0); }
static uint32_t process(void)
{
    const PvlControlHost h={begin,end,gate,update};
    return pvl_process_voices(&engine->render,&h);
}
static uint32_t active(int16_t **planes,uint32_t *mix,uint32_t frames,uint32_t budget)
{
    (void)budget;
    if (engine->fault) return 1;
    if (pvl_render_active(&engine->render,NULL,NULL,planes,mix,frames)) fail(0x1a7040);
    return engine->fault!=0;
}
static void noop(void) {}
static uint32_t ticks(void) { return 0; }
static void save(void *p,uint32_t n) { (void)p; (void)n; }
static void restore(const void *p) { (void)p; }
static void rate(uint32_t hz) { if (hz!=44100) fail(0x172d90); }
static uint32_t query(uint32_t v,uint32_t cmd) { (void)v; (void)cmd; return 0; }
static const PvlHost host={ticks,save,restore,noop,noop,process,save,restore,rate,active,query,midi_byte};
uint32_t pvl_engine_size(void) { return sizeof(PvlEngine); }
int pvl_init(PvlEngine *e,const uint8_t *initial,uint32_t size,const uint8_t *bank,uint32_t bytes)
{
    if (!e || !initial || size!=0x16d9c0 || !bank || bytes!=PVL_BANK_BYTES) return 0;
    memset(e,0,sizeof *e);
    memcpy(e->image,initial,size);
    init_lookups(e->image);
    e->render=(PvlRender){e->image,BASE,&host};
    e->sp=STACK+sizeof e->stack-64;
    for (unsigned i=0;i<COUNT(program);++i)
        e->targets[program[i].pc-0x172000]=(uint16_t)(i+1);
    return pvl_install_bank(e->image,sizeof e->image,bank,bytes);
}
static int enter(PvlEngine *e)
{
    if (!e || e->fault || engine) return 0;
    engine=e;
    e->budget=50000000;
    return 1;
}
static int finish(void)
{
    int ok=!engine->fault;
    engine=NULL;
    return ok;
}
int pvl_midi(PvlEngine *e,uint32_t packed)
{
    if (!enter(e)) return 0;
    pvl_send_short(&e->render,packed);
    return finish();
}
int pvl_sysex(PvlEngine *e,const uint8_t *p,uint32_t n)
{
    if (!p || !n || !enter(e)) return 0;
    pvl_send_sysex(&e->render,p,n);
    return finish();
}
int pvl_prepare(PvlEngine *e)
{
    if (!enter(e)) return 0;
    if (e->warm) return finish();
    e->warm=1;
    int16_t scratch[16384]={0};
    PvlDescriptor32 desc={0,512,0,0,0};
    pvl_service7(&e->render,&desc,scratch);
    return finish();
}
int pvl_audio(PvlEngine *e,int16_t *output,uint32_t frames)
{
    if (!output || !frames || frames>2048 || !enter(e)) return 0;
    for (unsigned i=0;i<4;i++) memset(output+4096*i,0,frames*2*sizeof(*output));
    for (unsigned offset=0;offset<frames && !e->fault;offset+=256) {
        uint32_t n=frames-offset;
        PvlDescriptor32 desc={0,n>256?256:n,0,0,0};
        pvl_service7(&e->render,&desc,output+2*offset);
    }
    return finish();
}
int pvl_program(PvlEngine *e,unsigned bank,unsigned program,const uint8_t *patch,uint32_t bytes)
{
    return e && !e->fault && pvl_set_program(e->image,sizeof e->image,bank,program,patch,bytes);
}
int pvl_user_patch(PvlEngine *e,unsigned slot,const uint8_t *patch,uint32_t bytes)
{
    return e && !e->fault && pvl_store_user(e->image+0x95ee0,slot,patch,bytes);
}
uint32_t pvl_fault(PvlEngine *e) { return e ? e->fault : UINT32_MAX; }
int pvl_snapshot(PvlEngine *e,unsigned v,PvlDspMonitor *out)
{ return e && pvl_monitor_dsp(e->image,sizeof e->image,v,out); }
