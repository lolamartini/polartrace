//! A monotonic clock for timings that also builds for `wasm32-unknown-unknown`.
//!
//! `std::time::Instant::now()` panics on that target (it has no clock), so there
//! every [`Instant`] reports zero elapsed time: timings read 0 ms and the
//! auto-parallel rule in [`crate::par`] stays serial, as it must without threads.

#[cfg(not(all(target_arch = "wasm32", target_os = "unknown")))]
pub use std::time::Instant;

#[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
#[derive(Clone, Copy, Debug)]
pub struct Instant;

#[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
impl Instant {
    pub fn now() -> Self {
        Instant
    }
    pub fn elapsed(&self) -> std::time::Duration {
        std::time::Duration::ZERO
    }
}
