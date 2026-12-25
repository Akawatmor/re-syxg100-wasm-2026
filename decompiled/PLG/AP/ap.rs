//! AP SWX00 register replay. Based on Olivier Galibert's BSD-3-Clause MAME
//! swx00.cpp and the local S-MU2000 AP bus and byte order adaptations.
//! Inputs are timestamped H8 writes, not samples from the reference renderer.
#[derive(Default, Clone)]
pub struct Lane {
    r: [u16; 32],
    on: bool,
    pos: i32,
    ptr: i32,
    sum: i32,
    prev: i32,
    next: i32,
    env: i32,
    decay: bool,
    vol: i32,
    left: i32,
    right: i32,
}
fn pan(n: u16) -> i32 {
    if n & 15 == 15 {
        4095
    } else {
        i32::from(n & 15) * 64
    }
}
fn step(a: &mut i32, b: i32, s: i32) -> bool {
    *a += (b - *a).clamp(-s, s);
    *a == b
}
fn rate(v: u16) -> i32 {
    let i = i32::from((v >> 8) & 127);
    2 * match i >> 3 {
        11 => ((i & 7) + 4) << 13,
        12 => ((i & 6) + 6) << 14,
        13 => ((i & 4) + 7) << 15,
        14 => 15 << 15,
        15 => 31 << 15,
        _ => ((i & 7) + 8) << (1 + (i >> 3)),
    }
}
fn apply(a: i32, x: i32) -> i32 {
    if a >= 0x10000000 {
        return 0;
    }
    let x = i64::from(x);
    ((x - ((x * i64::from((a >> 9) & 32767)) >> 16)) >> (a >> 24)) as i32
}
impl Lane {
    fn addr(&self) -> i32 {
        (((self.r[24] & 255) as i32) << 16) | i32::from(self.r[25])
    }
    pub fn write(&mut self, n: usize, v: u16) {
        self.r[n] = v;
        if n != 0 {
            return;
        }
        self.on = true;
        self.pos = -i32::from(self.r[5]) * 32768;
        self.ptr = self.addr() * 2 - i32::from(self.r[5]);
        self.sum = 0;
        self.prev = 0;
        self.next = 0;
        self.decay = self.r[21] & 0x8000 != 0;
        self.env = if self.decay {
            0
        } else if self.r[20] & 0x80ff != 0 {
            i32::from(self.r[20] & 255) << 20
        } else {
            1 << 27
        };
        self.vol = i32::from(self.r[19] >> 8) << 4;
        self.left = pan(self.r[19] >> 4);
        self.right = pan(self.r[19]);
    }
    fn pair(&mut self, w: &[u8]) -> (i32, i32) {
        let base = self.addr();
        let pos = self.pos >> 15;
        let at = |a: i32| w[(a as usize) & 0xffffff];
        let word = |i: i32| u16::from_be_bytes([at(i * 2), at(i * 2 + 1)]);
        match self.r[24] >> 14 {
            0 => {
                let get = |i| word(base + i).swap_bytes() as i16 as i32;
                (get(pos), get(pos + 1))
            }
            1 => {
                let get = |i: i32| {
                    let a = base + (i >> 2) * 3;
                    (match i & 3 {
                        0 => word(a) << 4,
                        1 => ((word(a) & 0xf000) >> 8) | (word(a + 1) << 8),
                        2 => ((word(a + 1) & 0xff00) >> 4) | (word(a + 2) << 12),
                        _ => word(a + 2) & 0xfff0,
                    }) as i16 as i32
                };
                (get(pos), get(pos + 1))
            }
            2 => {
                let get = |i: i32| (at(base * 2 + (i ^ 1)) as i8 as i32) << 8;
                (get(pos), get(pos + 1))
            }
            _ => {
                let offset = [7, 6, 4, 0][(self.r[24] >> 8 & 3) as usize];
                let scale = (self.r[24] >> 10) & 7;
                while self.ptr <= base * 2 + pos + 1 {
                    let b = at(self.ptr);
                    self.ptr += 1;
                    let j = i32::from(b & 127);
                    let e = j >> 5;
                    let delta = ((j & 31) << (3 + e)) + (((1 << e) - 1) << 8);
                    self.sum += (if b & 128 != 0 { -delta } else { delta }) - offset;
                    self.prev = self.next;
                    self.next = ((self.sum << scale) >> 3).clamp(-32768, 32767)
                }
                (self.prev, self.next)
            }
        }
    }
    pub fn frame(&mut self, w: &[u8]) -> [i32; 2] {
        if !self.on {
            return [0; 2];
        }
        let (a, b) = self.pair(w);
        let f = self.pos & 32767;
        let x = (a * (32768 - f) + b * f) >> 7;
        let r = &self.r;
        let env = if self.decay || r[20] & 0x80ff != 0 {
            self.env
        } else {
            0
        };
        // Slot 0x16 contains reverb/dry, 0x17 chorus/variation.
        // The AP captures select variation (ffff/ff00). A lane routed to
        // dry instead must use its own attenuation, not the muted VAR level.
        let dry = r[22] & 255;
        let variation = r[23] & 255;
        let output = if variation == 255 { dry } else { variation };
        let gain = if output == 255 {
            1 << 28
        } else {
            env + (self.vol << 16) + (i32::from(output) << 20)
        };
        let out = [
            apply(gain + (self.left << 16), x),
            apply(gain + (self.right << 16), x),
        ];
        let octave = (r[26] as i16) >> 12;
        self.pos = self
            .pos
            .wrapping_add((i32::from(r[26] & 4095) << (8 + octave)) >> 4);
        let end = i32::from(r[27]);
        if self.pos >> 15 >= end {
            if end == 0 {
                self.on = false
            } else {
                let prev = self.pos >> 15;
                self.pos %= end << 15;
                self.ptr += (self.pos >> 15) - prev;
                self.sum = 0;
            }
        }
        step(&mut self.vol, i32::from(r[19] >> 8) << 4, 1);
        step(&mut self.left, pan(r[19] >> 4), 1);
        step(&mut self.right, pan(r[19]), 1);
        if self.decay {
            let target = i32::from(r[21] & 255) << 20;
            if r[21] & 0x6000 == 0x6000 {
                fpstep(&mut self.env, target, DECAY[(r[21] >> 8 & 31) as usize]);
            } else {
                step(&mut self.env, target, rate(r[21]));
            }
            if self.env & (1 << 27) != 0 {
                self.on = false
            }
        } else {
            self.decay = if r[20] & 0x8000 != 0 {
                fpstep(&mut self.env, 0, ATTACK[(r[20] >> 8 & 127) as usize])
            } else {
                step(&mut self.env, 0, rate(r[20]))
            };
        }
        out
    }
}

