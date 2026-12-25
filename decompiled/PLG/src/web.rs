use crate::{Board, an::An, dx::Dx};
struct Card(Box<dyn Board>);
#[unsafe(no_mangle)]
unsafe extern "C" fn plg_open(dx: u32, p: *const u8, len: usize) -> *mut Card {
    if len != 1048576 {
        return std::ptr::null_mut();
    }
    let rom = unsafe { std::slice::from_raw_parts(p, len) }.to_vec();
    let b: Result<Box<dyn Board>, String> = if dx == 1 {
        Dx::from_rom(rom).map(|b| Box::new(b) as _)
    } else {
        An::from_rom(rom).map(|b| Box::new(b) as _)
    };
    b.map(|b| Box::into_raw(Box::new(Card(b))))
        .unwrap_or(std::ptr::null_mut())
}
#[unsafe(no_mangle)]
unsafe extern "C" fn plg_drop(c: *mut Card) {
    drop(unsafe { Box::from_raw(c) })
}
#[unsafe(no_mangle)]
extern "C" fn plg_reset(c: &mut Card) {
    c.0.reset()
}
#[unsafe(no_mangle)]
unsafe extern "C" fn plg_send(c: &mut Card, p: *const u8, len: usize) {
    c.0.send(unsafe { std::slice::from_raw_parts(p, len) })
}
#[unsafe(no_mangle)]
unsafe extern "C" fn plg_render(c: &mut Card, out: *mut crate::Frame, len: usize) {
    for frame in unsafe { std::slice::from_raw_parts_mut(out, len) } {
        *frame = c.0.sample().1
    }
}
