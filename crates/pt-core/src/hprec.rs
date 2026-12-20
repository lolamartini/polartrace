//! Floating-point types for the batch tracer ([`crate::batch`]): plain `f32` and
//! `f64`, and multi-component ("expansion") types that hold a number as an
//! unevaluated sum of non-overlapping floats:
//!
//! | type | parts | significand | exponent range | where |
//! |---|---|---|---|---|
//! | [`f32`] | 1 × f32 | 24 bits | f32 (~1e±38) | CPU, GPU |
//! | [`Df`] (`df64`) | 2 × f32 | ~48 bits | f32 | CPU, GPU |
//! | [`f64`] | 1 × f64 | 53 bits | f64 (~1e±308) | CPU |
//! | [`Qf`] (`qf128`) | 4 × f32 | ~96 bits | f32 | CPU, GPU |
//! | [`Dd`] (`dd`) | 2 × f64 | ~106 bits | f64 | CPU |
//!
//! The algorithms are those of Hida, Li and Bailey ("Algorithms for quad-double
//! precision floating point arithmetic", ARITH-15, 2001) built on Dekker's and
//! Knuth's error-free transformations (`two_sum`, `split`, `two_prod`). `Df` and
//! `Qf` do exactly what the WGSL kernels of the `pt-gpu` crate do, so the CPU
//! runs are the reference the GPU runs are checked against.
//!
//! The f32-based types keep the f32 exponent range: a part below ~1e-38 is lost
//! (and flushed to zero on most GPUs), so a value under ~1e-16 (`Qf`) or
//! ~1e-31 (`Df`) carries fewer bits than the table says.
use std::ops::{Add, Div, Mul, Neg, Sub};

/// Arithmetic the batch tracer needs.
pub trait Real: Copy + Send + Sync + Add<Output = Self> + Sub<Output = Self> + Mul<Output = Self> + Div<Output = Self> + Neg<Output = Self> {
    /// Name used in requests (`precision`).
    const NAME: &'static str;
    /// Unit roundoff (relative precision of one operation, about).
    const EPS: f64;
    fn from_f64(x: f64) -> Self;
    /// The value rounded to f64 (for decisions: signs, tolerances, apertures).
    fn approx(self) -> f64;
    /// The value as a double-double `(hi, lo)`, exact for every type here.
    fn to_dd(self) -> (f64, f64);
    fn sqrt(self) -> Self;
    #[inline]
    fn zero() -> Self {
        Self::from_f64(0.0)
    }
    #[inline]
    fn abs(self) -> Self {
        if self.approx() < 0.0 { -self } else { self }
    }
    /// Below this argument `exp` gives 0 (the type's smallest normal number is near).
    const MIN_EXP: f64 = -87.0;
    /// The double-double constant `hi + lo`, as closely as the type holds it.
    #[inline]
    fn from_dd(hi: f64, lo: f64) -> Self {
        Self::from_f64(hi) + Self::from_f64(lo)
    }
    /// `(sin x, cos x)`, by [`sin_cos_series`] (the GPU kernels do the same).
    fn sin_cos(self) -> (Self, Self) {
        sin_cos_series(self)
    }
    /// `exp x`, by [`exp_series`] (the GPU kernels do the same).
    fn exp(self) -> Self {
        exp_series(self)
    }
    /// `ln x`, by [`ln_halley`] (the GPU kernels do the same).
    fn ln(self) -> Self {
        ln_halley(self)
    }
}

/// π/2 and ln 2 as double-doubles (hi + lo, within 2⁻¹⁰⁶ relative), and 2π.
pub const PIO2: (f64, f64) = (std::f64::consts::FRAC_PI_2, 6.123233995736766e-17);
pub const LN2: (f64, f64) = (std::f64::consts::LN_2, 2.3190468138462996e-17);
pub const TWO_PI: (f64, f64) = (std::f64::consts::TAU, 2.4492935982947064e-16);

