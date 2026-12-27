//! PLG150-AN factory scene decoder and virtual analog signal path.
use super::*;
const RATE: f64 = 44100.;
const TURN: f64 = 6.283185307;
fn exp2(x: f64) -> f64 {
    x.exp2()
}
fn exp(x: f64) -> f64 {
    x.exp()
}
fn sin(x: f64) -> f64 {
    x.sin()
}
type Scene = [u8; 68];
struct Preset {
    name: String,
    scene: Scene,
}
#[derive(Default)]
struct Library {
    patches: Vec<Preset>,
    user: Vec<u8>,
    xg: Vec<[u8; 4]>,
}
impl Library {
    fn resolve(&self, msb: u8, lsb: u8, pc: u8) -> Option<usize> {
        if pc >= 128 {
            return None;
        }
        match (msb, lsb) {
            (36, 0..=1) => Some(lsb as usize * 128 + pc as usize),
            (36, 2) => Some(self.user[pc as usize] as usize),
            (84 | 100, _) => self
                .xg
                .iter()
                .find(|v| v[..3] == [msb, lsb, pc])
                .map(|v| v[3] as usize),
            _ => None,
        }
    }
}
fn presets(mut data: Vec<u8>) -> Result<Library, String> {
    if data.len() != 1 << 20 {
        return Err("Expected 1 MiB AN dump".into());
    }
    let mut crc = !0u32;
    for &b in &data {
        crc ^= b as u32;
        for _ in 0..8 {
            crc = (crc >> 1) ^ if crc & 1 != 0 { 0xedb88320 } else { 0 }
        }
    }
    if !crc != 0x33c02bf2 {
        return Err("Unknown IC3 CRC32".into());
    }
    for w in data.chunks_exact_mut(2) {
        w.swap(0, 1)
    }
    let header =
        |p: usize| data[p..p + 10].iter().all(|b| (32..127).contains(b)) && data[p + 11] == 1;
    let mut out = Vec::with_capacity(256);
    for (bank, mut p) in [0x30524, 0x40424].into_iter().enumerate() {
        for i in 0..128 {
            if !header(p) {
                return Err(format!("Invalid header {p:x}"));
            }
            let extra = if (bank == 0 && i == 127) || !header(p + 296) {
                768
            } else {
                0
            };
            let pos = p + 104 + extra;
            let scene: Scene = data[pos..pos + 68].try_into().unwrap();
            if scene[0] > 2 || !(1..=3).contains(&scene[5]) || scene[23] > 6 {
                return Err("Invalid scene".into());
            }
            out.push(Preset {
                name: String::from_utf8_lossy(&data[p..p + 10]).into_owned(),
                scene,
            });
            p += 296 + extra;
        }
    }
    // Word-swapped IC3: 128 program-to-column indices, then 31 rows of
    // 38 four-byte entries. Mask bits select XG/A and XG/B independently.
    let mut xg = Vec::new();
    for (row, lsb) in std::iter::once(0)
        .chain(64..=81)
        .chain(96..=107)
        .enumerate()
    {
        for pc in 0..128 {
            let col = data[0xe0087 + pc] as usize;
            if col >= 38 {
                return Err("Invalid XG voice column".into());
            }
            let addr = 0xe0108 + row * 152 + col * 4;
            for (msb, flag) in [(84, 0x10), (100, 0x20)] {
                if data[addr] & flag != 0 {
                    xg.push([msb, lsb, pc as u8, data[addr + 3]]);
                }
            }
        }
    }
    Ok(Library {
        patches: out,
        user: data[0xe1370..0xe13f0].to_vec(),
        xg,
    })
}
#[derive(Default, Clone, Copy)]
struct Env {
    value: f64,
    decay: bool,
}
impl Env {
    fn tick(&mut self, off: bool, e: &[u8]) -> f64 {
        let dur = |i: usize| 0.002 * exp2(e[i] as f64 / 11.);
        if off {
            self.value *= exp(-5. / (RATE * dur(3)))
        } else if !self.decay {
            self.value += 1. / (RATE * dur(0));
            if self.value >= 1. {
                self.value = 1.;
                self.decay = true
            }
        } else {
            self.value += (e[2] as f64 / 127. - self.value) * (5. / (RATE * dur(1))).min(1.)
        }
        self.value
    }
}
#[derive(Clone, Copy, Default)]
struct Voice {
    key: Option<u8>,
    vel: f64,
    off: bool,
    pedal: bool,
    age: u64,
    phase: f64,
    phase2: f64,
    master: f64,
    amp: Env,
    filter: Env,
    ic1: f64,
    ic2: f64,
    hp: f64,
    p3: f64,
    p4: f64,
    feedback: f64,
    glide: f64,
    f1: f64,
    f2: f64,
}
fn blep(p: f64, d: f64) -> f64 {
    if p < d {
        let t = p / d;
        2. * t - t * t - 1.
    } else if p > 1. - d {
        let t = (p - 1.) / d;
        t * t + 2. * t + 1.
    } else {
        0.
    }
}
fn osc(phase: &mut f64, d: f64, shape: u8, width: f64, edge: f64) -> f64 {
    let d = d.clamp(1e-7, 0.45);
    *phase += d;
    if *phase >= 1. {
        *phase -= 1.
    }
    let p = *phase;
    let w = (width.trunc() / 128.).clamp(0.025, 0.975);
    let saw = 2. * p - 1. - blep(p, d);
    let pulse = (if p < w { 1. } else { -1. }) + blep(p, d)
        - blep(if p < w { p + 1. - w } else { p - w }, d)
        - (2. * w - 1.);
    let x = match shape {
        0 => saw,
        1 => pulse,
        2 => 2. * saw.abs() - 1.,
        3 => saw * (1. - w) + pulse * w,
        _ => 0.6 * saw + 0.4 * pulse,
    };
    x * (0.25 + 0.75 * edge / 127.) + sin(TURN * p) * 0.75 * (1. - edge / 127.)
}
#[derive(Default)]
struct Controls {
    wheel: f64,
    bend: f64,
    brightness: f64,
}
impl Voice {
    fn tune(&mut self, s: &Scene) {
        if let Some(key) = self.key {
            let pitch = |i: usize| {
                440. / RATE
                    * exp2(
                        (key as f64 - 69. + s[i] as f64 - 64. + (s[i + 1] as f64 - 64.) * 0.01)
                            / 12.,
                    )
            };
            self.f1 = pitch(24);
            self.f2 = pitch(33);
        }
    }
    fn play(&mut self, s: &Scene, c: &Controls, clock: u64, rng: &mut u32) -> f64 {
        let Some(key) = self.key else { return 0. };
        let v = |i: usize| s[i] as f64;
        let pair = |i: usize| 128. * v(i) + v(i + 1);
        let age = self.age as f64;
        let amp = self.amp.tick(self.off, &s[58..]);
        let filter = self.filter.tick(self.off, &s[45..]);
        let lfo = |i, w: u8| {
            let hz = 0.025 * exp2(pair(i) / 23.);
            let phase = (if s[8] != 0 { age } else { clock as f64 }) * hz / RATE;
            let t = phase - phase.floor();
            match w % 6 {
                0 => sin(TURN * t),
                1 => 1. - 2. * t,
                2 => {
                    if t < 0.5 {
                        1.
                    } else {
                        -1.
                    }
                }
                3 => 1. - 4. * (t - 0.5).abs(),
                _ => ((phase as u32).wrapping_mul(2654435761) >> 16) as f64 / 32768. - 1.,
            }
        };
        let l1 = lfo(10, s[9]) * ((age / RATE - v(12) * 0.01) * 20.).clamp(0., 1.);
        let l2 = lfo(13, 0);
        let peg = exp(-age / (RATE * (0.002 * exp2(v(3) / 12.))));
        let modulation = |source, phase: f64| match source {
            1 => peg,
            2 => filter,
            3 => l1,
            4 => l2,
            5 => (1. - l2 * l2).max(0.).sqrt(),
            6 => 2. * l2 * l2 - 1.,
            7 => 2. * phase - 1.,
            _ => 1.,
        };
        self.glide *= exp(-5. / (RATE * 0.003 * exp2(v(7) / 12.)));
        let vib = c.wheel * 0.5 * sin(age * 33. / RATE);
        let base = vib + self.glide + c.bend * if c.bend < 0. { 64. - v(2) } else { v(1) - 64. };
        let step = |freq: f64, bit: u8, depth| {
            let pitch =
                base + if s[5] & bit != 0 {
                    (v(4) - 64.) * peg
                } else {
                    0.
                } + (pair(depth) - 128.) * l1 * 0.025;
            (freq * exp2(pitch / 12.)).clamp(1e-7, 0.45)
        };
        let width = |i: usize, ph| v(i) + (v(i + 1) - 64.) * modulation(s[i + 2], ph);
        let mut d1 = step(self.f1, 1, 30);
        let d2 = step(self.f2, 2, 39);
        let w = width(36, self.phase2);
        let b = osc(&mut self.phase2, d2, s[32], w, v(35));
        if s[15] != 0 {
            self.master += if s[15] == 1 { d1 } else { d2 };
            if self.master >= 1. {
                self.master -= 1.;
                self.phase = 0.
            }
            d1 *= exp2((v(16) - 64. + (v(17) - 64.) * modulation(s[18], self.phase2)) / 12.);
        }
        let fm = match s[22] {
            3 => peg,
            4 => filter,
            5 => l1,
            6 => l2,
            _ => b,
        };
        let a = osc(
            &mut self.phase,
            d1 * (1. + fm * modulation(s[21], self.phase2) * (v(20) - 64.) / 80.),
            s[23],
            width(27, self.phase2),
            v(26),
        );
        *rng = rng.wrapping_mul(1664525).wrapping_add(1013904223);
        let mut x =
            (a * v(41) + b * v(42) + a * b * v(43) + (*rng as f64 / 2147483648. - 1.) * v(44))
                / 127.;
        x += self.feedback * v(62) / 150.;
        if s[49] != 0 {
            let h = (20. * exp2(v(49) / 13.)).min(18000.);
            self.hp += (1. - exp(-TURN * h / RATE)) * (x - self.hp);
            x -= self.hp;
        }
        let cutoff = v(51)
            + c.brightness
            + (pair(53) - 128.) * filter
            + (key as f64 - 60.) * (v(56) - 64.) / 32.
            + (v(57) - 64.) * l1
            + (v(55) - 64.) * (self.vel - 100.) / 100.;
        let g = f64::tan(3.14159265 * (28. * exp2(cutoff / 13.)).clamp(30., 17500.) / RATE);
        let mut k = (1.5 - (v(52) - 25.) * 0.013).clamp(0.15, 1.7);
        if s[52] == 127 && s[41..45] == [0; 4] {
            if self.age == 0 {
                self.ic1 = 0.01
            }
            k = (0.8 * (self.ic1 * self.ic1 + self.ic2 * self.ic2) - 0.12).clamp(-0.12, 1.);
        }
        let band = (self.ic1 + g * (x - self.ic2)) / (1. + g * (g + k));
        // High-pass output subtracts the low-pass component from the input.
        // Fuse its multiply and add on WASM to reduce cancellation error
        // from the web math library's filter coefficients.
        let low = if cfg!(target_os = "emscripten") && s[50] == 4 {
            g.mul_add(band, self.ic2)
        } else {
            self.ic2 + g * band
        };
        self.ic1 = 2. * band - self.ic1;
        self.ic2 = 2. * low - self.ic2;
        let mut y = match s[50] {
            3 => band,
            4 => x - low - k * band,
            5 => x - k * band,
            _ => low,
        };
        if s[50] < 2 {
            let coeff = 1. - exp(-2. * g.atan());
            self.p3 += coeff * (y - self.p3);
            self.p4 += coeff * (self.p3 - self.p4);
            y = if s[50] != 0 { self.p3 } else { self.p4 };
        }
        let velocity = (1. + (v(64) - 64.) * (self.vel - 127.) / 4096.).clamp(0., 1.5);
        self.feedback = y.tanh() * amp;
        self.age += 1;
        if amp < 1e-6 && (self.off || self.amp.decay) {
            self.key = None
        }
        // Reserve 3 dB for overlapping notes before dry and effect sends split.
        0.19 * std::f64::consts::FRAC_1_SQRT_2 * self.feedback * v(63) / 127.
            * velocity
            * (1. + (v(65) - 64.) * l1 / 64.).clamp(0., 2.)
    }
}

