//! Reducing traced rays to a summary as they are traced, so that no record is kept per ray:
//! fate counts, the moments of the landing points (centroid, RMS spot) and an image-plane
//! grid of ray counts. Used by `trace_batch` for streamed traces and by its `mode: "plaid"`.
//!
//! The sums are double-doubles (two f64 words, about 32 digits), so 10¹⁰ landing points a
//! few micrometers apart at a field height of tens of millimeters still give the spot's
//! RMS to f64 accuracy: Σx² and (Σx)²/n agree in their leading digits and only their
//! difference is wanted.
use crate::batch::{BatchRay, Stop};
use crate::hprec::Dd;
use std::sync::atomic::{AtomicU64, Ordering};

/// Σ1, Σx, Σy, Σx², Σy² of landing points.
#[derive(Clone, Copy, Debug)]
pub struct Moments {
    pub n: u64,
    pub sx: Dd,
    pub sy: Dd,
    pub sxx: Dd,
    pub syy: Dd,
}

impl Default for Moments {
    fn default() -> Self {
        let z = Dd::new(0.0, 0.0);
        Moments { n: 0, sx: z, sy: z, sxx: z, syy: z }
    }
}

fn dd(v: (f64, f64)) -> Dd {
    Dd::new(v.0, 0.0) + Dd::new(v.1, 0.0)
}

impl Moments {
    /// Add one landing point, each coordinate as (hi, lo).
    #[inline]
    pub fn add(&mut self, x: (f64, f64), y: (f64, f64)) {
        let (x, y) = (dd(x), dd(y));
        self.n += 1;
        self.sx = self.sx + x;
        self.sy = self.sy + y;
        self.sxx = self.sxx + x.sqr();
        self.syy = self.syy + y.sqr();
    }
    pub fn merge(&mut self, o: &Moments) {
        self.n += o.n;
        self.sx = self.sx + o.sx;
        self.sy = self.sy + o.sy;
        self.sxx = self.sxx + o.sxx;
        self.syy = self.syy + o.syy;
    }
    /// Add `n` points given by their sums about a reference point: Σ(x − x₀), Σ(y − y₀),
    /// Σ(x − x₀)², Σ(y − y₀)² (what the GPU's reduce pass returns for a block of rays).
    pub fn add_about(&mut self, n: u64, x0: (f64, f64), y0: (f64, f64), s: [(f64, f64); 4]) {
        if n == 0 {
            return;
        }
        let nn = Dd::new(n as f64, 0.0);
        let two = Dd::new(2.0, 0.0);
        let (x0, y0) = (dd(x0), dd(y0));
        let [sdx, sdy, sdxx, sdyy] = s.map(dd);
        self.n += n;
        self.sx = self.sx + nn * x0 + sdx;
        self.sy = self.sy + nn * y0 + sdy;
        self.sxx = self.sxx + nn * x0.sqr() + two * x0 * sdx + sdxx;
        self.syy = self.syy + nn * y0.sqr() + two * y0 * sdy + sdyy;
    }
    /// The centroid (mm); `None` without points.
    pub fn centroid(&self) -> Option<(f64, f64)> {
        (self.n > 0).then(|| {
            let n = Dd::new(self.n as f64, 0.0);
            ((self.sx / n).hi, (self.sy / n).hi)
        })
    }
    /// RMS distance from the centroid (mm); `None` without points.
    pub fn rms(&self) -> Option<f64> {
        (self.n > 0).then(|| {
            let n = Dd::new(self.n as f64, 0.0);
            let (cx, cy) = (self.sx / n, self.sy / n);
            let var = (self.sxx + self.syy) / n - cx.sqr() - cy.sqr();
            var.hi.max(0.0).sqrt()
        })
    }
}

