//! CPU parallelism for independent work (rays, fields, wavelengths, trials,
//! candidates, scan points), with an automatic choice.
//!
//! Every loop over independent items goes through [`map`] / [`map_range`].
//! Results are always returned in item order, so a parallel run is
//! bit-identical to a serial one; random draws use per-item streams.
//!
//! Modes (`set_mode`, from a request's `parallel`):
//! * `Off` — serial;
//! * `On` — parallel whenever there are two or more items and threads;
//! * `Auto` (default) — the first item is run serially and timed; the serial
//!   total is predicted as n × that time, the parallel time as
//!   n × t / threads + the measured thread start-up cost (calibrated once per
//!   process), and the loop goes parallel only when that saves at least 20 %
//!   and 0.2 ms. A loop already running on a worker thread stays serial (the
//!   outer loop has the threads).
//!
//! Every decision is recorded; [`report`] summarises them for a request.
use rayon::prelude::*;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use crate::clock::Instant;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Off,
    On,
    Auto,
}

static MODE: AtomicUsize = AtomicUsize::new(2);
static THREADS: AtomicUsize = AtomicUsize::new(0);

pub fn set_mode(m: Mode, threads: usize) {
    MODE.store(match m { Mode::Off => 0, Mode::On => 1, Mode::Auto => 2 }, Ordering::Relaxed);
    THREADS.store(threads, Ordering::Relaxed);
}
pub fn mode() -> Mode {
    match MODE.load(Ordering::Relaxed) {
        0 => Mode::Off,
        1 => Mode::On,
        _ => Mode::Auto,
    }
}
/// Hardware threads available to the process.
pub fn available() -> usize {
    if cfg!(target_arch = "wasm32") {
        return 1;
    }
    static N: OnceLock<usize> = OnceLock::new();
    *N.get_or_init(|| std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1))
}
/// Threads a parallel loop uses (the request's `threads`, capped at the hardware).
pub fn threads() -> usize {
    let t = THREADS.load(Ordering::Relaxed);
    let a = available();
    if t == 0 { a } else { t.min(a).max(1) }
}

fn pool(n: usize) -> Option<&'static rayon::ThreadPool> {
    static POOLS: OnceLock<Mutex<Vec<(usize, &'static rayon::ThreadPool)>>> = OnceLock::new();
    if n >= available() {
        return None; // the global pool
    }
    let m = POOLS.get_or_init(|| Mutex::new(vec![]));
    let mut g = m.lock().unwrap();
    if let Some((_, p)) = g.iter().find(|(k, _)| *k == n) {
        return Some(p);
    }
    let p: &'static rayon::ThreadPool = Box::leak(Box::new(rayon::ThreadPoolBuilder::new().num_threads(n).build().ok()?));
    g.push((n, p));
    Some(p)
}

/// Measured cost (ns) of starting a parallel loop on `threads()` threads and
/// waiting for it, for trivial work; calibrated once.
pub fn startup_ns() -> f64 {
    static S: OnceLock<f64> = OnceLock::new();
    *S.get_or_init(|| {
        if available() < 2 {
            return f64::INFINITY;
        }
        let n = available() * 4;
        let mut best = f64::INFINITY;
        for _ in 0..5 {
            let t0 = Instant::now();
            let v: Vec<usize> = (0..n).into_par_iter().map(|i| i * 2).collect();
            std::hint::black_box(v);
            best = best.min(t0.elapsed().as_nanos() as f64);
        }
        best.max(1_000.0)
    })
}

#[derive(Default, Clone, Debug)]
pub struct Stats {
    pub loops_parallel: u64,
    pub loops_serial: u64,
    pub items_parallel: u64,
    pub items_serial: u64,
    pub predicted_serial_ns: f64,
    pub predicted_parallel_ns: f64,
}
static ST_LP: AtomicU64 = AtomicU64::new(0);
static ST_LS: AtomicU64 = AtomicU64::new(0);
static ST_IP: AtomicU64 = AtomicU64::new(0);
static ST_IS: AtomicU64 = AtomicU64::new(0);
static ST_PS: AtomicU64 = AtomicU64::new(0);
static ST_PP: AtomicU64 = AtomicU64::new(0);