/// `(sin x, cos x)` in any [`Real`]: x = kπ/2 + r with |r| ≤ π/4 (π/2 as a
/// double-double, so the reduction is good to ~10⁻³² for the |x| ≲ 10³ the
/// tracer meets), then the Taylor series of both until a term falls below
/// 10⁻² of the unit roundoff, then the quadrant. Writing it out (rather than
/// using a library `sin`) keeps the CPU and GPU results identical: a GPU's own
/// `sin` is only specified to about 2⁻¹¹.
pub fn sin_cos_series<R: Real>(x: R) -> (R, R) {
    let f = R::from_f64;
    let k = (x.approx() / std::f64::consts::FRAC_PI_2).round();
    if !(k.abs() < 1.0e6) {
        let nan = f(f64::NAN);
        return (nan, nan);
    }
    let r = x - f(k) * R::from_dd(PIO2.0, PIO2.1);
    let r2 = r * r;
    let (mut s, mut c, mut ts, mut tc) = (r, f(1.0), r, f(1.0));
    let tiny = R::EPS * 1e-2;
    for n in 1..30u32 {
        let m = 2.0 * n as f64;
        tc = -(tc * r2) / f((m - 1.0) * m);
        ts = -(ts * r2) / f(m * (m + 1.0));
        c = c + tc;
        s = s + ts;
        // |cos term| ≥ |sin term| once |r| < 1
        if tc.approx().abs() <= tiny {
            break;
        }
    }
    match (k as i64).rem_euclid(4) {
        0 => (s, c),
        1 => (c, -s),
        2 => (-s, -c),
        _ => (-c, s),
    }
}

/// `exp x` in any [`Real`]: x = m ln 2 + r with |r| ≤ ln2/2 (ln 2 as a
/// double-double), the Taylor series of e^r until a term falls below 10⁻² of
/// the unit roundoff, times 2^m (exact). 0 below [`Real::MIN_EXP`], ∞ above its negative.
pub fn exp_series<R: Real>(x: R) -> R {
    let f = R::from_f64;
    let a = x.approx();
    if a < R::MIN_EXP {
        return R::zero();
    }
    if a > -R::MIN_EXP {
        return f(f64::INFINITY);
    }
    if a.is_nan() {
        return f(f64::NAN);
    }
    let m = (a / std::f64::consts::LN_2).round();
    let r = x - f(m) * R::from_dd(LN2.0, LN2.1);
    let (mut s, mut t) = (f(1.0), f(1.0));
    let tiny = R::EPS * 1e-2;
    for n in 1..40u32 {
        t = t * r / f(n as f64);
        s = s + t;
        if t.approx().abs() <= tiny {
            break;
        }
    }
    s * f(2f64.powi(m as i32))
}

/// `ln x` in any [`Real`]: the f64 logarithm (on the GPU, the f32 one) refined by two Halley steps
/// y ← y + 2(x − eʸ)/(x + eʸ), each of which triples the correct bits (2¹⁰ ≥ 189 bits from f32's 21).
/// −∞ at 0, NaN below.
pub fn ln_halley<R: Real>(x: R) -> R {
    let f = R::from_f64;
    let a = x.approx();
    if !(a > 0.0) {
        return f(if a == 0.0 { f64::NEG_INFINITY } else { f64::NAN });
    }
    let mut y = f(a.ln());
    for _ in 0..2 {
        let e = y.exp();
        y = y + f(2.0) * (x - e) / (x + e);
    }
    y
}

impl Real for f64 {
    const NAME: &'static str = "f64";
    const EPS: f64 = f64::EPSILON / 2.0;
    #[inline]
    fn from_f64(x: f64) -> Self {
        x
    }
    #[inline]
    fn approx(self) -> f64 {
        self
    }
    #[inline]
    fn to_dd(self) -> (f64, f64) {
        (self, 0.0)
    }
    #[inline]
    fn sqrt(self) -> Self {
        f64::sqrt(self)
    }
    const MIN_EXP: f64 = -708.0;
    #[inline]
    fn from_dd(hi: f64, lo: f64) -> Self {
        hi + lo
    }
    #[inline]
    fn sin_cos(self) -> (Self, Self) {
        f64::sin_cos(self)
    }
    #[inline]
    fn exp(self) -> Self {
        f64::exp(self)
    }
    #[inline]
    fn ln(self) -> Self {
        f64::ln(self)
    }
}

impl Real for f32 {
    const NAME: &'static str = "f32";
    const EPS: f64 = f32::EPSILON as f64 / 2.0;
    #[inline]
    fn from_f64(x: f64) -> Self {
        x as f32
    }
    #[inline]
    fn approx(self) -> f64 {
        self as f64
    }
    #[inline]
    fn to_dd(self) -> (f64, f64) {
        (self as f64, 0.0)
    }
    #[inline]
    fn sqrt(self) -> Self {
        f32::sqrt(self)
    }
}

