use crate::{Board, an::An};
struct Card(Box<dyn Board>);
#[unsafe(no_mangle)]
unsafe extern "C" fn plg_open(dx: u32, p: *const u8, len: usize) -> *mut Card {
    if p.is_null() || !matches!(len, 21520 | 1048576) {
        return std::ptr::null_mut();
    }
    let bytes = unsafe { std::slice::from_raw_parts(p, len) };
    let b: Result<Box<dyn Board>, String> = match (dx, len) {
        #[cfg(feature = "firmware")]
        (1, 1048576) => crate::dx::Dx::from_rom(bytes.to_vec()).map(|b| Box::new(b) as _),
        #[cfg(feature = "firmware")]
        (0, 1048576) => An::from_rom(bytes.to_vec()).map(|b| Box::new(b) as _),
        (0, 21520) => An::from_bank(bytes).map(|b| Box::new(b) as _),
        _ => return std::ptr::null_mut(),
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