pub struct An {
    patches: Library,
    scene: Scene,
    notes: [Voice; 5],
    last: Option<u8>,
    clock: u64,
    rng: u32,
    msb: u8,
    lsb: u8,
    gain: f64,
    expression: f64,
    pan: f64,
    rev: f64,
    cho: f64,
    sustain: bool,
    c: Controls,
}
impl An {
    pub fn open(path: &str) -> Result<Self, String> {
        Self::from_rom(std::fs::read(path).map_err(|e| e.to_string())?)
    }
    pub fn from_rom(rom: Vec<u8>) -> Result<Self, String> {
        let patches = presets(rom)?;
        Ok(Self::new(patches))
    }
    /// Offline conversion only. Keep the resulting factory data private.
    pub fn export_bank(rom: Vec<u8>) -> Result<Vec<u8>, String> {
        let lib = presets(rom)?;
        let mut bytes = b"AN01".to_vec();
        for patch in lib.patches {
            bytes.extend_from_slice(patch.name.as_bytes());
            bytes.extend_from_slice(&patch.scene);
        }
        bytes.extend(lib.user);
        bytes.extend(lib.xg.into_iter().flatten());
        Ok(bytes)
    }
    pub fn from_bank(bytes: &[u8]) -> Result<Self, String> {
        const END: usize = 4 + 256 * 78;
        if bytes.len() != END + 128 + 355 * 4 || !bytes.starts_with(b"AN01") {
            return Err("Invalid AN bank header or size".into());
        }
        let mut lib = Library::default();
        for row in bytes[4..END].chunks_exact(78) {
            let scene: Scene = row[10..].try_into().unwrap();
            if scene[0] > 2 || !(1..=3).contains(&scene[5]) || scene[23] > 6 {
                return Err("Invalid AN scene".into());
            }
            lib.patches.push(Preset {
                name: String::from_utf8_lossy(&row[..10]).into_owned(),
                scene,
            });
        }
        lib.user.extend_from_slice(&bytes[END..END + 128]);
        for row in bytes[END + 128..].chunks_exact(4) {
            lib.xg.push(row.try_into().unwrap());
        }
        Ok(Self::new(lib))
    }
    fn new(patches: Library) -> Self {
        Self {
            scene: patches.patches[0].scene,
            patches,
            notes: Default::default(),
            last: None,
            clock: 0,
            rng: 12345,
            msb: 36,
            lsb: 0,
            gain: 1.,
            expression: 1.,
            pan: 0.,
            rev: 0.,
            cho: 0.,
            sustain: false,
            c: Default::default(),
        }
    }
    pub fn name(&self, bank: u8, program: u8) -> Option<&str> {
        self.voice(36, bank, program).map(|v| v.1)
    }
    pub fn voice(&self, msb: u8, lsb: u8, program: u8) -> Option<(usize, &str)> {
        let index = self.patches.resolve(msb, lsb, program)?;
        Some((index, &self.patches.patches[index].name))
    }
    fn start(&mut self, key: u8, vel: u8) {
        let s = &self.scene;
        let count = if s[0] != 0 { 1 } else { 5 };
        let notes = &mut self.notes[..count];
        let mut idx = 0;
        for (i, n) in notes.iter().enumerate() {
            if n.key.is_none() {
                idx = i;
                break;
            }
            if (n.off, n.age) > (notes[idx].off, notes[idx].age) {
                idx = i
            }
        }
        let n = &mut notes[idx];
        let legato = n.key.is_some() && !n.off && s[0] == 2;
        if !legato {
            *n = Voice::default()
        }
        n.off = false;
        n.pedal = false;
        n.key = Some(key);
        n.vel = vel as f64;
        if let Some(last) = self.last
            && s[7] != 0
            && s[0] != 0
            && (s[6] == 0 || legato)
        {
            n.glide = last as f64 - key as f64
        }
        self.last = Some(key);
        n.tune(s)
    }
    fn sysex(&mut self, m: &[u8]) {
        match m {
            [0xf0, 0x43, id, 0x5c, 16, 16, a, b, rest @ .., 0xf7]
                if id & 0xf0 == 16 && *a < 68 && *b < 128 =>
            {
                let i = *a as usize;
                match (i, rest) {
                    (10 | 13 | 30 | 39 | 53, [d]) if *b <= 1 && *d <= 127 => self.scene[i + 1] = *d,
                    (10 | 11 | 13 | 14 | 30 | 31 | 39 | 40 | 53 | 54, _) => return,
                    (_, []) => {}
                    _ => return,
                }
                self.scene[i] = *b;
                if matches!(i, 24 | 25 | 33 | 34) {
                    for n in &mut self.notes {
                        n.tune(&self.scene)
                    }
                }
            }
            [_, 0x7e, _, 9, 1, _] | [_, 0x43, _, 0x4c, 0, 0, 126 | 127, 0..=255, _] => self.reset(),
            _ => {}
        }
    }
}
impl Board for An {
    fn reset(&mut self) {
        *self = Self::new(std::mem::take(&mut self.patches))
    }
    fn send(&mut self, m: &[u8]) {
        if m.len() > 3 {
            return self.sysex(m);
        }
        if m.len() < 2 {
            return;
        }
        let a = m[1];
        let b = m.get(2).copied().unwrap_or(0);
        let x = b as f64 / 127.;
        match m[0] & 0xf0 {
            0x90 if b != 0 => self.start(a, b),
            0x80 | 0x90 => {
                for n in &mut self.notes {
                    if n.key == Some(a) && !n.off {
                        n.pedal = self.sustain;
                        n.off = !self.sustain
                    }
                }
            }
            0xc0 => {
                let Some(index) = self.patches.resolve(self.msb, self.lsb, a) else {
                    return;
                };
                self.scene = self.patches.patches[index].scene;
                self.last = None;
                self.notes = Default::default()
            }
            0xe0 => self.c.bend = (b as f64 * 128. + a as f64 - 8192.) / 8192.,
            0xb0 => match a {
                0 => self.msb = b,
                32 => self.lsb = b,
                1 => self.c.wheel = x,
                7 => self.gain = x,
                10 => self.pan = (b as f64 - 64.) / 64.,
                11 => self.expression = x,
                74 => self.c.brightness = b as f64 - 64.,
                91 => self.rev = x,
                93 => self.cho = x,
                120 => self.notes = Default::default(),
                123 => {
                    for n in &mut self.notes {
                        n.off = true
                    }
                }
                121 | 64 => {
                    if a == 121 {
                        self.c = Default::default();
                        self.expression = 1.
                    }
                    self.sustain = a == 64 && b >= 64;
                    if !self.sustain {
                        for n in &mut self.notes {
                            if n.pedal {
                                n.off = true
                            }
                        }
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }
    fn sample(&mut self) -> (bool, Frame) {
        self.clock += 1;
        let mut sum = 0.;
        for n in &mut self.notes {
            sum += n.play(&self.scene, &self.c, self.clock, &mut self.rng)
        }
        let mut out = Frame::default();
        if sum == 0. {
            return (false, out);
        }
        for ch in 0..2 {
            let v = (sum
                * self.gain
                * self.expression
                * (1. + if ch == 1 { self.pan } else { -self.pan }).min(1.))
                as f32;
            out[0][ch] = v;
            out[1][ch] = (v as f64 * self.rev) as f32;
            out[2][ch] = (v as f64 * self.cho) as f32;
        }
        (true, out)
    }
}
#[test]
fn rejects_unknown_dump() {
    assert!(presets(vec![0; 1024]).is_err());
    assert!(presets(vec![0; 1 << 20]).is_err());
}