/// Error-free transformations, written once for f32 and f64.
macro_rules! eft {
    ($m:ident, $t:ty, $split:expr) => {
        pub mod $m {
            /// `a + b = s + e` exactly (Knuth).
            #[inline]
            pub fn two_sum(a: $t, b: $t) -> ($t, $t) {
                let s = a + b;
                let bb = s - a;
                (s, (a - (s - bb)) + (b - bb))
            }
            /// `a + b = s + e` exactly when `|a| ≥ |b|` (Dekker).
            #[inline]
            pub fn quick_two_sum(a: $t, b: $t) -> ($t, $t) {
                let s = a + b;
                (s, b - (s - a))
            }
            /// `a = hi + lo` with each half holding half the significand (Veltkamp).
            #[inline]
            pub fn split(a: $t) -> ($t, $t) {
                let t = $split * a;
                let hi = t - (t - a);
                (hi, a - hi)
            }
            /// `a · b = p + e` exactly (Dekker; no fused multiply–add needed).
            #[inline]
            pub fn two_prod(a: $t, b: $t) -> ($t, $t) {
                let p = a * b;
                let (ah, al) = split(a);
                let (bh, bl) = split(b);
                (p, ((ah * bh - p) + ah * bl + al * bh) + al * bl)
            }
            /// `a + b + c` → three non-overlapping parts, in place (Hida et al.).
            #[inline]
            pub fn three_sum(a: &mut $t, b: &mut $t, c: &mut $t) {
                let (t1, t2) = two_sum(*a, *b);
                let (s, t3) = two_sum(*c, t1);
                *a = s;
                let (u, v) = two_sum(t2, t3);
                *b = u;
                *c = v;
            }
            /// As [`three_sum`], keeping only two parts.
            #[inline]
            pub fn three_sum2(a: &mut $t, b: &mut $t, c: $t) {
                let (t1, t2) = two_sum(*a, *b);
                let (s, t3) = two_sum(c, t1);
                *a = s;
                *b = t2 + t3;
            }
        }
    };
}
eft!(ef32, f32, 4097.0f32);
eft!(ef64, f64, 134_217_729.0f64);

/// Double-word arithmetic (Dekker / QD `dd_real`), for both word sizes.
macro_rules! double_word {
    ($name:ident, $t:ty, $m:ident, $doc:expr) => {
        #[doc = $doc]
        #[derive(Clone, Copy, Debug, Default, PartialEq)]
        pub struct $name {
            pub hi: $t,
            pub lo: $t,
        }
        impl $name {
            #[inline]
            pub fn new(hi: $t, lo: $t) -> Self {
                let (h, l) = $m::quick_two_sum(hi, lo);
                $name { hi: h, lo: l }
            }
            #[inline]
            pub fn from_word(x: $t) -> Self {
                $name { hi: x, lo: 0.0 }
            }
            /// Product with one word.
            #[inline]
            pub fn mul_word(self, b: $t) -> Self {
                let (p1, p2) = $m::two_prod(self.hi, b);
                let (h, l) = $m::quick_two_sum(p1, p2 + self.lo * b);
                $name { hi: h, lo: l }
            }
            #[inline]
            pub fn sqr(self) -> Self {
                self * self
            }
        }
        impl Add for $name {
            type Output = Self;
            /// IEEE-style addition (accurate under cancellation).
            #[inline]
            fn add(self, b: Self) -> Self {
                let (s1, s2) = $m::two_sum(self.hi, b.hi);
                let (t1, t2) = $m::two_sum(self.lo, b.lo);
                let (s1, s2) = $m::quick_two_sum(s1, s2 + t1);
                let (h, l) = $m::quick_two_sum(s1, s2 + t2);
                $name { hi: h, lo: l }
            }
        }
        impl Neg for $name {
            type Output = Self;
            #[inline]
            fn neg(self) -> Self {
                $name { hi: -self.hi, lo: -self.lo }
            }
        }
        impl Sub for $name {
            type Output = Self;
            #[inline]
            fn sub(self, b: Self) -> Self {
                self + (-b)
            }
        }
        impl Mul for $name {
            type Output = Self;
            #[inline]
            fn mul(self, b: Self) -> Self {
                let (p1, p2) = $m::two_prod(self.hi, b.hi);
                let p2 = p2 + (self.hi * b.lo + self.lo * b.hi);
                let (h, l) = $m::quick_two_sum(p1, p2);
                $name { hi: h, lo: l }
            }
        }
        impl Div for $name {
            type Output = Self;
            /// Long division with three quotient words; each residual is computed
            /// exactly enough that an approximate first quotient (as a GPU's
            /// division gives) is corrected.
            #[inline]
            fn div(self, b: Self) -> Self {
                let q1 = self.hi / b.hi;
                let r = self - b.mul_word(q1);
                let q2 = r.hi / b.hi;
                let r = r - b.mul_word(q2);
                let q3 = r.hi / b.hi;
                let (q1, q2) = $m::quick_two_sum(q1, q2);
                $name { hi: q1, lo: q2 } + $name::from_word(q3)
            }
        }
    };
}
double_word!(Df, f32, ef32, "Double-float: two f32 words, ~48 bits (`df64`).");
double_word!(Dd, f64, ef64, "Double-double: two f64 words, ~106 bits (`dd`).");

