//! YMP706 register model. EG timing uses the measured DX7 clock as a proxy.
//! https://github.com/google/music-synthesizer-for-android/blob/master/wiki/Dx7Envelope.wiki
//! The SH firmware has already mapped levels, key scaling and rates to 6 bits.
// Register interpretation and key-rate measurements from FSVR's FS1R model:
// https://github.com/musicastudio/FSVR/blob/main/src/tonegen/envelope.h
// https://github.com/musicastudio/FSVR/blob/main/src/fs1r/cal.h
// Both use YMP706. At the board sample rate the clock runs once per frame.
fn key_delta(key: u8, scale: u8) -> i16 {
    let x = i16::from(key) * 2 - 191;
    let magnitude = match x.unsigned_abs() {
        1 => 1,
        3..=7 => 2,
        9..=11 => 4,
        13..=15 => 5,
        17..=19 => 8,
        21..=23 => 10,
        25..=27 => 12,
        _ => 13,
    };
    x.signum() * magnitude * i16::from(scale & 7) / 8
}
fn hold_frames(rate: u8) -> u32 {
    let q = rate & 63;
    if q == 63 {
        return 0;
    }
    let speed = (4 + u32::from(q & 3)) << (q >> 2);
    (1u32 << 25) / speed + 357
}
const SILENCE: u16 = 63 * 64;
// Four level-register units per EG step. Apply the cutoff to the sum so a
// quiet modulator reaches digital silence at the correct point in the tail.
const OP_CUTOFF: u16 = 236 * 16 + 8;
fn eg_step(rate: u8, tick: u32) -> u16 {
    let shift = (rate >> 2) as u32;
    let div = 11u32.saturating_sub(shift);
    if tick & ((1 << div) - 1) != 0 {
        return 0;
    }
    let mask = [0x55u8, 0x57, 0x77, 0x7f][(rate & 3) as usize];
    if mask & (0x80 >> ((tick >> div) & 7)) == 0 {
        0
    } else {
        1 << shift.saturating_sub(11)
    }
}

use super::*;
#[cfg(feature = "firmware")]
pub use crate::firmware::Dx;
fn exp2(x: f32) -> f32 {
    #[cfg(target_os = "emscripten")]
    {
        (x as f64).exp2() as f32
    }
    #[cfg(not(target_os = "emscripten"))]
    {
        x.exp2()
    }
}
// FS1R measurements are a proxy for the shared YMP706, not a PLG capture.
// https://github.com/musicastudio/FSVR/blob/main/src/fs1r/cal.h
const MOD_CYCLES: f32 = 3.369;
fn feedback_gain(setting: u8) -> f32 {
    let amount = setting & 7;
    if amount == 0 { 0. } else { 0.53 / (1u32 << (7 - amount)) as f32 }
}
// MinGW sinf promotes the rounded phase to double before evaluating sin.
fn fm_sin(x: f32) -> f32 {
    #[cfg(target_os = "emscripten")]
    {
        (x as f64).sin() as f32
    }
    #[cfg(not(target_os = "emscripten"))]
    {
        x.sin()
    }
}
#[derive(Clone, Copy)]
struct Op {
    phase: f32,
    level: u16,
    inc: f32,
    atten: u16,
    stage: usize,
    hold: u32,
    delta: i16,
}
#[derive(Clone)]
struct Voice {
    r: [u8; 1024],
    ops: [Op; 8],
    feedback: f32,
    last: f32,
    on: bool,
    dirty: bool,
}
impl Default for Voice {
    fn default() -> Self {
        Self {
            r: [0; 1024],
            ops: [Op {
                phase: 0.,
                level: SILENCE,
                inc: 0.,
                atten: 0,
                stage: 4,
                hold: 0,
                delta: 0,
            }; 8],
            feedback: 0.,
            last: 0.,
            on: false,
            dirty: true,
        }
    }
}
pub struct Ymp706 {
    voices: [Voice; 16],
    selected: usize,
    hi: u16,
    tick: u32,
    decay_offset: i16,

