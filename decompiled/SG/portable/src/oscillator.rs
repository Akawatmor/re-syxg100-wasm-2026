//! Four-lane fixed point synthesis, ported from sg_oscillator.c.
use super::{Engine, B};
fn high(a: i16, b: i16) -> i16 {
    ((a as i32 * b as i32) >> 16) as i16
}
fn word(x: u64, i: usize) -> u16 {
    (x >> (16 * i)) as u16
}
fn set(x: &mut u64, i: usize, v: u16) {
    *x = (*x & !(65535u64 << (16 * i))) | ((v as u64) << (16 * i));
}
impl Engine {
    // Kernel results before the per-lane gates and final mixer. The two
    // banks start nine 0xac-byte records apart (dispatch at 0x14500a).
    #[inline]
    fn meter(&mut self, first: u32, kind: usize) {
        if !self.monitor { return; }
        let index = first.wrapping_sub(self.m4(B + 0x1210c8) + 0x18) / 0xac;
        let base = kind + match index { 0 => 0, 4 => 4, 9 => 0, 13 => 4, _ => return };
        for i in 0..4 {
            let sample = self.m2(B + 0x121454 + 2 * i as u32) as i16;
            self.peaks[base + i] = self.peaks[base + i].max(sample.unsigned_abs());
        }
    }
    fn group(&self, lane: u32) -> u32 {
        let state = self.m4(B + 0x1210c8);
        let index = (lane - state - 0x18) / 0xac;
        state + 0xc30 + 0xc0 * self.m4(B + 0x1215d4 + index * 4)
    }
    fn wave(&self, p: u32, phase: u16) -> i16 {
        self.m2(self.m4(p) + 4 * (phase as u32 >> 6)) as i16
    }
    fn attenuation(&self, x: i16, att: i16) -> u32 {
        let gain = self.m2(B + 0x102eb4 + 8 * (att as u16 as u32 >> 6)) as i16;
        (high(x, gain) << 3) as u16 as u32
    }
    #[cfg(target_feature="simd128")]
    pub(super) fn sg_145488(&mut self) {
        use core::arch::wasm32::*;
        self.pop();
        let first=self.m4(self.r[4]);
        let g=self.group(first);
        let load=|e:&Engine,addr|u64x2(e.m8(addr),0);
        let mul_hi=|a,b|{
            let v=i32x4_shr(i32x4_extmul_low_i16x8(a,b),16);
            i16x8_narrow_i32x4(v,v)
        };
        let split=u64x2(self.lanes[4],0);
        let step=load(self,g+0x40);
        let mut sum=i16x8_splat(0);
        for k in 0..2 {
            let phase=self.lanes[k];
            let wave=self.lanes[k+2];
            let gather=|offset:u32,phases| {
                let read=|i:usize|self.wave(first+i as u32*0xac+offset,word(phases,i));
                i16x8(read(0),read(1),read(2),read(3),0,0,0,0)
            };
            sum=i16x8_add_sat(sum,mul_hi(gather(0x27,phase),gather(0x23,wave)));
            let threshold=v128_xor(split,u16x8_splat((k as u16)<<15));
            let reset=i16x8_eq(u16x8_add_sat(threshold,step),i16x8_splat(-1));
            let next=u16x8_add_sat(u64x2(phase,0),load(self,g+0x38));
            let w=i16x8_add(u64x2(wave,0),load(self,g+0x30));
            self.lanes[k]=u64x2_extract_lane::<0>(v128_andnot(next,reset));
            self.lanes[k+2]=u64x2_extract_lane::<0>(v128_andnot(w,reset));
        }
        self.lanes[4]=u64x2_extract_lane::<0>(i16x8_add(split,step));
        let att=self.m2(B+0x12166c) as u16;
        let gain=i16x8_splat(self.m2(B+0x102eb4+8*(att as u32>>6)) as i16);
        let output=i16x8_shl(mul_hi(mul_hi(sum,load(self,g+0x28)),gain),3);
        let env=i16x8_add_sat(load(self,B+0x12166c),load(self,B+0x121664));
        self.w8(B+0x121454,u64x2_extract_lane::<0>(output));
        self.w8(B+0x12166c,u64x2_extract_lane::<0>(env));
        self.meter(first, 0);
    }
    #[cfg(not(target_feature="simd128"))]
    pub(super) fn sg_145488(&mut self) {
        self.pop();
        let first = self.m4(self.r[4]);
        let g = self.group(first);
        let att = self.m2(B + 0x12166c) as i16;
        for i in 0..4 {
            let j = i as u32 * 2;
            let lane = first + i as u32 * 0xac;
            let split = word(self.lanes[4], i);
            let step = self.m2(g + 0x40 + j) as u16;
            let mut sum = 0i16;
            for k in 0..2 {
                let phase = word(self.lanes[k], i);
                let wave = word(self.lanes[k + 2], i);
                sum = sum.saturating_add(high(
                    self.wave(lane + 0x27, phase),
                    self.wave(lane + 0x23, wave),
                ));
                let reset = (split ^ ((k as u16) << 15)).saturating_add(step) == 65535;
                let next = if reset {
                    0
                } else {
                    phase.saturating_add(self.m2(g + 0x38 + j) as u16)
                };
                let w = if reset {
                    0
                } else {
                    wave.wrapping_add(self.m2(g + 0x30 + j) as u16)
                };
                set(&mut self.lanes[k], i, next);
                set(&mut self.lanes[k + 2], i, w);
            }
            set(&mut self.lanes[4], i, split.wrapping_add(step));
            self.w2(
                B + 0x121454 + j,
                self.attenuation(high(sum, self.m2(g + 0x28 + j) as i16), att),
            );
            self.w2(
                B + 0x12166c + j,
                (self.m2(B + 0x12166c + j) as i16).saturating_add(self.m2(B + 0x121664 + j) as i16)
                    as u32,
            );
        }
        self.meter(first, 0);
    }
    pub(super) fn sg_145993(&mut self) {
        self.pop();
        let first = self.m4(self.r[4]);
        let g = self.group(first);
        let rng = self
            .m4(first + 0x7d)
            .wrapping_mul(113515245)
            .wrapping_add(12345);
        self.w4(first + 0x7d, rng);
        #[cfg(target_feature="simd128")]
        let noise = {
            use core::arch::wasm32::*;
            let old=u64x2(self.lanes[0],0);
            let diff=i16x8_sub_sat(i16x8_splat(rng as i16),old);
            let gains=u64x2(self.m4(g+0x88) as u64 | ((self.m4(g+0x8c) as u64)<<32),0);
            let product=i32x4_extmul_low_i16x8(diff,gains);
            let hi=i32x4_shr(product,16);
            u64x2_extract_lane::<0>(i16x8_add_sat(old,i16x8_narrow_i32x4(hi,hi)))
        };
        let att = (self.m2(B + 0x121674) as i16).saturating_add(self.m2(B + 0x12167c) as i16);
        for i in 0..4 {
            let j = i as u32 * 2;
            let lane = first + i as u32 * 0xac;
            let old = word(self.lanes[0], i) as i16;
            #[cfg(target_feature="simd128")]
            let filtered = word(noise,i) as i16;
            #[cfg(not(target_feature="simd128"))]
            let filtered = {
            let diff = (rng as i16).saturating_sub(old);
            old.saturating_add(high(diff, self.m2(g + 0x88 + j) as i16))};
            let biased =
                (word(self.lanes[1], i) as i16).saturating_add(self.m2(g + 0x90 + j) as i16);
            let frac = ((biased as i32 + 32768) >> 1) as i32;
            let center = word(self.lanes[2], i) as i16;
            let width = self.m2(g + 0x98 + j) as i16;
            let low = center.saturating_sub(width).saturating_sub(width) >> 1;
            let hi = center.saturating_add(width).saturating_add(width) >> 1;
            let scaled = ((hi.saturating_sub(low) as i32 * frac) >> 15) as i16;
            let modulation = (((low.saturating_add(scaled) as u16) << 1)
                & self.m2(g + 0xb0 + j) as u16)
                | self.m2(g + 0xb8 + j) as u16;
            let phase = word(self.lanes[3], i);
            let sample = high(self.wave(lane + 0x71, phase), modulation as i16);
            let wave = phase.wrapping_add(self.m2(g + 0x80 + j) as u16);
            set(&mut self.lanes[0], i, filtered as u16);
            set(&mut self.lanes[1], i, old as u16);
            set(&mut self.lanes[2], i, modulation);
            set(&mut self.lanes[3], i, wave);
            self.w2(
                B + 0x121454 + j,
                self.attenuation(high(sample, self.m2(g + 0x78 + j) as i16), att),
            );
            self.w2(
                B + 0x121674 + j,
                (self.m2(B + 0x121674 + j) as i16).saturating_add(self.m2(B + 0x12167c + j) as i16)
                    as u32,
            );
        }
        self.meter(first, 8);
    }
}