impl Real for Df {
    const NAME: &'static str = "df64";
    const EPS: f64 = 3.552713678800501e-15; // 2^-48
    #[inline]
    fn from_f64(x: f64) -> Self {
        let hi = x as f32;
        let lo = (x - hi as f64) as f32;
        Df::new(hi, lo)
    }
    #[inline]
    fn approx(self) -> f64 {
        self.hi as f64 + self.lo as f64
    }
    #[inline]
    fn to_dd(self) -> (f64, f64) {
        ef64::two_sum(self.hi as f64, self.lo as f64)
    }
    /// Karp–Markstein: an f32 reciprocal square root, then two corrections
    /// (the second covers a first guess that is only ~22 bits, as on a GPU).
    fn sqrt(self) -> Self {
        if !(self.hi > 0.0) {
            return if self.hi == 0.0 { Df::default() } else { Df { hi: f32::NAN, lo: f32::NAN } };
        }
        let x = 1.0 / self.hi.sqrt();
        let ax = self.hi * x;
        let (h, l) = ef32::two_sum(ax, (self - Df::from_word(ax).sqr()).hi * (x * 0.5));
        let y = Df { hi: h, lo: l };
        y + Df::from_word((self - y.sqr()).hi * (0.5 / y.hi))
    }
}

impl Real for Dd {
    const NAME: &'static str = "dd";
    const MIN_EXP: f64 = -708.0;
    #[inline]
    fn from_dd(hi: f64, lo: f64) -> Self {
        Dd::new(hi, lo)
    }
    const EPS: f64 = 1.232595164407831e-32; // 2^-106
    #[inline]
    fn from_f64(x: f64) -> Self {
        Dd { hi: x, lo: 0.0 }
    }
    #[inline]
    fn approx(self) -> f64 {
        self.hi + self.lo
    }
    #[inline]
    fn to_dd(self) -> (f64, f64) {
        (self.hi, self.lo)
    }
    fn sqrt(self) -> Self {
        if !(self.hi > 0.0) {
            return if self.hi == 0.0 { Dd::default() } else { Dd { hi: f64::NAN, lo: f64::NAN } };
        }
        let x = 1.0 / self.hi.sqrt();
        let ax = self.hi * x;
        let (h, l) = ef64::two_sum(ax, (self - Dd::from_word(ax).sqr()).hi * (x * 0.5));
        let y = Dd { hi: h, lo: l };
        y + Dd::from_word((self - y.sqr()).hi * (0.5 / y.hi))
    }
}

/// Quad-float: four f32 words, ~96 bits (`qf128`). Hida–Li–Bailey quad-double
/// algorithms on f32 words ("sloppy" addition and multiplication, accurate
/// division).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Qf(pub [f32; 4]);

impl Qf {
    #[inline]
    pub fn from_word(x: f32) -> Self {
        Qf([x, 0.0, 0.0, 0.0])
    }