    gain: Box<[f32]>,
}
impl Default for Ymp706 {
    fn default() -> Self {
        Self {
            voices: Default::default(),
            selected: 0,
            hi: 0,
            tick: 0,
            decay_offset: 0,

            gain: (0..=OP_CUTOFF)
                .map(|i| {
                    if i == OP_CUTOFF {
                        0.
                    } else {
                        exp2(-(i as f32) / 256.)
                    }
                })
                .collect(),
        }
    }
}
impl Ymp706 {
    // SH trace: 35/1/0 keeps 0x28..37 identical for CC75 = 0,64,127.
    // Model the host offset in quarter-octave rate steps. Centre is neutral.
    pub fn set_decay(&mut self, value: u8) {
        self.decay_offset = (64 - i16::from(value.min(127))) / 4;
    }
    pub fn write(&mut self, a: usize, d: u8) {
        match a {
            0x3ff => self.selected = (d & 15) as usize,
            0xf8 | 0xfa | 0xfc => self.hi = (d as u16) << 8,
            0xf9 | 0xfb | 0xfd => {
                for (i, v) in self.voices.iter_mut().enumerate() {
                    if (self.hi | d as u16) & (1 << i) == 0 {
                        continue;
                    }
                    match a {
                        0xf9 => {
                            v.on = true;
                            v.feedback = 0.;
                            v.last = 0.;
                            for (n, o) in v.ops.iter_mut().enumerate() {
                                o.phase = 0.;
                                o.level = (v.r[24 + n] & 63) as u16 * 64;
                                o.stage = 0;
                                o.hold = hold_frames(v.r[0x40 + n]);
                                o.delta = key_delta(v.r[0xc0], v.r[0x50 + n]);
                            }
                        }
                        0xfb => {
                            for o in &mut v.ops {
                                if o.stage < 3 {
                                    o.hold = 0;
                                    o.stage = 3
                                }
                            }
                        }
                        _ => v.on = false,
                    }
                }
            }
            0..0x3ff => {
                let v = &mut self.voices[self.selected];
                if v.r[a] != d {
                    v.r[a] = d;
                    v.dirty = true
                }
            }
            _ => {}
        }
    }
    pub fn sample(&mut self) -> (bool, Frame) {
        let mut out = Frame::default();
        let mut active = false;
        let tick = self.tick;
        self.tick = tick.wrapping_add(1);
        for v in &mut self.voices {
            if !v.on {
                continue;
            }
            let r = &v.r;
            if v.dirty {
                let pitch = 256 * r[0x240] as i32 + r[0x248] as i32;
                for (n, o) in v.ops.iter_mut().enumerate() {
                    let word = 256 * r[0x90 + n] as i32
                        + r[0x98 + n] as i32
                        + if r[0x210 + n] & 64 != 0 { 0 } else { pitch };
                    o.inc = (261.625565_f32 * exp2((word - 0x53aa - 0x12c0) as f32 / 1024.)
                        / 44100.)
                        .min(0.499);
                    // The ROM sets an extra carrier trim according to the number of
                    // parallel outputs. Bits 4..7 on modulators have a different use.
                    let routing = r[0x208 + n];
                    let trim = if routing & 2 != 0 { routing >> 4 } else { 0 };
                    o.atten = 16 * u16::from(r[0x48 + n]) + 64 * u16::from(trim);
                }
                v.dirty = false;
            }
            let (mut chain, mut held, mut sum, mut next, mut mix) = (0., 0., 0., 0., 0.);
            v.on = false;
            for (n, o) in v.ops.iter_mut().enumerate() {
                let c = r[0x200 + n];
                let f = r[0x208 + n];
                if o.hold > 0 {
                    o.hold -= 1
                } else if o.stage != 4 {
                    let i = o.stage * 8 + n;
                    let target = u16::from(r[i] & 63) * 64;
                    if o.level != target {
                        let mut rate = i16::from(r[0x20 + i] & 63) + o.delta;
                        if matches!(o.stage, 1 | 2) && target > o.level {
                            rate += self.decay_offset;
                        }
                        let q = rate.clamp(0, 63) as u8;
                        let step = eg_step(q, tick);
                        if o.level > target {
                            // Rising segments have a fast initial jump and slow near full scale.
                            o.level = o.level.min(2318.max(target));
                            o.level = o
                                .level
                                .saturating_sub(
                                    ((u32::from(step) * (u32::from(o.level) + 166) + 128) >> 8)
                                        as u16,
                                )
                                .max(target);
                        } else {
                            o.level = (o.level + step).min(target);
                        }
                    }
                    if o.level == target {
                        match o.stage {
                            0 | 1 => o.stage += 1,
                            3 => o.stage = 4,
                            _ => (),
                        }
                    }
                }
                // Level 4 doubles as the next key-on level. A modulator can
                // finish release above silence while its carrier is still fading.
                v.on |= o.stage != 4;
                let input = match (c >> 2) & 7 {
                    3 => v.feedback * feedback_gain(r[0x260]),
                    4 => chain,
                    5 => held,
                    6 => sum,
                    _ => 0.,
                };
                let gain = self.gain[(o.level + o.atten).min(OP_CUTOFF) as usize];
                let value = fm_sin(std::f32::consts::TAU * o.phase + (std::f32::consts::TAU * MOD_CYCLES) * input) * gain;
                o.phase += o.inc;
                if o.phase >= 1. {
                    o.phase -= 1.
                }
                chain = value;
                if c & 1 != 0 {
                    held = value
                }
                if c & 2 != 0 {
                    next = value
                }
                if f & 4 != 0 {
                    sum = 0.
                }
                if f & 8 != 0 {
                    sum += value
                }
                if f & 2 != 0 {
                    mix += value
                }
            }
            v.feedback = (v.last + next) * 0.5;
            v.last = next;
            active |= v.on;
            // Restore 6 dB of output gain previously reserved for an
            // unnormalized carrier sum. This gain never enters the FM loop.
            let level = 0.46 * exp2(-(r[0x228] as f32) / 32.);
            out[0][0] += mix * level * (255 - r[0x22a]) as f32 / 128.;
            out[0][1] += mix * level * r[0x22b] as f32 / 127.;
        }
        (active, out)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_preserves_nonzero_modulator_until_voice_cut() {
        let mut chip = Ymp706::default();
        for (a, d) in [(0x40,63),(0x41,63),(0x18,4),(0x19,63),(0x20,63),(0x21,63),
                       (0x38,63),(0x39,31),(0x201,16),(0x209,0x32),(0x220,0),(0xf9,1)] {
            chip.write(a,d);
        }
        chip.sample();
        chip.write(0xfb,1);
        for _ in 0..128 { chip.sample(); }
        let v = &chip.voices[0];
        assert_eq!(v.ops[0].stage, 4);
        assert_eq!(v.ops[0].level, 256);
        assert_eq!(v.ops[0].atten, 0);
        assert_eq!(v.ops[1].atten, 3 * 64);
        assert!(v.on);
        chip.write(0xfd,1);
        assert!(!chip.sample().0);
    }
    #[test]
    fn decay_control_changes_only_falling_segments_and_resets() {
        let mut chip = Ymp706::default();
        for (a,d) in [(0x40,63),(0x18,63),(0x20,63),(8,20),(0x28,20),(0x38,39)] {
            chip.write(a,d);
        }
        let mut run = |cc| {
            chip.tick=0;
            chip.set_decay(cc);
            chip.write(0xf9,1);
            chip.sample();
            let attack=chip.voices[0].ops[0].level;
            for _ in 0..4410 { chip.sample(); }
            let decay=chip.voices[0].ops[0].level;
            chip.write(0xfb,1);
            for _ in 0..441 { chip.sample(); }
            (attack,decay,chip.voices[0].ops[0].level-decay)
        };
        let fast=run(0);
        let normal=run(64);
        let slow=run(127);
        assert_eq!(fast.0,normal.0);
        assert_eq!(normal.0,slow.0);
        assert!(fast.1>normal.1 && normal.1>slow.1);
        assert_eq!(normal.2,slow.2);
        assert_eq!(run(64),normal);
    }
    #[test]
    fn feedback_is_binary_scaled() {
        assert_eq!(feedback_gain(0),0.);
        for r in 1..7 {assert_eq!(feedback_gain(r+1),2.*feedback_gain(r));}
    }
    #[test]
    fn key_and_hold() {
        assert_eq!(key_delta(93, 3), 0);
        assert_eq!(key_delta(40, 7), -11);
        assert_eq!(key_delta(115, 7), 11);
        assert_eq!(key_delta(96, 0), 0);
        assert_eq!(hold_frames(63), 0);
        let mut chip = Ymp706::default();
        for (a, v) in [(0x40, 62), (0x18, 63), (0x20, 63), (0xf9, 1)] {
            chip.write(a, v)
        }
        for _ in 0..hold_frames(62) {
            chip.sample();
        }
        assert_eq!(chip.voices[0].ops[0].level, SILENCE);
        chip.sample();
        assert!(chip.voices[0].ops[0].level < SILENCE);
    }
    #[test]
    fn all_rates_obey_six_bit_clock() {
        for r in 0..64 {
            let total: u32 = (0..16384).map(|t| u32::from(eg_step(r, t))).sum();
            assert_eq!(total, (4 + u32::from(r & 3)) << (r >> 2));
        }
    }
    #[test]
    fn epiano_carrier_decay_and_release() {
        let mut chip = Ymp706::default();
        // Channel 0 operator 1 in dx-e-piano-ordered.csv at cycle 60224151.
        for (a, d) in [
            (0x41, 63),
            (0x51, 3),
            (0xc0, 93),
            (1, 0),
            (9, 2),
            (17, 63),
            (25, 63),
            (33, 63),
            (41, 18),
            (49, 18),
            (57, 39),
            (249, 1),
        ] {
            chip.write(a, d)
        }
        for _ in 0..44100 {
            chip.sample();
        }
        let op = chip.voices[0].ops[1];
        assert_eq!(op.stage, 2);
        assert!((255..=259).contains(&op.level), "{}", op.level);
        chip.write(251, 1);
        for _ in 0..4410 {
            chip.sample();
        }
        assert_eq!(chip.voices[0].ops[1].stage, 3);
        for _ in 0..13230 {
            chip.sample();
        }
        assert_eq!(chip.voices[0].ops[1].stage, 4);
    }
    #[test]
    fn silent_boot_and_high_channel_mask() {
        let mut chip = Ymp706::default();
        assert_eq!(chip.sample(), (false, Frame::default()));
        chip.write(0xf8, 128);
        chip.write(0xf9, 0);
        assert!(chip.voices[15].on);
        assert!(!chip.voices[7].on);
        chip.write(0xfa, 128);
        chip.write(0xfb, 0);
        assert_eq!(chip.voices[15].ops[0].stage, 3);
        chip.write(0xfc, 128);
        chip.write(0xfd, 0);
        assert_eq!(chip.sample(), (false, Frame::default()));
    }
    #[test]
    fn operator_retrigger_repeats_samples() {
        let mut chip = Ymp706::default();
        for (a, d) in [
            (0x40, 63),
            (0x18, 63),
            (0x208, 2),
            (0x20, 63),
            (0x240, 0x53),
            (0x248, 0xaa),
            (0x90, 0x12),
            (0x98, 0xc0),
            (0x22b, 127),
        ] {
            chip.write(a, d)
        }
        let mut render = || {
            chip.tick = 0;

            chip.write(0xf9, 1);
            (0..128)
                .map(|_| chip.sample().1[0][0].to_bits())
                .collect::<Vec<_>>()
        };
        let first = render();
        assert!(first.iter().any(|&x| x != 0));
        assert_eq!(first, render());
    }
}
