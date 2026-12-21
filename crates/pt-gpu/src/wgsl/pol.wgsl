// Polarization for the batch tracer: complex numbers in `R`, sine, cosine and
// exponential series, and the isotropic thin-film solver. A port of the same
// functions in pt-core's batch.rs and hprec.rs (sin_cos_series, exp_series).
// Constants as `R` words at the head of the scalar table: π/2, ln 2, 2π.

struct Cx {
    re: R,
    im: R,
}

struct SinCos {
    s: R,
    c: R,
}

fn cx(re: R, im: R) -> Cx { return Cx(re, im); }
fn c_real(re: R) -> Cx { return Cx(re, r_c(0.0)); }
fn c_add(a: Cx, b: Cx) -> Cx { return Cx(r_add(a.re, b.re), r_add(a.im, b.im)); }
fn c_sub(a: Cx, b: Cx) -> Cx { return Cx(r_sub(a.re, b.re), r_sub(a.im, b.im)); }
fn c_mul(a: Cx, b: Cx) -> Cx {
    return Cx(r_sub(r_mul(a.re, b.re), r_mul(a.im, b.im)), r_add(r_mul(a.re, b.im), r_mul(a.im, b.re)));
}
fn c_scale(a: Cx, s: R) -> Cx { return Cx(r_mul(a.re, s), r_mul(a.im, s)); }
fn c_div(a: Cx, b: Cx) -> Cx {
    let d = r_add(r_mul(b.re, b.re), r_mul(b.im, b.im));
    return Cx(r_div(r_add(r_mul(a.re, b.re), r_mul(a.im, b.im)), d), r_div(r_sub(r_mul(a.im, b.re), r_mul(a.re, b.im)), d));
}
fn c_neg(a: Cx) -> Cx { return Cx(r_neg(a.re), r_neg(a.im)); }
fn c_conj(a: Cx) -> Cx { return Cx(a.re, r_neg(a.im)); }
// × i
fn c_i(a: Cx) -> Cx { return Cx(r_neg(a.im), a.re); }

// Principal square root, then the branch of a forward (decaying) wave, then the floor at 1e-12.
fn c_q_floor(z: Cx) -> Cx {
    let a = z.re;
    let b = z.im;
    let m = r_sqrt(r_add(r_mul(a, a), r_mul(b, b)));
    var s: Cx;
    if (r_hi(m) == 0.0) {
        s = c_real(r_c(0.0));
    } else if (r_hi(a) >= 0.0) {
        let re = r_sqrt(r_mul(r_add(m, a), r_c(0.5)));
        s = Cx(re, r_div(b, r_mul(re, r_c(2.0))));
    } else {
        var im = r_sqrt(r_mul(r_sub(m, a), r_c(0.5)));
        if (r_hi(b) < 0.0) { im = r_neg(im); }
        s = Cx(r_div(b, r_mul(im, r_c(2.0))), im);
    }
    let sr = r_hi(s.re);
    let si = r_hi(s.im);
    let n = sqrt(sr * sr + si * si);
    if (si < 0.0 || (abs(si) <= 1e-14 * max(n, TINY) && sr < 0.0)) {
        s = c_neg(s);
    }
    if (n < 1e-12) {
        return c_real(r_c(1e-12));
    }
    return s;
}

fn inf_f32() -> f32 { return bitcast<f32>(0x7f800000u * u32(U.one)); }

// (sin x, cos x): x = kπ/2 + r, the Taylor series of both until a term is below 1e-2 of the roundoff.
fn r_sin_cos(x: R) -> SinCos {
    let kf = round(r_hi(x) / 1.5707964);
    if (!(abs(kf) < 1e6)) {
        return SinCos(r_c(nan_f32()), r_c(nan_f32()));
    }
    let r = r_sub(x, r_mul(r_c(kf), ld(0u)));
    let r2 = r_mul(r, r);
    var s = r;
    var c = r_c(1.0);
    var ts = r;
    var tc = r_c(1.0);
    // the bound through U.one (1 at run time) keeps the compiler from unrolling the series
    let lim = u32(U.one) * 30u;
    for (var n = 1u; n < lim; n++) {
        let m = 2.0 * f32(n);
        tc = r_neg(r_div(r_mul(tc, r2), r_c((m - 1.0) * m)));
        ts = r_neg(r_div(r_mul(ts, r2), r_c(m * (m + 1.0))));
        c = r_add(c, tc);
        s = r_add(s, ts);
        if (abs(r_hi(tc)) <= EPS * 1e-2) { break; }
    }
    let q = ((i32(kf) % 4) + 4) % 4;
    switch q {
        case 0: { return SinCos(s, c); }
        case 1: { return SinCos(c, r_neg(s)); }
        case 2: { return SinCos(r_neg(s), r_neg(c)); }
        default: { return SinCos(r_neg(c), s); }
    }
}

// exp x: x = m ln 2 + r, the Taylor series of e^r, times 2^m (exact). 0 below −87, ∞ above 87.
fn r_exp(x: R) -> R {
    let a = r_hi(x);
    if (a < -87.0) { return r_c(0.0); }
    if (a > 87.0) { return r_c(inf_f32()); }
    if (a != a) { return r_c(nan_f32()); }
    let m = round(a / 0.6931472);
    let r = r_sub(x, r_mul(r_c(m), ld(1u)));
    var s = r_c(1.0);
    var t = r_c(1.0);
    let lim = u32(U.one) * 40u;
    for (var n = 1u; n < lim; n++) {
        t = r_div(r_mul(t, r), r_c(f32(n)));
        s = r_add(s, t);
        if (abs(r_hi(t)) <= EPS * 1e-2) { break; }
    }
    return r_mul(s, r_c(ldexp(1.0, i32(m))));
}