    /// Five overlapping terms → four words: a bottom-up pass of `quick_two_sum`
    /// (as QD's `renorm`), then a top-down pass of `two_sum`, which is exact
    /// whatever the sizes and needs no branches. (QD's second pass branches on
    /// zero words instead; on a GPU every such branch is a copy of the code at
    /// each of the thousands of places the arithmetic is inlined.)
    pub fn renorm(c0: f32, c1: f32, c2: f32, c3: f32, c4: f32) -> Qf {
        use ef32::quick_two_sum as q;
        use ef32::two_sum as t;
        if !c0.is_finite() {
            return Qf([c0, c1, c2, c3]);
        }
        let (s, c4) = q(c3, c4);
        let (s, c3) = q(c2, s);
        let (s, c2) = q(c1, s);
        let (c0, c1) = q(c0, s);
        let (s0, e) = t(c0, c1);
        let (s1, e) = t(e, c2);
        let (s2, e) = t(e, c3);
        Qf([s0, s1, s2, e + c4])
    }

    /// Product with one word (QD `qd_real * double`).
    pub fn mul_word(self, b: f32) -> Qf {
        use ef32::*;
        let a = self.0;
        let (p0, q0) = two_prod(a[0], b);
        let (p1, mut q1) = two_prod(a[1], b);
        let (mut p2, mut q2) = two_prod(a[2], b);
        let p3 = a[3] * b;
        let s0 = p0;
        let (s1, mut s2) = two_sum(q0, p1);
        three_sum(&mut s2, &mut q1, &mut p2);
        three_sum2(&mut q1, &mut q2, p3);
        let s3 = q1;
        let s4 = q2 + p2;
        Qf::renorm(s0, s1, s2, s3, s4)
    }
}

impl Neg for Qf {
    type Output = Qf;
    #[inline]
    fn neg(self) -> Qf {
        Qf([-self.0[0], -self.0[1], -self.0[2], -self.0[3]])
    }
}

impl Add for Qf {
    type Output = Qf;
    /// QD `sloppy_add`: error ≲ 2⁻⁹⁰·(|a| + |b|).
    fn add(self, b: Qf) -> Qf {
        use ef32::*;
        let (a, b) = (self.0, b.0);
        let (s0, t0) = two_sum(a[0], b[0]);
        let (s1, t1) = two_sum(a[1], b[1]);
        let (mut s2, mut t2) = two_sum(a[2], b[2]);
        let (mut s3, t3) = two_sum(a[3], b[3]);
        let (s1, mut t0) = two_sum(s1, t0);
        let mut t1 = t1;
        three_sum(&mut s2, &mut t0, &mut t1);
        three_sum2(&mut s3, &mut t0, t2);
        t2 = t0 + t1 + t3;
        Qf::renorm(s0, s1, s2, s3, t2)
    }
}

impl Sub for Qf {
    type Output = Qf;
    #[inline]
    fn sub(self, b: Qf) -> Qf {
        self + (-b)
    }
}

impl Mul for Qf {
    type Output = Qf;
    /// QD `sloppy_mul`: the O(ε⁴) cross terms are dropped.
    fn mul(self, b: Qf) -> Qf {
        use ef32::*;
        let (a, b) = (self.0, b.0);
        let (p0, q0) = two_prod(a[0], b[0]);
        let (mut p1, q1) = two_prod(a[0], b[1]);
        let (mut p2, q2) = two_prod(a[1], b[0]);
        let (mut p3, q3) = two_prod(a[0], b[2]);
        let (mut p4, q4) = two_prod(a[1], b[1]);
        let (mut p5, q5) = two_prod(a[2], b[0]);
        let (mut q0m, mut q1m, mut q2m) = (q0, q1, q2);
        three_sum(&mut p1, &mut p2, &mut q0m);
        three_sum(&mut p2, &mut q1m, &mut q2m);
        three_sum(&mut p3, &mut p4, &mut p5);
        let (s0, t0) = two_sum(p2, p3);
        let (s1, t1) = two_sum(q1m, p4);
        let mut s2 = q2m + p5;
        let (s1, t0) = two_sum(s1, t0);
        s2 += t0 + t1;
        let s1 = s1 + (a[0] * b[3] + a[1] * b[2] + a[2] * b[1] + a[3] * b[0] + q0m + q3 + q4 + q5);
        Qf::renorm(p0, p1, s0, s1, s2)
    }
}