const ATTACK: [i32; 128] = [
    0x00027, 0x0002b, 0x0002f, 0x00033, 0x00037, 0x0003d, 0x00042, 0x00048, 0x0004d, 0x00056,
    0x0005e, 0x00066, 0x0006f, 0x0007a, 0x00085, 0x00090, 0x0009b, 0x000ac, 0x000bd, 0x000cc,
    0x000de, 0x000f4, 0x00109, 0x00120, 0x00135, 0x00158, 0x00179, 0x00199, 0x001bc, 0x001e7,
    0x00214, 0x00240, 0x0026b, 0x002af, 0x002f2, 0x00332, 0x00377, 0x003d0, 0x0042c, 0x00480,
    0x004dc, 0x0055e, 0x005e9, 0x0066e, 0x006f4, 0x007a4, 0x00857, 0x0090b, 0x009c3, 0x00acb,
    0x00bd6, 0x00ce6, 0x00e00, 0x00f5e, 0x010d2, 0x01234, 0x0139e, 0x015d0, 0x017f3, 0x01a20,
    0x01c4a, 0x01f52, 0x02232, 0x0250f, 0x027ff, 0x02c72, 0x03109, 0x0338b, 0x039c4, 0x04038,
    0x04648, 0x04c84, 0x05262, 0x05c1c, 0x065af, 0x06f5c, 0x07895, 0x0866f, 0x09470, 0x0a19e,
    0x0ae4c, 0x0c566, 0x0db8d, 0x0f00f, 0x10625, 0x12937, 0x14954, 0x16c17, 0x1886e, 0x1c71c,
    0x20000, 0x239e1, 0x2647c, 0x2aaab, 0x2ecfc, 0x3241f, 0x35e51, 0x3a83b, 0x40000, 0x4325c,
    0x47dc1, 0x4c8f9, 0x50505, 0x55555, 0x58160, 0x5d174, 0x60606, 0x62b2e, 0x67b24, 0x6a63c,
    0x6d3a0, 0x6eb3e, 0x71c72, 0x73616, 0x75075, 0x76b98, 0x78788, 0x78788, 0x7a44c, 0x7a44c,
    0x7a44c, 0x7a44c, 0x7a44c, 0x7a44c, 0x7a44c, 0x7a44c, 0x7a44c, 0x7a44c,
];

