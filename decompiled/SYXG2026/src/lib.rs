//! Stereo transport after the 128-frame XG mixer. All positions are frames.
use std::f64::consts::PI;
const RATE: u64 = 44100;
const CAP: usize = 8192;
const HALF: usize = 32;
const PHASES: usize = 1024;
const BLOCK: usize = 2048;
pub struct Output {
    hz: u64,
    origin: u64,
    phase: u64,
    end: u64,
    eof: bool,
    ring: Vec<[f32; 2]>,
    kernel: Vec<f32>,
    input: Vec<[f32; 2]>,
    output: Vec<[f32; 2]>,
}
impl Output {
    fn new(hz: u32) -> Self {
        let mut kernel = vec![];
        if hz != 44100 {
            let cutoff = (hz as f64 / RATE as f64).min(1.0) * 0.94;
            for p in 0..PHASES {
                let start = kernel.len();
                let mut sum = 0.0;
                for k in 0..2 * HALF {
                    let t = k as f64 + 1.0 - HALF as f64 - p as f64 / PHASES as f64;
                    let x = PI * t;
                    let sinc = if x == 0.0 {
                        cutoff
                    } else {
                        (cutoff * x).sin() / x
                    };
                    let w = x / HALF as f64;
                    let c = sinc * (0.42 + 0.5 * w.cos() + 0.08 * (2.0 * w).cos());
                    sum += c;
                    kernel.push(c as f32);
                }
                for x in &mut kernel[start..] {
                    *x /= sum as f32;
                }
            }
        }
        Self {
            hz: hz as u64,
            origin: 0,
            phase: 0,
            end: 0,
            eof: false,
            ring: vec![[0.0; 2]; CAP],
            kernel,
            input: vec![[0.0; 2]; BLOCK],
            output: vec![[0.0; 2]; BLOCK],
        }
    }
    fn room(&self) -> usize {
        if self.eof {
            return 0;
        }
        let history = if self.hz == RATE { 0 } else { HALF as u64 };
        CAP - self.end.saturating_sub(self.origin.saturating_sub(history)) as usize
    }
    fn pull(&mut self, n: usize) -> usize {
        self.output[..n].fill([0.0; 2]);
        for j in 0..n {
            if self.origin >= self.end {
                return j;
            }
            if self.hz == RATE {
                self.output[j] = self.ring[self.origin as usize & (CAP - 1)];
            } else {
                if !self.eof && self.origin + HALF as u64 >= self.end {
                    return j;
                }
                let row = (self.phase * PHASES as u64 / self.hz) as usize * 2 * HALF;
                #[cfg(target_feature="simd128")]
                use core::arch::wasm32::*;
                #[cfg(target_feature="simd128")]
                let mut sum = f64x2_splat(0.);
                #[cfg(not(target_feature="simd128"))]
                let mut sum = [0.0f64; 2];
                for k in 0..2 * HALF {
                    let i = (self.origin + k as u64 + 1).wrapping_sub(HALF as u64);
                    if i < self.end {
                        let pair = self.ring[i as usize & (CAP - 1)];
                        let c = self.kernel[row + k] as f64;
                        #[cfg(target_feature="simd128")]
                        {sum=f64x2_add(sum,f64x2_mul(f64x2(pair[0] as f64,pair[1] as f64),f64x2_splat(c)));}
                        #[cfg(not(target_feature="simd128"))]
                        {sum[0] += pair[0] as f64 * c;
                        sum[1] += pair[1] as f64 * c;}
                    }
                }
                #[cfg(target_feature="simd128")]
                let sum=[f64x2_extract_lane::<0>(sum),f64x2_extract_lane::<1>(sum)];
                self.output[j] = [sum[0] as f32, sum[1] as f32];
            }
            self.phase += RATE;
            self.origin += self.phase / self.hz;
            self.phase %= self.hz;
        }
        n
    }
}
#[no_mangle]
pub extern "C" fn rate_create(hz: u32) -> *mut Output {
    if !(8000..=384000).contains(&hz) {
        return std::ptr::null_mut();
    }
    Box::into_raw(Box::new(Output::new(hz)))
}
#[no_mangle]
pub unsafe extern "C" fn rate_free(p: *mut Output) {
    if !p.is_null() {
        drop(Box::from_raw(p));
    }
}
#[no_mangle]
pub extern "C" fn rate_input(o: &mut Output) -> *mut [f32; 2] {
    o.input.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn rate_output(o: &Output) -> *const [f32; 2] {
    o.output.as_ptr()
}
#[no_mangle]
pub extern "C" fn rate_room(o: &Output) -> usize {
    o.room()
}
#[no_mangle]
pub extern "C" fn rate_reset(o: &mut Output) {
    o.phase = 0;
    o.origin = 0;
    o.end = 0;
    o.eof = false;
}
#[no_mangle]
pub extern "C" fn rate_end(o: &mut Output) {
    o.eof = true;
}
#[no_mangle]
pub extern "C" fn rate_push(o: &mut Output, n: usize) -> usize {
    if n > BLOCK || n > o.room() {
        return 0;
    }
    for src in &o.input[..n] {
        o.ring[o.end as usize & (CAP - 1)] = *src;
        o.end += 1;
    }
    n
}
#[no_mangle]
pub extern "C" fn rate_pull(o: &mut Output, n: usize) -> usize {
    if n > BLOCK {
        return 0;
    }
    o.pull(n)
}
mod awm;