impl Div for Qf {
    type Output = Qf;
    /// QD `accurate_div`: five quotient words, renormalised.
    fn div(self, b: Qf) -> Qf {
        let b0 = b.0[0];
        let q0 = self.0[0] / b0;
        let r = self - b.mul_word(q0);
        let q1 = r.0[0] / b0;
        let r = r - b.mul_word(q1);
        let q2 = r.0[0] / b0;
        let r = r - b.mul_word(q2);
        let q3 = r.0[0] / b0;
        let r = r - b.mul_word(q3);
        let q4 = r.0[0] / b0;
        Qf::renorm(q0, q1, q2, q3, q4)
    }
}

impl Real for Qf {
    const NAME: &'static str = "qf128";
    const EPS: f64 = 1.262_177_448_353_619e-29; // 2^-96
    fn from_f64(x: f64) -> Self {
        // an f64 has 53 bits: three f32 words hold it exactly
        let c0 = x as f32;
        let r1 = x - c0 as f64;
        let c1 = r1 as f32;
        let r2 = r1 - c1 as f64;
        let c2 = r2 as f32;
        let c3 = (r2 - c2 as f64) as f32;
        Qf::renorm(c0, c1, c2, c3, 0.0)
    }
    #[inline]
    fn approx(self) -> f64 {
        let (h, l) = self.to_dd();
        h + l
    }
    fn to_dd(self) -> (f64, f64) {
        let mut acc = Dd::default();
        for w in self.0.iter().rev() {
            acc = acc + Dd::from_word(*w as f64);
        }
        (acc.hi, acc.lo)
    }
    /// Newton on 1/√a (QD): an f32 guess, three corrections, then a·(1/√a).
    fn sqrt(self) -> Self {
        let a0 = self.0[0];
        if !(a0 > 0.0) {
            return if a0 == 0.0 { Qf::default() } else { Qf([f32::NAN; 4]) };
        }
        let h = self.mul_word(0.5);
        let mut r = Qf::from_word(1.0 / a0.sqrt());
        for _ in 0..3 {
            r = r + r * (Qf::from_word(0.5) - h * (r * r));
        }
        self * r
    }
}

/// Precisions the batch tracer offers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Precision {
    F32,
    Df64,
    F64,
    Qf128,
    Dd,
}

