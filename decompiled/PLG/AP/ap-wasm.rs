//! One isolated SWX00 register renderer per WebAssembly instance.
mod ap;
struct Chip {
    lanes: [ap::Lane; 32],
    rom: Vec<u8>,
    out: [i32; 256],
}
#[unsafe(no_mangle)]
fn ap_new() -> *mut Chip {
    Box::into_raw(Box::new(Chip {
        lanes: Default::default(),
        rom: vec![0; 1 << 24],
        out: [0; 256],
    }))
}
#[unsafe(no_mangle)]
fn ap_rom(c: &mut Chip) -> *mut u8 {
    c.rom.as_mut_ptr()
}
#[unsafe(no_mangle)]
fn ap_write(c: &mut Chip, ch: usize, slot: usize, data: u16) {
    c.lanes[ch].write(slot, data)
}
#[unsafe(no_mangle)]
fn ap_render(c: &mut Chip, n: usize) -> *const i32 {
    for pair in c.out[..n * 2].chunks_exact_mut(2) {
        let mut l = 0i32;
        let mut r = 0i32;
        for lane in &mut c.lanes {
            let [x, y] = lane.frame(&c.rom);
            l = l.wrapping_add(x);
            r = r.wrapping_add(y)
        }
        pair[0] = l >> 8;
        pair[1] = r >> 8;
    }
    c.out.as_ptr()
}
#[unsafe(no_mangle)]
unsafe fn ap_drop(c: *mut Chip) {
    drop(unsafe { Box::from_raw(c) })
}

