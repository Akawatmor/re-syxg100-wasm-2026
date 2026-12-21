use super::{Engine, FACTORY};
pub struct Player {
    engine: Engine,
    buffer: [i16; 16384],
    message: [u8; 65536],
}
#[no_mangle]
pub extern "C" fn sg_create(rate: u32) -> *mut Player {
    match Engine::new(rate, FACTORY) {
        Ok(engine) => Box::into_raw(Box::new(Player {
            engine,
            buffer: [0; 16384],
            message: [0; 65536],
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
    p.engine.midi(msg).err().unwrap_or(0)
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
    p.engine.sysex(&p.message[..n]).err().unwrap_or(0)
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
