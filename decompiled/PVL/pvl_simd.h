#ifndef PVL_SIMD_H
#define PVL_SIMD_H
#include <wasm_simd128.h>
// Compute the exact product to determine which rounded lanes need one ULP
// toward negative infinity. Flush subnormal results only after correction.
static inline v128_t pvl_above(v128_t a, v128_t b, v128_t z) {
    v128_t exact = wasm_f64x2_mul(wasm_f64x2_promote_low_f32x4(a),
                                 wasm_f64x2_promote_low_f32x4(b));
    return wasm_f64x2_gt(wasm_f64x2_promote_low_f32x4(z),exact);
}
static inline v128_t pvl_high(v128_t a) {
    return wasm_i32x4_shuffle(a,a,2,3,2,3);
}
static inline v128_t pvl_mul4(v128_t a, v128_t b) {
    v128_t z = wasm_f32x4_mul(a,b);
    v128_t lo = pvl_above(a,b,z);
    v128_t hi = pvl_above(pvl_high(a),pvl_high(b),pvl_high(z));
    v128_t step = wasm_v128_or(wasm_i32x4_shr(z,31),wasm_i32x4_splat(1));
    z = wasm_i32x4_sub(z,wasm_v128_and(step,wasm_i32x4_shuffle(lo,hi,0,2,4,6)));
    v128_t tiny = wasm_i32x4_eq(wasm_v128_and(z,wasm_i32x4_splat(0x7f800000)),wasm_i32x4_splat(0));
    return wasm_v128_andnot(z,wasm_v128_and(tiny,wasm_i32x4_splat(0x7fffffff)));
}
#endif