struct Film {
    rs: Cx,
    rp: Cx,
    ts: Cx,
    tp: Cx,
}

// Amplitude coefficients of the isotropic stack at scalars lb (n, κ, d per layer, from the front):
// r_s, r_p, t_s, t_p in the PRT convention (r_p = −ρ_p, t_p = τ_p cosθ₀/cosθ_sub).
// ln x: f32's log refined by two Halley steps y ← y + 2(x − eʸ)/(x + eʸ) (hprec::ln_halley). −∞ at 0, NaN below.
fn r_ln(x: R) -> R {
    let a = r_hi(x);
    if (!(a > 0.0)) {
        if (a == 0.0) { return r_c(-inf_f32()); }
        return r_c(nan_f32());
    }
    var y = r_c(log(a));
    let lim = u32(U.one) * 2u;
    for (var i = 0u; i < lim; i++) {
        let e = r_exp(y);
        y = r_add(y, r_div(r_mul(r_c(2.0), r_sub(x, e)), r_add(x, e)));
    }
    return y;
}

// a coating taper's thickness factor |cos θ|^p (1 + a2 sin²θ + a4 sin⁴θ) at scalars tb (p, a2, a4), cz the local normal's z
fn taper_factor(tb: u32, cz: R) -> R {
    let one = r_c(1.0);
    var c = cz;
    if (r_hi(c) < 0.0) { c = r_neg(c); }
    if (r_hi(c) > 1.0) { c = one; }
    let p = r_hi(ld(tb));
    var pw = one;
    if (p != 0.0) {
        if (r_hi(c) <= 0.0) {
            pw = r_c(select(inf_f32(), 0.0, p > 0.0));
        } else {
            pw = r_exp(r_mul(ld(tb), r_ln(c)));
        }
    }
    let s2 = r_sub(one, r_mul(c, c));
    return r_mul(pw, r_add(one, r_mul(s2, r_add(ld(tb + 1u), r_mul(s2, ld(tb + 2u))))));
}

fn iso_film(n_in: Cx, lb: u32, nl: u32, reversed: bool, n_out: Cx, k0: R, a2: R, d_scale: R) -> Film {
    let a2c = c_real(a2);
    let q_in = c_q_floor(c_sub(c_mul(n_in, n_in), a2c));
    let q_out = c_q_floor(c_sub(c_mul(n_out, n_out), a2c));
    let one = c_real(r_c(1.0));
    // both polarizations at once: the layer phases are the same for s and p
    let eta0_s = q_in;
    let eta0_p = c_div(c_mul(n_in, n_in), q_in);
    var b_s = one;
    var b_p = one;
    var c_s = q_out;
    var c_p = c_div(c_mul(n_out, n_out), q_out);
    var log_scale = r_c(0.0);
    for (var j = 0u; j < nl; j++) {
        var l = nl - 1u - j;
        if (reversed) { l = j; }
        let ln = Cx(ld(lb + 3u * l), ld(lb + 3u * l + 1u));
        let d = ld(lb + 3u * l + 2u);
        let q = c_q_floor(c_sub(c_mul(ln, ln), a2c));
        let e_s = q;
        let e_p = c_div(c_mul(ln, ln), q);
        let delta = c_scale(q, r_mul(k0, r_mul(d, d_scale)));
        let sc_r = r_sin_cos(delta.re);
        let ea = Cx(sc_r.c, sc_r.s);
        let damp = r_exp(r_mul(r_c(-2.0), delta.im));
        let cs = c_scale(c_add(c_scale(ea, damp), c_conj(ea)), r_c(0.5));
        let sn = c_scale(c_neg(c_i(c_sub(c_scale(ea, damp), c_conj(ea)))), r_c(0.5));
        log_scale = r_add(log_scale, delta.im);
        let nb_s = c_sub(c_mul(cs, b_s), c_i(c_mul(c_div(sn, e_s), c_s)));
        let nc_s = c_add(c_neg(c_i(c_mul(c_mul(e_s, sn), b_s))), c_mul(cs, c_s));
        let nb_p = c_sub(c_mul(cs, b_p), c_i(c_mul(c_div(sn, e_p), c_p)));
        let nc_p = c_add(c_neg(c_i(c_mul(c_mul(e_p, sn), b_p))), c_mul(cs, c_p));
        b_s = nb_s;
        c_s = nc_s;
        b_p = nb_p;
        c_p = nc_p;
    }
    let scale = r_exp(r_neg(log_scale));
    let den_s = c_add(c_mul(eta0_s, b_s), c_s);
    let den_p = c_add(c_mul(eta0_p, b_p), c_p);
    let rs = c_div(c_sub(c_mul(eta0_s, b_s), c_s), den_s);
    let rp = c_div(c_sub(c_mul(eta0_p, b_p), c_p), den_p);
    let ts = c_scale(c_div(c_scale(eta0_s, r_c(2.0)), den_s), scale);
    let tp = c_scale(c_div(c_scale(eta0_p, r_c(2.0)), den_p), scale);
    let cos_ratio = c_div(c_div(q_in, n_in), c_div(q_out, n_out));
    return Film(rs, c_neg(rp), ts, c_mul(tp, cos_ratio));
}

fn v_at(a: V, i: u32) -> R {
    if (i == 0u) { return a.x; }
    if (i == 1u) { return a.y; }
    return a.z;
}