pub fn reset_stats() {
    for a in [&ST_LP, &ST_LS, &ST_IP, &ST_IS, &ST_PS, &ST_PP] {
        a.store(0, Ordering::Relaxed);
    }
}
pub fn stats() -> Stats {
    Stats {
        loops_parallel: ST_LP.load(Ordering::Relaxed),
        loops_serial: ST_LS.load(Ordering::Relaxed),
        items_parallel: ST_IP.load(Ordering::Relaxed),
        items_serial: ST_IS.load(Ordering::Relaxed),
        predicted_serial_ns: ST_PS.load(Ordering::Relaxed) as f64,
        predicted_parallel_ns: ST_PP.load(Ordering::Relaxed) as f64,
    }
}
fn record(par: bool, n: usize, ps: f64, pp: f64) {
    if par {
        ST_LP.fetch_add(1, Ordering::Relaxed);
        ST_IP.fetch_add(n as u64, Ordering::Relaxed);
    } else {
        ST_LS.fetch_add(1, Ordering::Relaxed);
        ST_IS.fetch_add(n as u64, Ordering::Relaxed);
    }
    if ps.is_finite() {
        ST_PS.fetch_add(ps as u64, Ordering::Relaxed);
        ST_PP.fetch_add(if pp.is_finite() { pp } else { ps } as u64, Ordering::Relaxed);
    }
}

/// The auto rule: is a loop of `n` items, each taking about `item_ns`, worth running in parallel?
/// Returns (parallel?, predicted serial ns, predicted parallel ns).
pub fn predict(n: usize, item_ns: f64) -> (bool, f64, f64) {
    let th = threads();
    let ps = n as f64 * item_ns;
    if th < 2 || n < 2 {
        return (false, ps, f64::INFINITY);
    }
    let eff = (th.min(n)) as f64;
    let pp = n as f64 * item_ns / eff + startup_ns();
    (pp < 0.8 * ps && ps - pp > 200_000.0, ps, pp)
}

/// Map `f` over `0..n` (results in order), serially or in parallel per the mode.
pub fn map_range<R: Send>(n: usize, f: impl Fn(usize) -> R + Sync + Send) -> Vec<R> {
    if n == 0 {
        return vec![];
    }
    let nested = rayon::current_thread_index().is_some();
    let m = mode();
    let th = threads();
    if m == Mode::Off || th < 2 || n < 2 || (m == Mode::Auto && nested) {
        record(false, n, f64::NAN, f64::NAN);
        return (0..n).map(&f).collect();
    }
    if m == Mode::On {
        record(true, n, f64::NAN, f64::NAN);
        return run_par(n, 0, &f, Vec::with_capacity(n));
    }
    // auto: time the first item, then decide for the rest
    let t0 = Instant::now();
    let first = f(0);
    let dt = t0.elapsed().as_nanos() as f64;
    let (par, ps, pp) = predict(n - 1, dt);
    record(par, n, ps + dt, if par { pp + dt } else { ps + dt });
    let mut out = Vec::with_capacity(n);
    out.push(first);
    if par {
        run_par(n, 1, &f, out)
    } else {
        out.extend((1..n).map(&f));
        out
    }
}

fn run_par<R: Send>(n: usize, from: usize, f: &(impl Fn(usize) -> R + Sync + Send), mut out: Vec<R>) -> Vec<R> {
    let go = || (from..n).into_par_iter().map(f).collect::<Vec<R>>();
    let rest = match pool(threads()) {
        Some(p) => p.install(go),
        None => go(),
    };
    out.extend(rest);
    out
}

/// Fill `out` in place, `block` items at a time: `f(first index, block)`. Across the threads
/// unless the mode is `Off` or the caller already runs on a worker thread; the result does not
/// depend on which.
pub fn fill<T: Send>(out: &mut [T], block: usize, f: impl Fn(usize, &mut [T]) + Sync + Send) {
    let block = block.max(1);
    let nested = rayon::current_thread_index().is_some();
    let th = threads();
    if mode() == Mode::Off || th < 2 || out.len() <= block || nested {
        record(false, out.len().div_ceil(block), f64::NAN, f64::NAN);
        out.chunks_mut(block).enumerate().for_each(|(b, ch)| f(b * block, ch));
        return;
    }
    record(true, out.len().div_ceil(block), f64::NAN, f64::NAN);
    let mut go = || out.par_chunks_mut(block).enumerate().for_each(|(b, ch)| f(b * block, ch));
    match pool(th) {
        Some(p) => p.install(go),
        None => go(),
    }
}

/// Map `f` over a slice (results in order), serially or in parallel per the mode.
pub fn map<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> R + Sync + Send) -> Vec<R> {
    map_range(items.len(), |i| f(&items[i]))
}

/// A per-item random seed: the same in both engines (u32 arithmetic), so
/// item `k` draws the same numbers however the items are scheduled.
pub fn item_seed(seed: u32, k: u32) -> u32 {
    let mut z = seed.wrapping_add(k.wrapping_mul(0x9E37_79B9));
    z = (z ^ (z >> 16)).wrapping_mul(0x85EB_CA6B);
    z = (z ^ (z >> 13)).wrapping_mul(0xC2B2_AE35);
    z ^ (z >> 16)
}
