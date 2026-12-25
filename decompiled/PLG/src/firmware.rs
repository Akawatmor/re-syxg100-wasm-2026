//! PLG150-DX firmware boot, SCI1 catalogue, SCI0 MIDI and board clock.
use super::{Board, Frame, dx::Ymp706};
use std::{collections::VecDeque, ffi::c_void};
type Ptr = *mut c_void;
type Writer = extern "C" fn(Ptr, u32, u8);
#[cfg_attr(not(target_os = "emscripten"), link(name = "plg_host"))]
unsafe extern "C" {
    fn cpu_open(rom: *const u8, w: Writer) -> Ptr;
    fn cpu_close(h: Ptr);
    fn cpu_cycles(h: Ptr) -> u64;
    fn cpu_reset(h: Ptr);
    fn cpu_rx(h: Ptr, port: i32, d: u8) -> i32;
    fn cpu_run(h: Ptr, until: u64, io: Ptr) -> i32;
}
const HZ: u64 = 24_000_000;
const BYTE: u64 = HZ / 3125;
const ASSIGN: [u8; 9] = [240, 67, 16, 76, 112, 2, 0, 0, 247];
#[derive(Default)]
struct Io {
    chip: Ymp706,
    reply: Vec<u8>,
    query: bool,
}
// Only cpu_run calls back, synchronously, with its borrowed Io pointer.
extern "C" fn write(p: Ptr, a: u32, d: u8) {
    let io = unsafe { &mut *p.cast::<Io>() };
    if a < 1024 {
        io.chip.write(a as usize, d)
    } else if io.query && io.reply.len() < 128 {
        io.reply.push(d)
    }
}
pub struct Dx {
    host: Ptr,
    io: Io,
    pending: VecDeque<u8>,
    target: u64,
    next: u64,
    rem: u64,
    banks: Vec<(u8, u8, [u8; 32])>,
    names: std::collections::BTreeMap<(u8, u8, u8), String>,
}
impl Drop for Dx {
    fn drop(&mut self) {
        unsafe { cpu_close(self.host) }
    }
}
impl Dx {
    pub fn open(path: &str) -> Result<Self, String> {
        Self::from_rom(std::fs::read(path).map_err(|e| e.to_string())?)
    }
    pub fn from_rom(rom: Vec<u8>) -> Result<Self, String> {
        if rom.len() != 0x100000 || rom[..4] != [0, 0, 4, 0] {
            return Err("Expected combined big-endian PLG150-DX ROM".into());
        }
        let host = unsafe { cpu_open(rom.as_ptr(), write) };
        if host.is_null() {
            return Err("SH7043A initialization failed".into());
        }
        let mut b = Self {
            host,
            io: Default::default(),
            pending: VecDeque::new(),
            target: 0,
            next: 0,
            rem: 0,
            banks: vec![],
            names: Default::default(),
        };
        // Web playback uses the exported SCI1 catalogue instead of querying names at startup.
        #[cfg(not(target_os = "emscripten"))]
        {
            b.boot()?;
            b.catalog()?;
        }
        b.initialize()?;
        Ok(b)
    }
    fn cycles(&self) -> u64 {
        unsafe { cpu_cycles(self.host) }
    }
    fn run(&mut self, until: u64) -> Result<(), String> {
        if unsafe { cpu_run(self.host, until, (&raw mut self.io).cast()) } == 0 {
            Err("SH7043A event stalled".into())
        } else {
            Ok(())
        }
    }
    fn boot(&mut self) -> Result<(), String> {
        self.io.chip = Default::default();
        unsafe { cpu_reset(self.host) }
        self.run(self.cycles() + HZ / 5)
    }
    fn immediate(&mut self, port: i32, m: &[u8]) -> Result<(), String> {
        for &d in m {
            if unsafe { cpu_rx(self.host, port, d) } == 0 {
                return Err("SCI busy".into());
            }
            self.run(self.cycles() + BYTE)?
        }
        Ok(())
    }
    fn query(&mut self, m: &[u8]) -> Result<&[u8], String> {
        self.io.reply.clear();
        self.io.query = true;
        self.immediate(1, m)?;
        let limit = self.cycles() + HZ / 20;
        while self.cycles() < limit && self.io.reply.last() != Some(&247) {
            self.run(self.cycles() + BYTE)?
        }
        self.io.query = false;
        Ok(
            if self.io.reply.first() == Some(&240) && self.io.reply.last() == Some(&247) {
                &self.io.reply
            } else {
                &[]
            },
        )
    }
    fn catalog(&mut self) -> Result<(), String> {
        self.immediate(1, &[240, 67, 16, 78, 0, 16, 2, 1, 247])?;
        let id = self.query(&[240, 67, 48, 78, 1, 16, 0, 247])?;
        if id.len() != 11 || id[8..10] != [2, 2] {
            return Err("DX identity mismatch".into());
        }
        let count = self.query(&[240, 67, 48, 78, 1, 16, 19, 247])?;
        if count.len() != 9 || count[7] == 0 {
            return Err("Missing DX banks".into());
        }
        let count = count[7];
        for i in 0..count {
            let r = self.query(&[240, 67, 48, 79, 127, 16, 1, i, 247])?;
            if r.len() != 42 || r[6] != 1 {
                return Err("DX bank response incomplete".into());
            }
            let (m, l, mask): (u8, u8, [u8; 32]) = (r[7], r[8], r[9..41].try_into().unwrap());
            self.banks.push((m, l, mask));
            for p in 0u8..128 {
                if mask[p as usize / 4] & (8 >> (p % 4)) == 0 {
                    continue;
                }
                let r = self.query(&[240, 67, 48, 79, 127, 16, 0, m, l, p, 8, 247])?;
                if r.len() == 17 && r[6..8] == [0, 8] && r[8] != 0 {
                    let name = String::from_utf8_lossy(&r[8..16]).into_owned();
                    self.names.insert((m, l, p), name);
                }
            }
        }
        Ok(())
    }
    pub fn supports(&self, m: u8, l: u8, p: u8) -> bool {
        p < 128
            && self.banks.iter().any(|&(a, b, ref mask)| {
                a == m && b == l && mask[p as usize / 4] & (8 >> (p % 4)) != 0
            })
    }
    pub fn name(&self, m: u8, l: u8, p: u8) -> Option<&str> {
        self.names.get(&(m, l, p)).map(String::as_str)
    }
    fn initialize(&mut self) -> Result<(), String> {
        self.pending.clear();
        self.boot()?;
        self.immediate(0, &[240, 67, 16, 76, 0, 0, 126, 0, 247])?;
        self.run(self.cycles() + HZ / 20)?;
        self.immediate(0, &ASSIGN)?;
        self.run(self.cycles() + HZ / 50)?;
        self.target = self.cycles();
        self.next = self.target;
        self.rem = 0;
        Ok(())
    }
}
impl Board for Dx {
    fn reset(&mut self) {
        self.initialize().expect("DX reset")
    }
    fn send(&mut self, m: &[u8]) {
        // Each web card is bound to one part. Preserve the UART message and
        // timing for the firmware, including reset and pedal handling.
        match m {
            [0xb0, 75, value] => self.io.chip.set_decay(*value),
            [0xb0, 121, _] | [240, 67, _, 76, 0, 0, 126 | 127, 0, 247] => self.io.chip.set_decay(64),
            _ => {}
        }
        match m {
            [s, d, ..] if s & 0xe0 == 0xc0 => self.pending.extend([*s, *d]),
            [_, 67, _, 76, 0, 0, 126 | 127, _, _] => {
                self.pending.extend(m);
                self.pending.extend(ASSIGN)
            }
            _ => self.pending.extend(m),
        }
    }
    fn sample(&mut self) -> (bool, Frame) {
        self.rem += HZ;
        self.target += self.rem / 44100;
        self.rem %= 44100;
        if let Some(&d) = self.pending.front()
            && self.next < self.target
            && unsafe { cpu_rx(self.host, 0, d) } != 0
        {
            self.pending.pop_front();
            self.next = self.cycles() + BYTE;
        }
        self.run(self.target).expect("DX clock");
        self.io.chip.sample()
    }
}