/// A grid of cells on the image surface's local x, y: `nx × ny` cells from `(x0, y0)` (the
/// lower-left corner), `1/inv_dx` by `1/inv_dy` mm each. A point on the upper or right edge is outside.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grid {
    pub nx: u32,
    pub ny: u32,
    pub x0: f64,
    pub y0: f64,
    pub inv_dx: f64,
    pub inv_dy: f64,
}

impl Grid {
    pub fn cells(&self) -> usize {
        self.nx as usize * self.ny as usize
    }
    /// The cell of a point (row-major from the lower-left corner), or `None` outside the grid.
    #[inline]
    pub fn cell(&self, x: f64, y: f64) -> Option<usize> {
        let (u, v) = ((x - self.x0) * self.inv_dx, (y - self.y0) * self.inv_dy);
        if u >= 0.0 && v >= 0.0 && u < self.nx as f64 && v < self.ny as f64 {
            Some(v.floor() as usize * self.nx as usize + u.floor() as usize)
        } else {
            None
        }
    }
}

/// Units of transmission an image cell counts in: a cell's sum is a whole number of 2⁻²⁴, so
/// that threads and shader invocations may add to it in any order.
pub const WEIGHT_UNIT: f64 = 1.0 / 16777216.0;

/// Sums of the rays' polarization figures.
#[derive(Clone, Copy, Debug)]
pub struct PolSums {
    /// Rays with figures (they got through and met a surface).
    pub n: u64,
    /// Σ transmission of unpolarized light, Σ diattenuation.
    pub t: Dd,
    pub d: Dd,
    /// Rays with a retardance, and Σ of its square (degrees²).
    pub nr: u64,
    pub r2: Dd,
}

impl Default for PolSums {
    fn default() -> Self {
        let z = Dd::new(0.0, 0.0);
        PolSums { n: 0, t: z, d: z, nr: 0, r2: z }
    }
}

impl PolSums {
    /// Add one ray's transmission, diattenuation and retardance (degrees; not finite: none).
    #[inline]
    pub fn add(&mut self, t: f64, d: f64, ret: f64) {
        self.n += 1;
        self.t = self.t + Dd::new(t, 0.0);
        self.d = self.d + Dd::new(d, 0.0);
        if ret.is_finite() {
            self.nr += 1;
            self.r2 = self.r2 + Dd::new(ret, 0.0).sqr();
        }
    }
    pub fn merge(&mut self, o: &PolSums) {
        self.n += o.n;
        self.t = self.t + o.t;
        self.d = self.d + o.d;
        self.nr += o.nr;
        self.r2 = self.r2 + o.r2;
    }
    /// Mean transmission, mean diattenuation, RMS retardance (degrees); zeros without rays.
    pub fn means(&self) -> [f64; 3] {
        let n = Dd::new(self.n.max(1) as f64, 0.0);
        [(self.t / n).hi, (self.d / n).hi, (self.r2 / Dd::new(self.nr.max(1) as f64, 0.0)).hi.max(0.0).sqrt()]
    }
}

/// What a set of traced rays reduces to (the image grid's counts are kept beside it, shared).
#[derive(Clone, Copy, Debug, Default)]
pub struct Reduced {
    /// Rays by fate, indexed by [`Stop`].
    pub counts: [u64; 5],
    /// Landing points of the rays that got through.
    pub moments: Moments,
    /// Rays that got through and landed outside the grid.
    pub outside: u64,
    /// Polarization figures, when they are traced.
    pub pol: PolSums,
}