impl Precision {
    pub fn parse(s: &str) -> Result<Precision, String> {
        Ok(match s {
            "f32" => Precision::F32,
            "df64" => Precision::Df64,
            "f64" => Precision::F64,
            "qf128" => Precision::Qf128,
            "dd" => Precision::Dd,
            _ => return Err(format!("unknown precision '{s}' (f32, df64, f64, qf128, dd)")),
        })
    }
    pub fn name(self) -> &'static str {
        match self {
            Precision::F32 => f32::NAME,
            Precision::Df64 => Df::NAME,
            Precision::F64 => f64::NAME,
            Precision::Qf128 => Qf::NAME,
            Precision::Dd => Dd::NAME,
        }
    }
    /// Unit roundoff of the type.
    pub fn eps(self) -> f64 {
        match self {
            Precision::F32 => f32::EPS,
            Precision::Df64 => Df::EPS,
            Precision::F64 => f64::EPS,
            Precision::Qf128 => Qf::EPS,
            Precision::Dd => Dd::EPS,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Relative error of `x` against a double-double reference.
    fn rel<R: Real>(x: R, want: Dd) -> f64 {
        let (h, l) = x.to_dd();
        let d = Dd { hi: h, lo: l } - want;
        (d.approx() / want.approx()).abs()
    }

    /// π, e and √2 to double-double, from their decimal expansions.
    fn dd_const(hi: f64, lo: f64) -> Dd {
        Dd::new(hi, lo)
    }
    fn pi() -> Dd {
        dd_const(std::f64::consts::PI, 1.2246467991473532e-16)
    }
    fn e() -> Dd {
        dd_const(std::f64::consts::E, 1.4456468917292502e-16)
    }

    /// sin, cos and exp against 30-digit references (mpmath), in every type, to a few roundoffs
    /// of the type (Df and f32 also carry the rounding of the input to the type).
    #[test]
    fn transcendentals_reach_each_precision() {
        let sc = [
            (1.0, (0.8414709848078965, 1.776845092935536e-18), (0.5403023058681398, -4.760954612604417e-17)),
            (10.3, (-0.7676858097635825, 3.8211112420121337e-17), (-0.6408264175949933, -2.861632387251748e-17)),
            (-7.9, (-0.998941341839772, -7.605181506201326e-18), (-0.04600212563953695, -3.3973339176484595e-19)),
        ];
        let ex = [(-1.0, (0.36787944117144233, -1.2428753672788363e-17)), (-50.5, (1.1698459177061964e-22, 2.683726991538036e-39)), (3.25, (25.790339917193062, -2.0220949927714329e-16))];
        fn check<R: Real>(sc: &[(f64, (f64, f64), (f64, f64))], ex: &[(f64, (f64, f64))], input_exact: bool) {
            // the input as the type holds it differs from x by up to u·|x|, which moves sin/cos by as much
            for (x, s, c) in sc {
                let (gs, gc) = R::from_f64(*x).sin_cos();
                let tol = 64.0 * R::EPS * if input_exact { 1.0 } else { x.abs() / c.0.abs().min(s.0.abs()) };
                assert!(rel(gs, Dd::new(s.0, s.1)) < tol, "{} sin({x}): {:e}", R::NAME, rel(gs, Dd::new(s.0, s.1)));
                assert!(rel(gc, Dd::new(c.0, c.1)) < tol, "{} cos({x}): {:e}", R::NAME, rel(gc, Dd::new(c.0, c.1)));
            }
            for (x, e) in ex {
                // the f32-based types lose the words that would fall below f32's smallest normal number
                let floor = if R::MIN_EXP > -100.0 { 1e-37 / e.0 } else { 0.0 };
                let tol = (64.0 * R::EPS * if input_exact { 1.0 } else { x.abs().max(1.0) }).max(floor);
                let g = R::from_f64(*x).exp();
                assert!(rel(g, Dd::new(e.0, e.1)) < tol, "{} exp({x}): {:e}", R::NAME, rel(g, Dd::new(e.0, e.1)));
            }
            assert_eq!(R::from_f64(-200.0).exp().approx(), if R::MIN_EXP < -200.0 { (-200f64).exp() } else { 0.0 });
            let (s0, c0) = R::zero().sin_cos();
            assert_eq!((s0.approx(), c0.approx()), (0.0, 1.0));
        }
        check::<Dd>(&sc, &ex, true);
        check::<Qf>(&sc, &ex, true);
        check::<f64>(&sc, &ex, true);
        check::<Df>(&sc, &ex, false);
        check::<f32>(&sc, &ex, false);
        // the reduction itself: sin(kπ) for an exact multiple-of-π input is tiny at qf128
        let x = Qf::from_dd(TWO_PI.0, TWO_PI.1) * Qf::from_f64(8.0);
        assert!(x.sin_cos().0.approx().abs() < 1e-29, "{:e}", x.sin_cos().0.approx());
    }

    #[test]
    fn dd_matches_known_identities() {
        let third = Dd::from_f64(1.0) / Dd::from_f64(3.0);
        assert!(rel(third * Dd::from_f64(3.0), Dd::from_f64(1.0)) < 4.0 * Dd::EPS);
        let r2 = Dd::from_f64(2.0).sqrt();
        assert!(rel(r2 * r2, Dd::from_f64(2.0)) < 4.0 * Dd::EPS);
        // √2 = 1.41421356237309504880168872420969807…
        let want = Dd::new(std::f64::consts::SQRT_2, -9.667293313452913e-17);
        assert!(rel(r2, want) < 4.0 * Dd::EPS);
    }

    fn check<R: Real>(bound: f64) {
        let x = |v: Dd| R::from_f64(v.hi) + R::from_f64(v.lo);
        let (p, ee) = (pi(), e());
        let cases: Vec<(R, Dd, &str)> = vec![
            (x(p) * x(ee), p * ee, "π·e"),
            (x(p) + x(ee), p + ee, "π+e"),
            (x(p) - x(ee), p - ee, "π−e"),
            (x(p) / x(ee), p / ee, "π/e"),
            (x(p).sqrt(), p.sqrt(), "√π"),
            (R::from_f64(2.0).sqrt() * R::from_f64(2.0).sqrt(), Dd::from_f64(2.0), "√2·√2"),
            (R::from_f64(1.0) / R::from_f64(3.0) * R::from_f64(3.0), Dd::from_f64(1.0), "(1/3)·3"),
        ];
        for (got, want, what) in cases {
            // inputs are rounded to the type first; compare against the rounded inputs' exact result
            let err = rel(got, want);
            assert!(err < bound, "{}: {what} relative error {err:e} ≥ {bound:e}", R::NAME);
        }
    }

    #[test]
    fn every_type_reaches_its_precision() {
        check::<f32>(1e-6);
        check::<f64>(1e-15);
        check::<Df>(1e-13);
        check::<Qf>(1e-26);
        check::<Dd>(1e-30);
    }

    /// Random operands over 12 decades (qf128 has f32's exponent range: its
    /// products and lowest words must stay above 10⁻³⁸), near-cancelling sums
    /// among them, and chained expressions (so inputs carry all four words):
    /// every qf128 result against double-double (2⁻¹⁰⁶).
    #[test]
    fn qf_stays_within_its_precision_on_random_operands() {
        let mut state = 0x9e37_79b9_7f4a_7c15u64;
        let mut rnd = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 11) as f64 / (1u64 << 53) as f64
        };
        let (mut worst, mut worst_chain) = (0.0f64, 0.0f64);
        for i in 0..200_000 {
            let a = (rnd() - 0.5) * 10f64.powf(rnd() * 12.0 - 6.0);
            let mut b = (rnd() - 0.5) * 10f64.powf(rnd() * 12.0 - 6.0);
            if i % 4 == 0 {
                // b ≈ −a to a few parts in 10¹⁰: the sum cancels
                b = -a * (1.0 + (rnd() - 0.5) * 1e-10);
            }
            let (qa, qb, da, db) = (Qf::from_f64(a), Qf::from_f64(b), Dd::from_f64(a), Dd::from_f64(b));
            for (q, d) in [(qa + qb, da + db), (qa - qb, da - db), (qa * qb, da * db), (qa / qb, da / db), (qa.abs().sqrt(), da.abs().sqrt())] {
                worst = worst.max(rel(q, d));
            }
            // a·b/(a+b) + √|a|: every input of the later operations has four words
            let c = Qf::from_f64(rnd() + 0.5);
            let dc = Dd::from_f64(c.approx());
            let q = (qa * qb + c) / (qa + c) + (qa * c).abs().sqrt();
            let d = (da * db + dc) / (da + dc) + (da * dc).abs().sqrt();
            worst_chain = worst_chain.max(rel(q, d));
        }
        // the "sloppy" addition's bound under cancellation (the same with QD's branching renormalization)
        assert!(worst < 3e-26, "single operations: {worst:e}");
        assert!(worst_chain < 1e-24, "chains: {worst_chain:e}");
    }

    #[test]
    fn qf_keeps_f64_inputs_exactly() {
        for v in [0.1, 1.0 / 3.0, std::f64::consts::PI * 1e5, -2.5e-7, 123456.789] {
            let q = Qf::from_f64(v);
            let (h, l) = q.to_dd();
            assert_eq!(h + l, v);
            assert_eq!(l, 0.0);
        }
    }

    /// The summation in the QF128 notes: 1 + 1000 × f32(1e-6) is exact in qf128;
    /// its distance from 1.001 is the f32 rounding of 1e-6, not an error of the sum.
    #[test]
    fn qf_sum_is_exact_for_f32_inputs() {
        let step = Qf::from_word(1e-6f32);
        let mut s = Qf::from_word(1.0);
        for _ in 0..1000 {
            s = s + step;
        }
        let exact = Dd::from_f64(1.0) + Dd::from_f64(1e-6f32 as f64) * Dd::from_f64(1000.0);
        assert!(rel(s, exact) < 1e-27);
    }

    #[test]
    fn cancellation() {
        // (1 + 2⁻⁶⁰) − 1 = 2⁻⁶⁰: lost in f64, kept by qf128 and dd
        let tiny = 2f64.powi(-60);
        let q = (Qf::from_f64(1.0) + Qf::from_f64(tiny)) - Qf::from_f64(1.0);
        assert!((q.approx() - tiny).abs() < 1e-30);
        let d = (Dd::from_f64(1.0) + Dd::from_f64(tiny)) - Dd::from_f64(1.0);
        assert_eq!(d.approx(), tiny);
        assert_eq!((1.0 + tiny) - 1.0, 0.0);
    }
}
