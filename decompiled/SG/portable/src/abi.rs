use super::{Engine, FACTORY};
pub struct Player {
    engine: Engine,
    buffer: [i16; 16384],
    message: [u8; 65536],
    controls: [[u16; 4]; 16],
    view: Monitor,
}
#[no_mangle]
pub extern "C" fn sg_create(rate: u32) -> *mut Player {
    match Engine::new(rate, FACTORY) {
        Ok(engine) => Box::into_raw(Box::new(Player {
            engine,
            buffer: [0; 16384],
            message: [0; 65536],
            controls: [[127, 0, 8192, 100]; 16],
            view: Monitor { peaks: [0; 16], gains: [0; 2], phone: 0,
                controls: [0; 4], length: 0, sequence: [0; 128], part: 0 },
        })),
        Err(_) => std::ptr::null_mut(),
    }
}
#[no_mangle]
pub unsafe extern "C" fn sg_free(p: *mut Player) {
    if !p.is_null() {
        drop(Box::from_raw(p));
    }
}
#[no_mangle]
pub extern "C" fn sg_midi(p: &mut Player, msg: u32) -> u32 {
    let result = p.engine.midi(msg).err().unwrap_or(0);
    if result == 0 {
        let cc = &mut p.controls[(msg & 15) as usize];
        let a = ((msg >> 8) & 127) as u16;
        let b = ((msg >> 16) & 127) as u16;
        match (msg & 240, a) {
            (176, 11) => cc[0] = b,
            (176, 1) => cc[1] = b,
            (224, _) => cc[2] = a | (b << 7),
            (176, 7) => cc[3] = b,
            (176, 121) => *cc = [127, 0, 8192, cc[3]],
            _ => {}
        }
    }
    result
}
#[no_mangle]
pub extern "C" fn sg_message(p: &mut Player) -> *mut u8 {
    p.message.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn sg_sysex(p: &mut Player, n: usize) -> u32 {
    if n > 65536 {
        return 2;
    }
    let b = &p.message[..n];
    let result = p.engine.sysex(b).err().unwrap_or(0);
    if result == 0 && n >= 8 && b[..2] == [240, 67] && b[2] & 240 == 16
        && b[3..5] == [93, 3] && b[5] < 16 && b[6] == 0 && b[n - 1] == 247 {
        let len = (n - 8).min(128);
        p.view.part = b[5] as u16;
        p.view.length = len as u16;
        p.view.sequence[..len].copy_from_slice(&b[7..7+len]);
    }
    result
}
#[no_mangle]
pub extern "C" fn sg_audio(p: &mut Player, n: usize) -> u32 {
    if n > 2048 {
        return 3;
    }
    p.engine.render(&mut p.buffer[..8 * n]).err().unwrap_or(0)
}
#[no_mangle]
pub extern "C" fn sg_output(p: &Player) -> *const i16 {
    p.buffer.as_ptr()
}
#[no_mangle]
pub extern "C" fn sg_route_mask(p: &mut Player) -> u32 {
    p.engine.route_mask()
}
#[no_mangle]
pub extern "C" fn sg_program_name(p: &mut Player) -> *const u8 {
    p.message[..8].copy_from_slice(&p.engine.program_name());
    p.message[8] = 0;
    p.message.as_ptr()
}
#[no_mangle]
pub extern "C" fn sg_set_rate(p: &mut Player, hz: u32) -> u32 {
    p.engine.set_rate(hz).err().unwrap_or(0)
}

// The sequence interpreter at 0x14dab8 stores the selected phoneme at
// voice + 0x22. Never touch the fault latch when no voice is allocated.
#[no_mangle]
pub extern "C" fn sg_phoneme(p: &Player) -> u32 {
    let e = &p.engine;
    let address = e.m4(super::B + 0x13ccdc);
    let offset = address.wrapping_sub(super::B) as usize;
    e.mem.get(offset.saturating_add(0x22)).copied().unwrap_or(0) as u32
}

#[repr(C)]
pub struct Monitor {
    peaks: [u16; 16],
    gains: [u16; 2],
    phone: u16,
    controls: [u16; 4],
    length: u16,
    sequence: [u8; 128],
    part: u16,
}

#[no_mangle]
pub extern "C" fn sg_meter_enable(p: &mut Player, enabled: u32) {
    p.engine.monitor = enabled != 0;
    p.engine.peaks.fill(0);
}

#[no_mangle]
pub extern "C" fn sg_monitor(p: &mut Player, channel: u32) -> *const Monitor {
    if channel >= 16 { return std::ptr::null(); }
    p.view.peaks = std::mem::take(&mut p.engine.peaks);
    p.view.phone = sg_phoneme(p) as u16;
    p.view.controls = p.controls[channel as usize];
    for i in 0..2 {
        p.view.gains[i] = p.engine.m2(super::B + 0x14154c + i as u32 * 4) as u16;
    }
    &p.view
}