impl Reduced {
    /// Add one traced ray; with a grid, count it into its cell of `image` (counts commute, so
    /// threads may share the cells). With the ray's polarization figures (transmission, diattenuation, retardance
    /// in degrees), `image` holds a second count per cell after the first ones: the transmission, in [`WEIGHT_UNIT`]s.
    #[inline]
    pub fn add(&mut self, r: &BatchRay, fig: Option<[f64; 3]>, grid: Option<(&Grid, &[AtomicU64])>) {
        self.counts[r.stop as usize] += 1;
        if r.stop == Stop::Ok {
            self.moments.add(r.r[0], r.r[1]);
            if let Some([t, d, ret]) = fig {
                self.pol.add(t, d, ret);
            }
            if let Some((g, image)) = grid {
                match g.cell(r.r[0].0 + r.r[0].1, r.r[1].0 + r.r[1].1) {
                    Some(c) => {
                        image[c].fetch_add(1, Ordering::Relaxed);
                        if let Some([t, ..]) = fig {
                            image[g.cells() + c].fetch_add((t.clamp(0.0, 64.0) / WEIGHT_UNIT).round() as u64, Ordering::Relaxed);
                        }
                    }
                    None => self.outside += 1,
                }
            }
        }
    }
    pub fn merge(&mut self, o: &Reduced) {
        for (a, b) in self.counts.iter_mut().zip(o.counts) {
            *a += b;
        }
        self.moments.merge(&o.moments);
        self.outside += o.outside;
        self.pol.merge(&o.pol);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moments_keep_a_small_spot_far_off_axis() {
        // points 1e-7 mm apart at x = 1e3 mm: the naive Σx²/n − mean² in f64 has no digits left
        let mut m = Moments::default();
        let n = 100_000;
        for i in 0..n {
            let t = i as f64 / (n - 1) as f64 - 0.5;
            m.add((1e3 + 1e-7 * t, 0.0), (-2e3, 1e-7 * t));
        }
        let rms = m.rms().unwrap();
        // two uniform spreads of width 1e-7: variance 2 · (1e-7)²/12, up to the grid's (n+1)/(n−1)
        let want = (2.0 * 1e-14 / 12.0 * (n as f64 + 1.0) / (n as f64 - 1.0)).sqrt();
        // x keeps only f64's digits of 1e3 (1e-13 mm); y's low word carries the spread exactly
        assert!((rms - want).abs() < 2e-6 * want, "{rms} vs {want}");
        let (cx, cy) = m.centroid().unwrap();
        assert!((cx - 1e3).abs() < 1e-12 && (cy + 2e3).abs() < 1e-12);
    }

    #[test]
    fn sums_about_a_reference_equal_direct_sums() {
        let pts: Vec<(f64, f64)> = (0..1000).map(|i| (12.5 + 1e-3 * ((i * 37 % 101) as f64 - 50.0), -7.25 + 2e-3 * ((i * 53 % 97) as f64 - 48.0))).collect();
        let mut a = Moments::default();
        for p in &pts {
            a.add((p.0, 0.0), (p.1, 0.0));
        }
        let mut b = Moments::default();
        for block in pts.chunks(64) {
            let (x0, y0) = block[0];
            let mut s = [0.0f64; 4];
            for p in block {
                let (dx, dy) = (p.0 - x0, p.1 - y0);
                s[0] += dx;
                s[1] += dy;
                s[2] += dx * dx;
                s[3] += dy * dy;
            }
            b.add_about(block.len() as u64, (x0, 0.0), (y0, 0.0), s.map(|v| (v, 0.0)));
        }
        assert_eq!(a.n, b.n);
        assert!((a.rms().unwrap() - b.rms().unwrap()).abs() < 1e-12 * a.rms().unwrap());
        let (ca, cb) = (a.centroid().unwrap(), b.centroid().unwrap());
        assert!((ca.0 - cb.0).abs() < 1e-14 && (ca.1 - cb.1).abs() < 1e-14);
    }

    #[test]
    fn grid_cells() {
        let g = Grid { nx: 4, ny: 2, x0: -2.0, y0: 0.0, inv_dx: 1.0, inv_dy: 2.0 };
        assert_eq!(g.cell(-2.0, 0.0), Some(0));
        assert_eq!(g.cell(1.999, 0.99), Some(7));
        assert_eq!(g.cell(2.0, 0.5), None);
        assert_eq!(g.cell(0.0, -1e-9), None);
        assert_eq!(g.cell(f64::NAN, 0.5), None);
    }
}