const DECAY: [i32; 32] = [
    0x15083, 0x17ad2, 0x1a41a, 0x1cbe7, 0x1f16d, 0x22ef1, 0x26a44, 0x2a1e4, 0x2da35, 0x34034,
    0x3a197, 0x40000, 0x45b82, 0x4b809, 0x51833, 0x57262, 0x5d9f7, 0x6483f, 0x6b15c, 0x71c72,
    0x77976, 0x7d119, 0x83127, 0x88889, 0x8d3dd, 0x939a8, 0x991f2, 0x9d89e, 0xa0a0a, 0xa57eb,
    0xa72f0, 0xac769,
];

// SWX00 4.24 floating attenuation arithmetic. Use wrapping operations to
// make the reference chip's 32-bit shifts explicit on native and WASM.
fn fpstep(a: &mut i32, target: i32, inc: i32) -> bool {
    if *a == target {
        return true;
    }
    let mut e = *a >> 24;
    let mut m = *a & 0xffffff;
    if *a < target {
        m = m.wrapping_add(inc << e);
        if m as u32 & 0xfe000000 != 0 {
            e = 16
        }
        while m & 0x1000000 != 0 && e < 16 {
            m <<= 1;
            e += 1
        }
        *a = target.min(if e >= 16 {
            0xfffffff
        } else {
            (e << 24) | (m & 0xffffff)
        });
    } else {
        m |= -0x2000000;
        if e >= 12 {
            m >>= e - 11;
            e = 11
        }
        m = m.wrapping_sub(inc << e);
        if m >= 0 {
            *a = target;
            return true;
        }
        while m < -0x2000000 {
            if e == 0 {
                *a = target;
                return true;
            }
            e -= 1;
            m >>= 1
        }
        while e != 15 && m >= -0x1000000 {
            e += 1;
            m <<= 1
        }
        *a = target.max((e << 24) | (m & 0xffffff));
    }
    *a == target
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_rate_uses_seven_bits() {
        for v in 0..128 {
            assert_eq!(rate(v << 8), rate((v << 8) | 0x80ff));
        }
    }
    #[test]
    fn dry_route_survives_muted_variation() {
        let mut lane = Lane::default();
        let wave = [0,64,0,64];
        for (n,v) in [(21,0x8000),(22,0xff00),(23,0xffff),(27,1),(0,1)] {
            lane.write(n,v);
        }
        assert_eq!(lane.frame(&wave),[16384 << 8;2]);
        lane.write(22,0xffff);
        assert_eq!(lane.frame(&wave),[0;2]);
    }
}
