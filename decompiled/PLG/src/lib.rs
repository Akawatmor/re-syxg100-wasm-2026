//! 44.1 kHz PLG board models. See LICENSE and README.md.
pub mod an;
pub mod dx;
pub type Frame = [[f32; 2]; 4];
pub trait Board {
    fn reset(&mut self);
    fn send(&mut self, msg: &[u8]);
    fn sample(&mut self) -> (bool, Frame);
}

#[cfg(feature = "firmware")]
mod firmware;
#[cfg(all(target_os = "emscripten", feature = "firmware"))]
mod web;
