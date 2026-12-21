#ifndef PVL_FRAME_C_H
#define PVL_FRAME_C_H
#include <stdint.h>
#include <string.h>
#include <math.h>

enum { STACK_BASE = 0x70000000, IMAGE_SIZE = 0x1aecdc };
typedef union { float v[4]; uint32_t u[4]; } Vec;
typedef struct {
    uint8_t *image;
    uint32_t base, r[8];
    Vec x[8];
    uint64_t m[8];
    double fp[8];
    unsigned top, zero, error;
    uint8_t stack[512], invalid[16];
} Frame;

static uint8_t *address(Frame *f, uint32_t a, unsigned n)
{
    if (a - f->base <= IMAGE_SIZE - n) return f->image + (a - f->base);
    if (a - STACK_BASE <= sizeof f->stack - n) return f->stack + (a - STACK_BASE);
    f->error = 1;
    return f->invalid;
}
#define ACCESS(T) \
static inline T load_##T(Frame *f, uint32_t a) { T x; memcpy(&x,address(f,a,sizeof x),sizeof x); return x; } \
static inline void store_##T(Frame *f, uint32_t a, T x) { memcpy(address(f,a,sizeof x),&x,sizeof x); }
ACCESS(uint32_t)
ACCESS(int32_t)
ACCESS(uint64_t)
ACCESS(float)
ACCESS(double)
ACCESS(Vec)
#undef ACCESS
static void push(Frame *f, uint32_t x) { f->r[4] -= 4; store_uint32_t(f,f->r[4],x); }
static uint32_t pop(Frame *f) { f->r[4] += 4; return load_uint32_t(f,f->r[4]-4); }
#define ST(i) f.fp[(f.top+(i))&7]
#define SWAP(a,b) do { double tmp = (a); (a) = (b); (b) = tmp; } while (0)
static void pushFp(Frame *f, double x) { f->top = (f->top-1)&7; f->fp[f->top] = x; }
static double popFp(Frame *f) { double x = f->fp[f->top]; f->top = (f->top+1)&7; return x; }
static int32_t roundFpToInt(double x)
{
    double y = floor(x);
    if (x-y > .5 || (x-y == .5 && fmod(y,2) != 0)) y++;
    return y >= -0x1p31 && y < 0x1p31 ? (int32_t)y : INT32_MIN;
}

#include "pvl_float.h"
#define LANES(name,expr) static Vec vec_##name##_ps(Vec a, Vec b) { \
    Vec r; for (unsigned i=0;i<4;i++) { expr; } return r; }
LANES(add,r.v[i]=add_down(a.v[i],b.v[i]))
LANES(sub,r.v[i]=add_down(a.v[i],-b.v[i]))
#ifdef __wasm_simd128__
#include "pvl_simd.h"
static Vec vec_mul_ps(Vec a, Vec b) {
    Vec r;
    wasm_v128_store(r.v,pvl_mul4(wasm_v128_load(a.v),wasm_v128_load(b.v)));
    return r;
}
#else
LANES(mul,r.v[i]=down((double)a.v[i]*b.v[i]))
#endif
LANES(min,r.v[i]=a.v[i]<b.v[i]?a.v[i]:b.v[i])
LANES(max,r.v[i]=a.v[i]>b.v[i]?a.v[i]:b.v[i])
LANES(xor,r.u[i]=a.u[i]^b.u[i])
LANES(and,r.u[i]=a.u[i]&b.u[i])
LANES(andnot,r.u[i]=~a.u[i]&b.u[i])
LANES(or,r.u[i]=a.u[i]|b.u[i])
LANES(cmpnlt,r.u[i]=a.v[i]<b.v[i]?0:UINT32_MAX)
#undef LANES
static Vec vec_set_ss(float x) { return (Vec){.v={x}}; }
static Vec vec_shuffle_ps(Vec a, Vec b, unsigned n)
{
    return (Vec){.u={a.u[n&3],a.u[(n>>2)&3],b.u[(n>>4)&3],b.u[(n>>6)&3]}};
}
static Vec fromLowInts(Vec a, uint64_t x)
{
    a.v[0]=down((int32_t)x);
    a.v[1]=down((int32_t)(x>>32));
    return a;
}
static uint64_t toLowInts(Vec a)
{
    uint64_t r=0;
    for (unsigned i=0;i<2;i++) {
        float x=a.v[i];
        uint32_t y=x>=-0x1p31f && x<0x1p31f ? (uint32_t)(int32_t)floorf(x) : 0x80000000u;
        r |= (uint64_t)y << (32*i);
    }
    return r;
}
static uint64_t packSignedWords(uint64_t a, uint64_t b)
{
    uint64_t r=0;
    for (unsigned i=0;i<4;i++) {
        int32_t x=(int32_t)((i<2?a:b)>>(32*(i&1)));
        r |= (uint64_t)(uint16_t)(x>32767?32767:x< -32768?-32768:x)<<(16*i);
    }
    return r;
}
static uint64_t packedAdd(unsigned bits, uint64_t a, uint64_t b)
{
    uint64_t r=0, mask=(UINT64_C(1)<<bits)-1;
    for (unsigned i=0;i<64;i+=bits) r |= (((a>>i)+(b>>i))&mask)<<i;
    return r;
}
static uint64_t shiftWords(uint64_t a, unsigned n)
{
    return n>=16?0:(a<<n)&(UINT64_C(0x0001000100010001)*((0xffffu<<n)&0xffffu));
}
static void step(Frame *f, uint32_t s, uint32_t entry, uint32_t rates)
{
    uint32_t c=load_uint32_t(f,entry), r=load_uint32_t(f,entry+4);
    Vec prev=load_Vec(f,s+0xaa0+c), target=load_Vec(f,s+0x40+c);
    f->x[0]=vec_add_ps(vec_mul_ps(vec_sub_ps(target,prev),load_Vec(f,s+rates+r)),prev);
    store_Vec(f,s+0xaa0+c,f->x[0]);
    f->r[1]=r;
}
static void call(Frame *f, uint32_t target)
{
    uint32_t s=load_uint32_t(f,f->base+0x16d7b8);
    switch (target-f->base) {
    case 0x1ac988: {
        uint32_t end=load_uint32_t(f,s+0x1d2c);
        if (end>s+0x1d2c || s-f->base>IMAGE_SIZE-0x4aae0) { f->error=1; return; }
        for (uint32_t p=s+0x17fc;p<end;p+=8) step(f,s,p,0x2380);
        uint32_t p=load_uint32_t(f,s+0x226c);
        step(f,s,p,0x2520);
        p+=8;
        if (p>=load_uint32_t(f,s+0x2264)) p=s+0x1d34;
        store_uint32_t(f,s+0x226c,p);
        f->r[0]=s;
        f->r[2]=p;
        break;
    }
    case 0x1aa550: f->r[0]=load_uint32_t(f,s+0x16f0)&0x02020202; break;
    case 0x1aa564: f->r[0]=load_uint32_t(f,s+0x16f0)&0x01010101; break;
    default: f->error=1;
    }
}
int pvl_advance_coefficients(uint8_t *image, uint32_t base)
{
    Frame f = {.image = image, .base = base};
    call(&f,base+0x1ac988);
    return !f.error;
}
#endif
