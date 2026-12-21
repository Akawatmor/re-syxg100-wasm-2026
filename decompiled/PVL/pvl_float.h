#ifndef PVL_FLOAT_H
#define PVL_FLOAT_H
#include <stdint.h>
#include <math.h>
typedef union { float v; uint32_t u; } PvlBits;
/* MXCSR 0xbf80 uses downward rounding and flushes tiny results to zero.
   Binary64 holds the exact product of two binary32 operands. */
static inline float down(double x)
{
    PvlBits t = {.v = (float)x};
    if (t.v > x) t.u += x < 0 ? 1u : UINT32_MAX;
    if ((t.u & 0x7f800000u) == 0) t.u &= 0x80000000u;
    return t.v;
}
static inline float add_down(float a, float b)
{
    double sum = (double)a + b;
    if (sum == 0 && (signbit(a) || signbit(b))) return -0.0f;
    /* Recover a lost negative addend when the exponents are far apart. */
    if ((sum == a && b < 0) || (sum == b && a < 0)) {
        PvlBits t = {.v = (float)sum};
        t.u += sum < 0 ? 1u : UINT32_MAX;
        return t.v;
    }
    return down(sum);
}

/* Only the legacy probe enters with MXCSR configured by the original driver. */
#ifdef PVL_NATIVE_MXCSR
static inline float dsp_add(float a, float b) { return a+b; }
static inline float dsp_sub(float a, float b) { return a-b; }
static inline float dsp_mul(float a, float b) { return a*b; }
#else
static inline float dsp_add(float a, float b) { return add_down(a,b); }
static inline float dsp_sub(float a, float b) { return add_down(a,-b); }
static inline float dsp_mul(float a, float b) { return down((double)a*b); }
#endif
#endif
