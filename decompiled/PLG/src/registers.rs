use crate::{Frame, dx::Ymp706};

#[unsafe(no_mangle)]
extern "C" fn dx_new() -> *mut Ymp706 {
    Box::into_raw(Box::<Ymp706>::default())
}
#[unsafe(no_mangle)]
unsafe extern "C" fn dx_drop(chip: *mut Ymp706) {
    drop(unsafe { Box::from_raw(chip) });
}
#[unsafe(no_mangle)]
extern "C" fn dx_write(chip: &mut Ymp706, addr: u32, value: u8) {
    match addr {
        0..=1023 => chip.write(addr as usize, value),
        1024 => chip.set_decay(value),
        _ => {}
    }
}
#[unsafe(no_mangle)]
unsafe extern "C" fn dx_render(chip: &mut Ymp706, out: *mut Frame, len: usize) {
    for frame in unsafe { std::slice::from_raw_parts_mut(out, len) } {
        *frame = chip.sample().1;
    }
}
