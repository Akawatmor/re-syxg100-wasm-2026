//! SG synthesis. Addresses in the translated routines are offsets into a private
//! byte array. No host address or native code is stored there.
use std::cell::Cell;
const B: u32 = 0x20000000;
const STACK: u32 = B + 0x25fff0;
const SYX: u32 = B + 0x260000;
pub const FACTORY: &[u8] = include_bytes!("../data/sg-parameters.tbl");
const CONSTANTS: &[u8] = include_bytes!("../data/constants.bin");
pub struct Engine {
    mem: Vec<u8>,
    heap: u32,
    r: [u32; 8],
    lanes: [u64; 5],
    monitor: bool,
    peaks: [u16; 16],
    f: [f64; 8],
    status: u32,
    guard: u32,
    c: bool,
    z: bool,
    s: bool,
    o: bool,
    limit: u32,
    pc: u32,
    fault: u32,
    bad: Cell<u32>,
}
include!("control.rs");
mod oscillator;
macro_rules! access {
    ($read:ident,$write:ident,$size:literal,$ty:ty,$out:ty) => {
        #[inline]
        fn $read(&self, a: u32) -> $out {
            let p = a.wrapping_sub(B) as usize;
            if let Some(v) = self.mem.get(p..p.saturating_add($size)) {
                <$ty>::from_le_bytes(v.try_into().unwrap()) as $out
            } else {
                self.bad.set(self.pc);
                0
            }
        }
        #[inline]
        fn $write(&mut self, a: u32, v: $out) {
            let p = a.wrapping_sub(B) as usize;
            if let Some(d) = self.mem.get_mut(p..p.saturating_add($size)) {
                d.copy_from_slice(&(v as $ty).to_le_bytes());
            } else {
                self.fail(self.pc)
            }
        }
    };
}
impl Engine {
    access!(m1, w1, 1, u8, u32);
    access!(m2, w2, 2, u16, u32);
    access!(m4, w4, 4, u32, u32);
    access!(m8, w8, 8, u64, u64);
    fn fail(&mut self, p: u32) {
        if self.fault == 0 {
            self.fault = p.max(1);
        }
    }
    fn set(&mut self, i: usize, shift: u32, mask: u32, v: u32) {
        self.r[i] = (self.r[i] & !(mask << shift)) | ((v & mask) << shift);
    }
    fn push(&mut self, v: u32) {
        self.r[4] -= 4;
        self.w4(self.r[4], v);
    }
    fn pop(&mut self) -> u32 {
        let v = self.m4(self.r[4]);
        self.r[4] += 4;
        v
    }
    fn copy_words(&mut self, n: u32, mov: bool, rep: bool) {
        let count = if rep {
            std::mem::take(&mut self.r[1])
        } else {
            1
        };
        if count > self.mem.len() as u32 / n {
            self.fail(self.pc);
            return;
        }
        for _ in 0..count {
            let v = if mov {
                let p = self.r[6];
                self.r[6] += n;
                match n {
                    1 => self.m1(p),
                    2 => self.m2(p),
                    _ => self.m4(p),
                }
            } else {
                self.r[0]
            };
            let p = self.r[7];
            self.r[7] += n;
            match n {
                1 => self.w1(p, v),
                2 => self.w2(p, v),
                _ => self.w4(p, v),
            }
        }
    }
    fn flags_from_ah(&mut self) {
        self.c = self.r[0] & 256 != 0;
        self.z = self.r[0] & 0x4000 != 0;
        self.s = false;
    }
    fn logic(&mut self, v: u32, bits: u32) -> u32 {
        self.c = false;
        self.o = false;
        let v = v & (u32::MAX >> (32 - bits));
        self.s = v & (1 << (bits - 1)) != 0;
        self.z = v == 0;
        v
    }
    fn arithmetic(
        &mut self,
        x: u32,
        y: u32,
        bits: u32,
        sub: bool,
        carry: u32,
        preserve: bool,
    ) -> u32 {
        let mask = u32::MAX >> (32 - bits);
        let y = y & mask;
        let v = (if sub {
            x.wrapping_sub(y).wrapping_sub(carry)
        } else {
            x.wrapping_add(y).wrapping_add(carry)
        }) & mask;
        if !preserve {
            self.c = if sub {
                (x as u64) < y as u64 + carry as u64
            } else {
                x as u64 + y as u64 + carry as u64 > mask as u64
            };
        }
        let sign = 1 << (bits - 1);
        self.z = v == 0;
        self.s = v & sign != 0;
        self.o = (if sub { x ^ y } else { !(x ^ y) }) & (x ^ v) & sign != 0;
        v
    }
    fn product(&mut self, x: u32, bits: u32) {
        if bits == 8 {
            self.set(
                0,
                0,
                65535,
                ((self.r[0] as i8 as i32) * (x as i8 as i32)) as u32,
            );
        } else {
            let v = (self.r[0] as i32 as i64) * (x as i32 as i64);
            self.r[0] = v as u32;
            self.r[2] = (v >> 32) as u32;
        }
    }
    fn divide(&mut self, x: u32, signed: bool) {
        if x == 0 {
            self.fail(self.pc);
            return;
        }
        let v = ((self.r[2] as u64) << 32) | self.r[0] as u64;
        if signed {
            let y = x as i32 as i64;
            self.r[0] = (v as i64).wrapping_div(y) as u32;
            self.r[2] = (v as i64).wrapping_rem(y) as u32;
        } else {
            self.r[0] = (v / x as u64) as u32;
            self.r[2] = (v % x as u64) as u32;
        }
    }
    fn load(&mut self, x: f64) {
        self.f.rotate_right(1);
        self.f[0] = x;
    }
    fn drop_float(&mut self) {
        self.f.rotate_left(1);
        self.f[7] = 0.0;
    }
    fn compare(&mut self, x: f64) {
        let v = self.f[0];
        self.status = if v < x {
            0x100
        } else if v == x {
            0x4000
        } else if v > x {
            0
        } else {
            0x4500
        };
    }
    // VFM sets the precision to 24 significant bits and rounds towards zero.
    fn round(&self, x: f64) -> f64 {
        if self.guard == 0 {
            x
        } else {
            f64::from_bits(x.to_bits() & !((1u64 << 29) - 1))
        }
    }
    fn float(&self) -> f32 {
        let x = self.f[0];
        let y = x as f32;
        if self.guard != 0 && (y as f64).abs() > x.abs() {
            f32::from_bits(y.to_bits() - 1)
        } else {
            y
        }
    }
    fn integer(&self) -> u32 {
        let v = if self.guard != 0 {
            self.f[0].trunc()
        } else {
            self.f[0].round_ties_even()
        };
        if v >= -2147483648.0 && v < 2147483648.0 {
            v as i32 as u32
        } else {
            0x80000000
        }
    }
    fn scale(&self) -> f64 {
        self.f[0] * 2.0f64.powi((self.f[1] as i32).clamp(-1024, 1024))
    }
    fn sg_7ec(&mut self) {
        let n = self.m4(self.r[4] + 4);
        if n > 0x240000 || self.heap + n > B + 0x240000 {
            self.fail(0x7ec);
            return;
        }
        self.r[0] = self.heap;
        self.heap = (self.heap + n + 15) & !15;
        self.pop();
    }
    fn sg_153db4(&mut self) {
        self.r[0] = 1;
        self.pop();
    }
    fn sg_141b87(&mut self) {
        self.r[0] = 1;
        self.pop();
    }
    fn sg_1422df(&mut self) {
        self.r[0] = 0x202;
        self.pop();
    }
    fn sg_1422fd(&mut self) {
        self.r[4] += 8;
    }
    fn sg_143573(&mut self) {
        if self.m4(self.r[4] + 4) != 0 {
            self.guard += 1;
        } else {
            self.guard = self.guard.saturating_sub(1);
        }
        self.pop();
    }
    fn call(&mut self, func: fn(&mut Self), args: &[u32]) -> u32 {
        self.r = [0; 8];
        self.r[4] = STACK;
        self.limit = 4_000_000;
        for &v in args.iter().rev() {
            self.push(v);
        }
        self.push(0);
        func(self);
        if self.bad.get() != 0 {
            self.fail(self.bad.get());
        }
        self.r[0]
    }
    pub fn new(rate: u32, bank: &[u8]) -> Result<Self, u32> {
        if !matches!(rate, 11025 | 22050 | 33075 | 44100 | 48000)
            || bank.len() != FACTORY.len()
            || bank[..92] != FACTORY[..92]
        {
            return Err(1);
        }
        let mut e = Engine {
            mem: vec![0; 0x280000],
            heap: B + 0x160000,
            r: [0; 8],
            lanes: [0; 5],
            monitor: false,
            peaks: [0; 16],
            f: [0.0; 8],
            status: 0,
            guard: 0,
            c: false,
            z: false,
            s: false,
            o: false,
            limit: 0,
            pc: 0,
            fault: 0,
            bad: Cell::new(0),
        };
        e.mem[..0x188].copy_from_slice(&CONSTANTS[..0x188]);
        e.mem[0x100000..0x1419ac].copy_from_slice(&CONSTANTS[0x188..0x41b34]);
        e.mem[0x1483e4..0x148404].copy_from_slice(&CONSTANTS[0x41b34..]);
        let mut at = 92;
        for (p, n) in SECTIONS {
            e.mem[p..p + n].copy_from_slice(&bank[at..at + n]);
            at += n;
        }
        e.call(Self::sg_2e0, &[]);
        e.call(Self::sg_141bb1, &[e.m4(B + 0x100000), 0, 0]);
        e.call(Self::sg_143699, &[rate]);
        e.call(Self::sg_14206e, &[5, 0]);
        e.call(Self::sg_14206e, &[0x20, 0]);
        e.call(Self::sg_14911d, &[1]);
        e.check()?;
        Ok(e)
    }
    fn check(&self) -> Result<(), u32> {
        if self.fault != 0 {
            Err(self.fault)
        } else {
            Ok(())
        }
    }
    pub fn midi(&mut self, msg: u32) -> Result<(), u32> {
        self.call(Self::sg_14206e, &[0x60, msg]);
        self.call(Self::sg_142109, &[]);
        self.check()
    }
    pub fn sysex(&mut self, data: &[u8]) -> Result<(), u32> {
        if data.is_empty() || data.len() > 65536 {
            return Err(2);
        }
        self.w4(SYX, SYX + 8);
        self.w4(SYX + 4, data.len() as u32);
        self.mem[0x260008..0x260008 + data.len()].copy_from_slice(data);
        self.call(Self::sg_14206e, &[0x61, SYX]);
        self.call(Self::sg_142109, &[]);
        self.check()
    }
    pub fn set_rate(&mut self, rate: u32) -> Result<(), u32> {
        if !matches!(rate, 11025 | 22050 | 33075 | 44100 | 48000) {
            return Err(1);
        }
        if self.m4(B + 0x1210cc) == rate {
            return self.check();
        }
        self.call(Self::sg_14911d, &[0]);
        self.call(Self::sg_14206e, &[0x40, 0]);
        self.call(Self::sg_1437d5, &[]);
        self.call(Self::sg_143699, &[rate]);
        self.call(Self::sg_14206e, &[5, 0]);
        self.call(Self::sg_14206e, &[0x20, 0]);
        self.call(Self::sg_14911d, &[1]);
        self.check()
    }
    pub fn program_name(&self) -> [u8; 8] {
        self.m8(self.m4(B + 0x1256ec)).to_le_bytes()
    }
    pub fn route_mask(&mut self) -> u32 {
        (0..16).fold(0, |mask, ch| {
            mask | (((self.call(Self::sg_15064e, &[ch]) == 0) as u32) << ch)
        })
    }
    // Four contiguous stereo planes, with 2*n values per plane.
    pub fn render(&mut self, out: &mut [i16]) -> Result<(), u32> {
        if out.len() % 8 != 0 || out.is_empty() {
            return Err(3);
        }
        let total = out.len() / 8;
        out.fill(0);
        for pos in (0..total).step_by(256) {
            let n = (total - pos).min(256) as u32;
            self.call(Self::sg_142109, &[]);
            self.call(Self::sg_1460a0, &[]);
            self.check()?;
            if self.m4(B + 0x1210c0) | self.m4(B + 0x1210c4) == 0 {
                continue;
            }
            let mut queued = self.m4(B + 0x140540);
            let q = self.m4(B + 0x140538);
            if q == 0 || q > 240 || queued > 2048 {
                return Err(4);
            }
            while queued < n {
                self.mem[0x13f344..0x13f344 + 2 * q as usize].fill(0);
                self.guard += 1;
                self.call(Self::sg_153811, &[B + 0x13f344, q]);
                self.guard -= 1;
                self.check()?;
                self.mem.copy_within(
                    0x13f344..0x13f344 + 2 * q as usize,
                    0x13f524 + 2 * queued as usize,
                );
                queued += q;
            }
            for j in 0..n {
                self.call(Self::sg_1538c9, &[]);
                self.check()?;
                let sample = self.m2(B + 0x13f524 + 2 * j) as i16 as i32;
                // MIDI gains up to 127 keep products exact in f32. Even at
                // full scale the division error is below 1/127, so truncation
                // agrees with signed integer division. Keep wider gains scalar.
                #[cfg(target_feature="simd128")]
                {
                    use core::arch::wasm32::*;
                    let gain=|g:u32|self.m2(B+0x14154c+4*g) as i32;
                    let a=i32x4(gain(0),gain(1),gain(2),gain(2));
                    let b=i32x4(gain(3),gain(4),gain(5),gain(6));
                    if !v128_any_true(i32x4_gt(i32x4_max(a,b),i32x4_splat(127))) {
                        let scale=|v|i32x4_trunc_sat_f32x4(f32x4_div(
                            f32x4_mul(f32x4_convert_i32x4(v),f32x4_splat(sample as f32)),
                            f32x4_splat(127.)));
                        let values=i16x8_narrow_i32x4(scale(a),scale(b));
                        let stereo:[i16;8]=unsafe{core::mem::transmute(values)};
                        for plane in 0..4 {
                            let at=2*(plane*total+pos+j as usize);
                            out[at..at+2].copy_from_slice(&stereo[2*plane..2*plane+2]);
                        }
                        continue;
                    }
                }
                for (ch, g) in [0, 1, 2, 2, 3, 4, 5, 6].into_iter().enumerate() {
                    let gain = self.m2(B + 0x14154c + 4 * g) as i32;
                    out[(ch / 2 * total + pos + j as usize) * 2 + ch % 2] =
                        (sample * gain / 127) as i16;
                }
            }
            queued -= n;
            self.mem.copy_within(
                0x13f524 + 2 * n as usize..0x13f524 + 2 * (n + queued) as usize,
                0x13f524,
            );
            self.w4(B + 0x140540, queued);
        }
        self.check()
    }
}
mod abi;
