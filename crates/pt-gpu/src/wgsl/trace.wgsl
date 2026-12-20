// Batch tracer: a line-by-line port of pt-core's batch::trace_one.
// Written once against the arithmetic `R` (r_add, r_mul, …) that one of the
// preludes (f32, df64, qf128) defines in front of this file. Lines between
// `// POL{` and `// }POL` trace the polarization (with pol.wgsl); the host drops
// them for the geometric kernel. Loops whose length the compiler could see are
// bounded through `U.one` (1 at run time) so that it does not unroll them: the
// multi-word arithmetic makes every copy of a loop body large.

struct Params {
    n_rays: u32,
    n_sys: u32,
    one: f32,
    row: u32,
}

@group(0) @binding(0) var<uniform> U: Params;
// scalars, one value per vec4 (as its words): first π/2, ln 2, 2π; per system the ambient
// index (real, imaginary) and the wavelength (µm), then SS per surface, then its coating layers
@group(0) @binding(1) var<storage, read> sc: array<vec4<f32>>;
// first 4 words per system: its first scalar, its first meta word, its number of surfaces;
// then per surface MS words: kind, number of coefficients (or polynomial terms), aperture kind, flags (1 reflect,
// 2 absorb, 4 grating, 8 gradient index, 16 coating taper), surface index, first scalar of its coating layers (n, κ, d nm each, from the front), number of layers,
// first scalar of its terms (polynomial: i, j, a each; Q-con: the coefficients), highest power of x or y,
// grating order (i32 bits; flags 4: a grating)
@group(0) @binding(2) var<storage, read> smeta: array<u32>;
// rays: position, direction (6 values each, W words a value)
@group(0) @binding(3) var<storage, read> rin: array<f32>;
// out: position, direction, optical path (7 values each)
@group(0) @binding(4) var<storage, read_write> rout: array<f32>;
// in: the ray's system; out: stop code, surface index
@group(0) @binding(5) var<storage, read_write> sout: array<u32>;
// out with the polarization: PRT (9 complex, row-major), Q (9), flux factor, s and p of the first
// hit's incident basis and the last hit's exit basis, 1 if the ray hit a surface (PW values each)
@group(0) @binding(6) var<storage, read_write> pout: array<f32>;
const PW: u32 = 41u;

// surface record: 0–2 origin, 3–11 rotation (row-major), 12 c, 13 k, 14 n after,
// 15–16 aperture bounds, 17–28 asphere coefficients (biconic: 17 c and 18 k in y; Q-con: 17 the
// normalisation radius), 29 imaginary part of the index after, grating: 30 λ/period, 31–33 the
// grating vector's direction (global), 34–35 cos and sin of its angle, 36–37 t_pass and t_block (ideal model);
// the order in meta word 9; gradient-index medium after the surface (flags 8): 38–43 nr2, nr4, nr6, nz1, nz2, nz3,
// 44 the integration step Δt = step/n₀ (n₀ the index after, slot 14); a coating taper (flags 16): 45–47 power, a2, a4
const SS: u32 = 48u;
const NO_GRIN: u32 = 0xffffffffu;
const MS: u32 = 11u;
const MAX_DEGREE: u32 = 20u;
const TINY: f32 = 1e-30;

struct V {
    x: R,
    y: R,
    z: R,
}

struct Hit {
    ok: bool,
    t: R,
    p: V,
    n: V,
}

struct Opt {
    ok: bool,
    t: R,
}

struct Sag {
    ok: bool,
    z: R,
    zx: R,
    zy: R,
}

fn ld(i: u32) -> R { return r_load(sc[i]); }
// value i of the ray buffers, W words each
fn get_in(i: u32) -> R {
    var v = vec4<f32>(0.0);
    for (var j = 0u; j < W; j++) { v[j] = rin[W * i + j]; }
    return r_load(v);
}
fn put_out(i: u32, a: R) {
    let v = r_store(a);
    for (var j = 0u; j < W; j++) { rout[W * i + j] = v[j]; }
}
// POL{
fn put_pol(i: u32, a: R) {
    let v = r_store(a);
    for (var j = 0u; j < W; j++) { pout[W * i + j] = v[j]; }
}
// }POL
fn v_add(a: V, b: V) -> V { return V(r_add(a.x, b.x), r_add(a.y, b.y), r_add(a.z, b.z)); }
fn v_sub(a: V, b: V) -> V { return V(r_sub(a.x, b.x), r_sub(a.y, b.y), r_sub(a.z, b.z)); }
fn v_scale(a: V, s: R) -> V { return V(r_mul(a.x, s), r_mul(a.y, s), r_mul(a.z, s)); }
fn v_dot(a: V, b: V) -> R { return r_add(r_add(r_mul(a.x, b.x), r_mul(a.y, b.y)), r_mul(a.z, b.z)); }
fn v_neg(a: V) -> V { return V(r_neg(a.x), r_neg(a.y), r_neg(a.z)); }
fn v_cross(a: V, b: V) -> V {
    return V(
        r_sub(r_mul(a.y, b.z), r_mul(a.z, b.y)),
        r_sub(r_mul(a.z, b.x), r_mul(a.x, b.z)),
        r_sub(r_mul(a.x, b.y), r_mul(a.y, b.x)),
    );
}
fn v_norm(a: V) -> V {
    let n = r_sqrt(v_dot(a, a));
    return V(r_div(a.x, n), r_div(a.y, n), r_div(a.z, n));
}
fn finite(x: f32) -> bool { return abs(x) <= 3.4e38; }

// local → global (M v) and global → local (Mᵀ v)
fn to_global(b: u32, v: V) -> V {
    return V(
        r_add(r_add(r_mul(ld(b + 3u), v.x), r_mul(ld(b + 4u), v.y)), r_mul(ld(b + 5u), v.z)),
        r_add(r_add(r_mul(ld(b + 6u), v.x), r_mul(ld(b + 7u), v.y)), r_mul(ld(b + 8u), v.z)),
        r_add(r_add(r_mul(ld(b + 9u), v.x), r_mul(ld(b + 10u), v.y)), r_mul(ld(b + 11u), v.z)),
    );
}
fn to_local(b: u32, v: V) -> V {
    return V(
        r_add(r_add(r_mul(ld(b + 3u), v.x), r_mul(ld(b + 6u), v.y)), r_mul(ld(b + 9u), v.z)),
        r_add(r_add(r_mul(ld(b + 4u), v.x), r_mul(ld(b + 7u), v.y)), r_mul(ld(b + 10u), v.z)),
        r_add(r_add(r_mul(ld(b + 5u), v.x), r_mul(ld(b + 8u), v.y)), r_mul(ld(b + 11u), v.z)),
    );
}

// a root of the conic's vertex sheet is kept when 1 − c(1+k)z ≥ −1e-12
fn on_sheet(c: R, g: R, o: V, d: V, t: R) -> bool {
    return finite(r_hi(t)) && r_hi(r_sub(r_c(1.0), r_mul(r_mul(c, g), r_add(o.z, r_mul(t, d.z))))) >= -1e-12;
}

// The sequential choice among the crossings with a conic's vertex sheet.
fn conic_t(c: R, k: R, o: V, d: V) -> Opt {
    var none: Opt;
    none.ok = false;
    none.t = r_c(0.0);
    let two = r_c(2.0);
    let g = r_add(r_c(1.0), k);
    let a = r_mul(c, r_add(r_add(r_mul(d.x, d.x), r_mul(d.y, d.y)), r_mul(r_mul(g, d.z), d.z)));
    let b = r_mul(two, r_sub(r_mul(c, r_add(r_add(r_mul(o.x, d.x), r_mul(o.y, d.y)), r_mul(r_mul(g, o.z), d.z))), d.z));
    let cc = r_sub(r_mul(c, r_add(r_add(r_mul(o.x, o.x), r_mul(o.y, o.y)), r_mul(r_mul(g, o.z), o.z))), r_mul(two, o.z));
    let disc = r_sub(r_mul(b, b), r_mul(r_mul(r_c(4.0), a), cc));
    if (r_hi(disc) < 0.0) { return none; }
    let sq = r_sqrt(disc);
    let bpos = r_hi(b) >= 0.0;
    var q: R;
    if (bpos) { q = r_neg(r_mul(r_c(0.5), r_add(b, sq))); } else { q = r_neg(r_mul(r_c(0.5), r_sub(b, sq))); }
    // near root cc/q, far root q/a
    var ok_n = abs(r_hi(q)) >= TINY;
    var t_n = r_c(0.0);
    if (ok_n) { t_n = r_div(cc, q); ok_n = on_sheet(c, g, o, d, t_n); }
    var ok_f = abs(r_hi(a)) >= TINY;
    var t_f = r_c(0.0);
    if (ok_f) { t_f = r_div(q, a); ok_f = on_sheet(c, g, o, d, t_f); }
    // slot 0 holds the near root when b < 0, else the far one
    var ok0 = ok_f;
    var t0 = t_f;
    var ok1 = ok_n;
    var t1 = t_n;
    if (!bpos) { ok0 = ok_n; t0 = t_n; ok1 = ok_f; t1 = t_f; }
    if (ok0 && ok1) {
        var lo = t0;
        var hi = t1;
        if (!(r_hi(t0) < r_hi(t1))) { lo = t1; hi = t0; }
        if (r_hi(lo) >= -1e-9) { return Opt(true, lo); }
        return Opt(true, hi);
    }
    if (ok0) { return Opt(true, t0); }
    if (ok1) { return Opt(true, t1); }
    return none;
}

fn asphere_sag(b: u32, nc: u32, x: R, y: R) -> Sag {
    var out: Sag;
    out.ok = false;
    let one = r_c(1.0);
    let c = ld(b + 12u);
    let k = ld(b + 13u);
    let r2 = r_add(r_mul(x, x), r_mul(y, y));
    let s = r_sub(one, r_mul(r_mul(r_mul(r_add(one, k), c), c), r2));
    if (r_hi(s) < 0.0) { return out; }
    let sq = r_sqrt(s);
    var sqm = sq;
    if (!(r_hi(sq) > TINY)) { sqm = r_c(TINY); }
    var z = r_div(r_mul(c, r2), r_add(one, sq));
    var dd = r_div(c, r_mul(r_c(2.0), sqm));
    var pw = r2;
    for (var i = 0u; i < nc; i++) {
        let a = ld(b + 17u + i);
        dd = r_add(dd, r_mul(r_mul(a, r_c(f32(i + 2u))), pw));
        pw = r_mul(pw, r2);
        z = r_add(z, r_mul(a, pw));
    }
    out.ok = true;
    out.z = z;
    out.zx = r_mul(r_mul(r_c(2.0), x), dd);
    out.zy = r_mul(r_mul(r_c(2.0), y), dd);
    return out;
}

// conic sag, and d(sag)/d(r²) in zx
fn conic_sag(c: R, k: R, r2: R) -> Sag {
    var out: Sag;
    out.ok = false;
    let one = r_c(1.0);
    let s = r_sub(one, r_mul(r_mul(r_mul(r_add(one, k), c), c), r2));
    if (r_hi(s) < 0.0) { return out; }
    let sq = r_sqrt(s);
    var sqm = sq;
    if (!(r_hi(sq) > TINY)) { sqm = r_c(TINY); }
    out.ok = true;
    out.z = r_div(r_mul(c, r2), r_add(one, sq));
    out.zx = r_div(c, r_mul(r_c(2.0), sqm));
    return out;
}

// conic base plus Σ a·xⁱyʲ (terms at scalar ta: i, j, a), the powers by repeated products
fn poly_sag(b: u32, ta: u32, nt: u32, deg: u32, x: R, y: R) -> Sag {
    var out: Sag;
    out.ok = false;
    let two = r_c(2.0);
    let cs = conic_sag(ld(b + 12u), ld(b + 13u), r_add(r_mul(x, x), r_mul(y, y)));
    if (!cs.ok) { return out; }
    var z = cs.z;
    var zx = r_mul(r_mul(two, x), cs.zx);
    var zy = r_mul(r_mul(two, y), cs.zx);
    var px: array<R, 21>;
    var py: array<R, 21>;
    px[0] = r_c(1.0);
    py[0] = r_c(1.0);
    let dg = min(deg, MAX_DEGREE);
    for (var n = 1u; n <= dg; n++) {
        px[n] = r_mul(px[n - 1u], x);
        py[n] = r_mul(py[n - 1u], y);
    }
    for (var q = 0u; q < nt; q++) {
        let i = min(u32(r_hi(ld(ta + 3u * q))), dg);
        let j = min(u32(r_hi(ld(ta + 3u * q + 1u))), dg);
        let a = ld(ta + 3u * q + 2u);
        z = r_add(z, r_mul(r_mul(a, px[i]), py[j]));
        if (i > 0u) { zx = r_add(zx, r_mul(r_mul(r_mul(a, r_c(f32(i))), px[i - 1u]), py[j])); }
        if (j > 0u) { zy = r_add(zy, r_mul(r_mul(r_mul(a, r_c(f32(j))), px[i]), py[j - 1u])); }
    }
    out.ok = true;
    out.z = z;
    out.zx = zx;
    out.zy = zy;
    return out;
}

fn biconic_sag(b: u32, x: R, y: R) -> Sag {
    var out: Sag;
    out.ok = false;
    let one = r_c(1.0);
    let two = r_c(2.0);
    let cx = ld(b + 12u);
    let kx = ld(b + 13u);
    let cy = ld(b + 17u);
    let ky = ld(b + 18u);
    let gx = r_mul(r_mul(r_add(one, kx), cx), cx);
    let gy = r_mul(r_mul(r_add(one, ky), cy), cy);
    let q = r_sub(one, r_add(r_mul(r_mul(gx, x), x), r_mul(r_mul(gy, y), y)));
    if (r_hi(q) < 0.0) { return out; }
    let sq = r_sqrt(q);
    var sqm = sq;
    if (!(r_hi(sq) > TINY)) { sqm = r_c(TINY); }
    let num = r_add(r_mul(r_mul(cx, x), x), r_mul(r_mul(cy, y), y));
    let den = r_add(one, sq);
    let den2 = r_mul(den, den);
    out.ok = true;
    out.z = r_div(num, den);
    out.zx = r_div(r_add(r_mul(r_mul(r_mul(two, cx), x), den), r_mul(num, r_div(r_mul(gx, x), sqm))), den2);
    out.zy = r_div(r_add(r_mul(r_mul(r_mul(two, cy), y), den), r_mul(num, r_div(r_mul(gy, y), sqm))), den2);
    return out;
}

// weight n of the Q-con sums: aₙ for S, aₙ₊₁ (n + 6) for S′
fn qw(ta: u32, deriv: bool, n: u32) -> R {
    if (deriv) { return r_mul(ld(ta + n + 1u), r_c(f32(n + 6u))); }
    return ld(ta + n);
}

// Σ wₙ Pₙ^(a,b)(t): (a, b) = (0, 4) for S, (1, 5) for S′
fn jacobi_sum(ta: u32, len: u32, deriv: bool, t: R) -> R {
    if (len == 0u) { return r_c(0.0); }
    let a = select(0.0, 1.0, deriv);
    let b = select(4.0, 5.0, deriv);
    let one = r_c(1.0);
    var p0 = one;
    var p1 = r_add(r_c(a + 1.0), r_mul(r_c((a + b + 2.0) / 2.0), r_sub(t, one)));
    var sum = qw(ta, deriv, 0u);
    if (len > 1u) { sum = r_add(sum, r_mul(qw(ta, deriv, 1u), p1)); }
    for (var kk = 2u; kk < len; kk++) {
        let k = f32(kk);
        let c = 2.0 * k + a + b;
        let a1 = 2.0 * k * (k + a + b) * (c - 2.0);
        let a3 = 2.0 * (k + a - 1.0) * (k + b - 1.0) * c;
        let p2 = r_div(r_sub(r_mul(r_mul(r_c(c - 1.0), r_add(r_mul(r_c(c * (c - 2.0)), t), r_c(a * a - b * b))), p1), r_mul(r_c(a3), p0)), r_c(a1));
        p0 = p1;
        p1 = p2;
        sum = r_add(sum, r_mul(qw(ta, deriv, kk), p2));
    }
    return sum;
}

// conic base plus u⁴ Σ aₘ Qₘ(u²), slopes through dz/d(r²) = (2u² S + u⁴ S′)/norm²
fn qcon_sag(b: u32, ta: u32, nc: u32, x: R, y: R) -> Sag {
    var out: Sag;
    out.ok = false;
    let one = r_c(1.0);
    let two = r_c(2.0);
    let r2 = r_add(r_mul(x, x), r_mul(y, y));
    let cs = conic_sag(ld(b + 12u), ld(b + 13u), r2);
    if (!cs.ok) { return out; }
    let nrm = ld(b + 17u);
    let norm2 = r_mul(nrm, nrm);
    let uu = r_div(r2, norm2);
    let t = r_sub(r_mul(two, uu), one);
    let sm = jacobi_sum(ta, nc, false, t);
    let ds = jacobi_sum(ta, max(nc, 1u) - 1u, true, t);
    let u4 = r_mul(uu, uu);
    let dd = r_add(cs.zx, r_div(r_add(r_mul(r_mul(two, uu), sm), r_mul(u4, ds)), norm2));
    out.ok = true;
    out.z = r_add(cs.z, r_mul(u4, sm));
    out.zx = r_mul(r_mul(two, x), dd);
    out.zy = r_mul(r_mul(two, y), dd);
    return out;
}

// the sag of a Newton-solved shape (kind 2 even asphere, 3 polynomial, 4 biconic, 5 Q-con)
fn shape_sag(b: u32, m: u32, x: R, y: R) -> Sag {
    let kind = smeta[m];
    let nc = smeta[m + 1u];
    switch kind {
        case 3u: { return poly_sag(b, smeta[m + 7u], nc, smeta[m + 8u], x, y); }
        case 4u: { return biconic_sag(b, x, y); }
        case 5u: { return qcon_sag(b, smeta[m + 7u], nc, x, y); }
        default: { return asphere_sag(b, nc, x, y); }
    }
}

fn intersect(b: u32, m: u32, o: V, d: V) -> Hit {
    var h: Hit;
    h.ok = false;
    let kind = smeta[m];
    let one = r_c(1.0);
    let zero = r_c(0.0);
    if (kind == 0u) {
        if (abs(r_hi(d.z)) < 1e-14) { return h; }
        let t = r_neg(r_div(o.z, d.z));
        return Hit(true, t, v_add(o, v_scale(d, t)), V(zero, zero, one));
    }
    let c = ld(b + 12u);
    let k = ld(b + 13u);
    var t: R;
    if (kind == 4u) {
        // biconic: Newton from the vertex plane
        if (abs(r_hi(d.z)) < 1e-14) { return h; }
        t = r_neg(r_div(o.z, d.z));
    } else {
        let ct = conic_t(c, k, o, d);
        if (kind == 1u) {
            if (!ct.ok) { return h; }
            let p = v_add(o, v_scale(d, ct.t));
            let n = v_norm(V(r_neg(r_mul(c, p.x)), r_neg(r_mul(c, p.y)), r_sub(one, r_mul(r_mul(c, r_add(one, k)), p.z))));
            return Hit(true, ct.t, p, n);
        }
        // Newton from the conic crossing, else the vertex plane
        t = ct.t;
        if (!ct.ok) {
            if (kind != 2u && !(abs(r_hi(d.z)) > 1e-14)) { return h; }
            t = r_neg(r_div(o.z, d.z));
        }
    }
    let lim = u32(U.one) * 60u;
    for (var it = 0u; it < lim; it++) {
        let p = v_add(o, v_scale(d, t));
        let sg = shape_sag(b, m, p.x, p.y);
        if (!sg.ok) { return h; }
        let f = r_sub(p.z, sg.z);
        let fp = r_sub(r_sub(d.z, r_mul(sg.zx, d.x)), r_mul(sg.zy, d.y));
        if (abs(r_hi(fp)) < 1e-14) { return h; }
        let dt = r_div(f, fp);
        t = r_sub(t, dt);
        if (abs(r_hi(dt)) <= 256.0 * EPS * (1.0 + abs(r_hi(t)))) {
            let q = v_add(o, v_scale(d, t));
            let s2 = shape_sag(b, m, q.x, q.y);
            if (!s2.ok) { return h; }
            return Hit(true, t, q, v_norm(V(r_neg(s2.zx), r_neg(s2.zy), one)));
        }
    }
    return h;
}

// Clear aperture (edges inclusive): the host stores the bounds with the 1e-9 tolerance applied.
fn inside(b: u32, ak: u32, p: V) -> bool {
    let a0 = ld(b + 15u);
    let a1 = ld(b + 16u);
    switch ak {
        case 1u: { // circular: x² + y² ≤ r²(1+T)
            return r_hi(r_sub(r_add(r_mul(p.x, p.x), r_mul(p.y, p.y)), a0)) <= 0.0;
        }
        case 2u: { // annular: inner²(1−T) ≤ x² + y² ≤ outer²(1+T)
            let r2 = r_add(r_mul(p.x, p.x), r_mul(p.y, p.y));
            return r_hi(r_sub(r2, a0)) <= 0.0 && r_hi(r_sub(r2, a1)) >= 0.0;
        }
        case 3u: { // rectangular: |x| ≤ hx(1+T), |y| ≤ hy(1+T)
            let ax = select(p.x, r_neg(p.x), r_hi(p.x) < 0.0);
            let ay = select(p.y, r_neg(p.y), r_hi(p.y) < 0.0);
            return r_hi(r_sub(ax, a0)) <= 0.0 && r_hi(r_sub(ay, a1)) <= 0.0;
        }
        case 4u: { // elliptical: (x/hx)² + (y/hy)² ≤ 1 + T, the host's half-axes scaled by √(1+T)
            let u = r_div(p.x, a0);
            let w = r_div(p.y, a1);
            return r_hi(r_sub(r_add(r_mul(u, u), r_mul(w, w)), r_c(1.0))) <= 0.0;
        }
        default: {
            return true;
        }
    }
}

fn reflect_dir(k: V, eta: V, ci: R) -> V {
    return v_norm(v_sub(k, v_scale(eta, r_mul(r_c(2.0), ci))));
}

// ───────── gradient-index media (batch::grin_propagate, a port of pt-core's grin.rs) ─────────

fn vdiv(v: V, s: R) -> V { return V(r_div(v.x, s), r_div(v.y, s), r_div(v.z, s)); }

// row-major 3×3 product
fn m3_mul(a0: array<R, 9>, b0: array<R, 9>) -> array<R, 9> {
    var a = a0;
    var b = b0;
    var o: array<R, 9>;
    let n9 = u32(U.one) * 9u;
    for (var ij = 0u; ij < n9; ij++) {
        let i = ij / 3u;
        let j = ij % 3u;
        o[ij] = r_add(r_add(r_mul(a[3u * i], b[j]), r_mul(a[3u * i + 1u], b[3u + j])), r_mul(a[3u * i + 2u], b[6u + j]));
    }
    return o;
}

fn m3_id() -> array<R, 9> {
    var o: array<R, 9>;
    let n9 = u32(U.one) * 9u;
    for (var j = 0u; j < n9; j++) { o[j] = r_c(select(0.0, 1.0, j % 4u == 0u)); }
    return o;
}

// index at a local point; g: the first coefficient's scalar, n0 the base index
fn grin_index(g: u32, n0: R, p: V) -> R {
    let r2 = r_add(r_mul(p.x, p.x), r_mul(p.y, p.y));
    let z = p.z;
    let rr = r_mul(r2, r_add(ld(g), r_mul(r2, r_add(ld(g + 1u), r_mul(r2, ld(g + 2u))))));
    let zz = r_mul(z, r_add(ld(g + 3u), r_mul(z, r_add(ld(g + 4u), r_mul(z, ld(g + 5u))))));
    return r_add(r_add(n0, rr), zz);
}

// n∇n at a local point
fn grin_d(g: u32, n0: R, p: V) -> V {
    let r2 = r_add(r_mul(p.x, p.x), r_mul(p.y, p.y));
    let z = p.z;
    let n = grin_index(g, n0, p);
    let gr = r_add(r_mul(r_c(2.0), ld(g)), r_mul(r2, r_add(r_mul(r_c(4.0), ld(g + 1u)), r_mul(r_mul(r2, r_c(6.0)), ld(g + 2u)))));
    let gz = r_add(ld(g + 3u), r_mul(z, r_add(r_mul(r_c(2.0), ld(g + 4u)), r_mul(r_mul(z, r_c(3.0)), ld(g + 5u)))));
    return V(r_mul(r_mul(n, gr), p.x), r_mul(r_mul(n, gr), p.y), r_mul(n, gz));
}

struct GStep {
    r: V,
    t: V,
}

// one Sharma–Kumar–Ghatak step of size dt
fn grin_step(g: u32, n0: R, r: V, t: V, dt: R) -> GStep {
    let a = v_scale(grin_d(g, n0, r), dt);
    let b = v_scale(grin_d(g, n0, v_add(v_add(r, v_scale(t, r_div(dt, r_c(2.0)))), v_scale(a, r_div(dt, r_c(8.0))))), dt);
    let c = v_scale(grin_d(g, n0, v_add(v_add(r, v_scale(t, dt)), v_scale(b, r_div(dt, r_c(2.0))))), dt);
    let r1 = v_add(r, v_scale(v_add(t, vdiv(v_add(a, v_scale(b, r_c(2.0))), r_c(6.0))), dt));
    let t1 = v_add(t, vdiv(v_add(v_add(a, v_scale(b, r_c(4.0))), c), r_c(6.0)));
    return GStep(r1, t1);
}

// the smallest rotation taking unit vector a to b (row-major)
fn rot_between(a: V, b: V) -> array<R, 9> {
    let one = r_c(1.0);
    let z = r_c(0.0);
    let v = v_cross(a, b);
    let c = v_dot(a, b);
    var id = m3_id();
    if (r_hi(r_add(one, c)) < 1e-15) { return id; }
    var k = array<R, 9>(z, r_neg(v.z), v.y, v.z, z, r_neg(v.x), r_neg(v.y), v.x, z);
    var kk = m3_mul(k, k);
    let d = r_add(one, c);
    var o: array<R, 9>;
    let n9 = u32(U.one) * 9u;
    for (var j = 0u; j < n9; j++) { o[j] = r_add(r_add(id[j], k[j]), r_div(kk[j], d)); }
    return o;
}

struct Chord {
    ok: bool,
    t: R,
    p: V,
    n: V,
    u: V,
}

// does the chord a → b (frame of the medium's surface `src`) meet the target surface (scalars tb, meta tm)?
fn chord_hit(src: u32, tb: u32, tm: u32, a: V, b: V) -> Chord {
    var out: Chord;
    out.ok = false;
    let d = v_sub(b, a);
    let len = r_sqrt(v_dot(d, d));
    if (!(r_hi(len) > 0.0)) { return out; }
    let u = vdiv(d, len);
    let so = V(ld(src), ld(src + 1u), ld(src + 2u));
    let to = V(ld(tb), ld(tb + 1u), ld(tb + 2u));
    let o = to_local(tb, v_sub(v_add(so, to_global(src, a)), to));
    let du = to_local(tb, to_global(src, u));
    let h = intersect(tb, tm, o, du);
    if (!h.ok) { return out; }
    if (r_hi(h.t) >= 0.0 && r_hi(r_sub(len, h.t)) >= 0.0) {
        out = Chord(true, h.t, h.p, h.n, u);
    }
    return out;
}

struct GSeg {
    ok: bool,
    arc: R,
    opl: R,
    p: V,
    n: V,
    k: V,
    n_end: R,
    tr: array<R, 9>,
}

// carry a ray from global r, direction k, through the medium after `src` to the target surface
fn grin_propagate(src: u32, tb: u32, tm: u32, r0: V, k0: V) -> GSeg {
    var out: GSeg;
    out.ok = false;
    let g = src + 38u;
    let n0 = ld(src + 14u);
    let dt = ld(src + 44u);
    let so = V(ld(src), ld(src + 1u), ld(src + 2u));
    var p = to_local(src, v_sub(r0, so));
    var kd = to_local(src, k0);
    var t = v_scale(kd, grin_index(g, n0, p));
    var arc = r_c(0.0);
    var opl = r_c(0.0);
    var tr = m3_id();
    let n_steps = u32(U.one) * 400000u;
    let n_bisect = u32(U.one) * 60u;
    for (var it = 0u; it < n_steps; it++) {
        let st = grin_step(g, n0, p, t, dt);
        if (chord_hit(src, tb, tm, p, st.r).ok) {
            var lo = r_c(0.0);
            var hi = r_c(1.0);
            for (var q = 0u; q < n_bisect; q++) {
                let mid = r_mul(r_c(0.5), r_add(lo, hi));
                let sm = grin_step(g, n0, p, t, r_mul(dt, mid));
                if (chord_hit(src, tb, tm, p, sm.r).ok) { hi = mid; } else { lo = mid; }
            }
            let sh = grin_step(g, n0, p, t, r_mul(dt, hi));
            let ch = chord_hit(src, tb, tm, p, sh.r);
            if (!ch.ok) { return out; }
            let ne = grin_index(g, n0, v_add(p, v_scale(ch.u, ch.t)));
            let mid_n = grin_index(g, n0, v_add(p, v_scale(ch.u, r_div(ch.t, r_c(2.0)))));
            opl = r_add(opl, r_div(r_mul(ch.t, r_add(r_add(grin_index(g, n0, p), r_mul(r_c(4.0), mid_n)), ne)), r_c(6.0)));
            arc = r_add(arc, ch.t);
            let ke = vdiv(sh.t, r_sqrt(v_dot(sh.t, sh.t)));
            // POL{
            tr = m3_mul(rot_between(kd, ke), tr);
            var rm: array<R, 9>;
            var rmt: array<R, 9>;
            let n9 = u32(U.one) * 9u;
            for (var j = 0u; j < n9; j++) {
                rm[j] = ld(src + 3u + j);
                rmt[j] = ld(src + 3u + (j % 3u) * 3u + j / 3u);
            }
            out.tr = m3_mul(m3_mul(rm, tr), rmt);
            // }POL
            out.ok = true;
            out.arc = arc;
            out.opl = opl;
            out.p = ch.p;
            out.n = ch.n;
            out.k = to_global(src, ke);
            out.n_end = ne;
            return out;
        }
        let d = v_sub(st.r, p);
        let len = r_sqrt(v_dot(d, d));
        let mid_n = grin_index(g, n0, vdiv(v_add(p, st.r), r_c(2.0)));
        opl = r_add(opl, r_div(r_mul(len, r_add(r_add(grin_index(g, n0, p), r_mul(r_c(4.0), mid_n)), grin_index(g, n0, st.r))), r_c(6.0)));
        arc = r_add(arc, len);
        let k1 = vdiv(st.t, r_sqrt(v_dot(st.t, st.t)));
        // POL{
        tr = m3_mul(rot_between(kd, k1), tr);
        // }POL
        p = st.r;
        t = st.t;
        kd = k1;
    }
    return out;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x + gid.y * U.row;
    if (i >= U.n_rays) { return; }
    let one = r_c(1.0);
    var r = V(get_in(6u * i), get_in(6u * i + 1u), get_in(6u * i + 2u));
    var k = V(get_in(6u * i + 3u), get_in(6u * i + 4u), get_in(6u * i + 5u));
    let sid = sout[2u * i];
    let sb = smeta[4u * sid];
    let mb = smeta[4u * sid + 1u];
    let ns = smeta[4u * sid + 2u];
    var n_cur = ld(sb);
    // POL{
    var n_cur_c = Cx(ld(sb), ld(sb + 1u));
    // wavenumber in rad/nm
    let k0 = r_div(ld(2u), r_mul(ld(sb + 2u), r_c(1000.0)));
    let n9 = u32(U.one) * 9u;
    var prt: array<Cx, 9>;
    var qm: array<R, 9>;
    for (var j = 0u; j < n9; j++) {
        let d = select(0.0, 1.0, j % 4u == 0u);
        prt[j] = c_real(r_c(d));
        qm[j] = r_c(d);
    }
    var flux = one;
    var hit_any = false;
    var s_first = V(r_c(0.0), r_c(0.0), r_c(0.0));
    var p_first = s_first;
    var s_last = s_first;
    var p_last = s_first;
    // }POL
    var opl = r_c(0.0);
    var stop = 0u;
    var at = 0u;
    // the scalars of the surface whose gradient-index medium the ray is in
    var grin_b = NO_GRIN;
    for (var s = 0u; s < ns; s++) {
        let b = sb + 3u + s * SS;
        let m = mb + s * MS;
        let ak = smeta[m + 2u];
        let flags = smeta[m + 3u];
        at = smeta[m + 4u];
        let org = V(ld(b), ld(b + 1u), ld(b + 2u));
        var h: Hit;
        var gopl = r_c(0.0);
        let in_grin = grin_b != NO_GRIN;
        if (in_grin) {
            // through a gradient-index medium: a curved path to this surface
            let gs = grin_propagate(grin_b, b, m, r, k);
            if (!gs.ok) { stop = 1u; break; }
            // POL{
            var tm = gs.tr;
            var np: array<Cx, 9>;
            var nq: array<R, 9>;
            for (var ij = 0u; ij < n9; ij++) {
                let i = ij / 3u;
                let j = ij % 3u;
                np[ij] = c_add(c_add(c_mul(c_real(tm[3u * i]), prt[j]), c_mul(c_real(tm[3u * i + 1u]), prt[3u + j])), c_mul(c_real(tm[3u * i + 2u]), prt[6u + j]));
                nq[ij] = r_add(r_add(r_mul(tm[3u * i], qm[j]), r_mul(tm[3u * i + 1u], qm[3u + j])), r_mul(tm[3u * i + 2u], qm[6u + j]));
            }
            prt = np;
            qm = nq;
            n_cur_c = Cx(gs.n_end, n_cur_c.im);
            // }POL
            k = gs.k;
            n_cur = gs.n_end;
            h = Hit(true, gs.arc, gs.p, gs.n);
            gopl = gs.opl;
        } else {
            h = intersect(b, m, to_local(b, v_sub(r, org)), to_local(b, k));
        }
        if (!h.ok) { stop = 1u; break; }
        if (!inside(b, ak, h.p)) { stop = 2u; break; }
        if ((flags & 2u) != 0u) { stop = 3u; break; }
        let hit = v_add(org, to_global(b, h.p));
        var eta = to_global(b, h.n);
        if (r_hi(v_dot(eta, k)) < 0.0) { eta = v_neg(eta); }
        let ci = v_dot(k, eta);
        // entering a gradient-index medium: the index where the ray enters
        var n_out = ld(b + 14u);
        if ((flags & 8u) != 0u) { n_out = grin_index(b + 38u, n_out, h.p); }
        var k_out: V;
        var reflecting = false;
        // a grating's order: what the polarization needs (gy, kzm)
        var is_g = false;
        var gy_g = V(r_c(0.0), r_c(0.0), r_c(0.0));
        var kzm_g = r_c(0.0);
        if ((flags & 4u) != 0u) {
            // a ruled grating: the vector grating equation
            let tv = V(ld(b + 31u), ld(b + 32u), ld(b + 33u));
            let tp = v_sub(tv, v_scale(eta, v_dot(tv, eta)));
            let tn = r_sqrt(v_dot(tp, tp));
            if (r_hi(tn) < 1e-9) { stop = 4u; break; }
            let gx = v_scale(tp, r_div(one, tn));
            let gy = v_cross(eta, gx);
            let ratio = r_mul(ld(b + 30u), tn);
            let mo = r_c(f32(bitcast<i32>(smeta[m + 9u])));
            let kx0 = r_mul(n_cur, v_dot(k, gx));
            let ky0 = r_mul(n_cur, v_dot(k, gy));
            let kxm = r_add(kx0, r_mul(mo, ratio));
            let refl = (flags & 1u) != 0u;
            var n2 = n_out;
            if (refl) { n2 = n_cur; }
            let arg = r_sub(r_sub(r_mul(n2, n2), r_mul(kxm, kxm)), r_mul(ky0, ky0));
            if (!(r_hi(arg) > 0.0)) { stop = 4u; break; }
            let kzm = r_sqrt(arg);
            if (!(r_hi(kzm) > 1e-9)) { stop = 4u; break; }
            var kz = kzm;
            if (refl) { kz = r_neg(kzm); }
            let kg = v_norm(v_add(v_add(v_scale(gx, kxm), v_scale(gy, ky0)), v_scale(eta, kz)));
            let phase = r_mul(r_mul(mo, ld(b + 30u)), r_add(r_mul(h.p.x, ld(b + 34u)), r_mul(h.p.y, ld(b + 35u))));
            opl = r_add(opl, phase);
            is_g = true;
            gy_g = gy;
            kzm_g = kzm;
            k_out = kg;
            reflecting = refl;
        } else if ((flags & 1u) != 0u) {
            k_out = reflect_dir(k, eta, ci);
            reflecting = true;
        } else {
            let mu = r_div(n_cur, n_out);
            let disc = r_sub(one, r_mul(r_mul(mu, mu), r_sub(one, r_mul(ci, ci))));
            if (r_hi(disc) < 0.0) {
                k_out = reflect_dir(k, eta, ci);
                reflecting = true;
            } else {
                k_out = v_norm(v_add(v_scale(k, mu), v_scale(eta, r_sub(r_sqrt(disc), r_mul(mu, ci)))));
            }
        }
        // POL{
        let n_out_c = Cx(n_out, ld(b + 29u));
        {
            // bases (prt::Basis::incident / exiting)
            let sx = v_cross(k, eta);
            var s_v: V;
            if (r_hi(r_sqrt(v_dot(sx, sx))) < 1e-12) {
                var a = V(one, r_c(0.0), r_c(0.0));
                if (!(abs(r_hi(k.x)) < 0.9)) { a = V(r_c(0.0), one, r_c(0.0)); }
                s_v = v_norm(v_cross(k, a));
            } else {
                s_v = v_norm(sx);
            }
            let p_in = v_cross(k, s_v);
            let p_out = v_cross(k_out, s_v);
            var pm: array<Cx, 9>;
            var qq: array<R, 9>;
            var s_ex = s_v;
            var p_ex = p_out;
            var sg = one;
            if (reflecting) { sg = r_neg(one); }
            if (is_g) {
                // an ideal grating: P = t_pass·p̂′p̂ᵀ + t_block·ŵ′ŵᵀ + k̂′k̂ᵀ over √flux (batch::trace_one)
                let fl = r_div(kzm_g, r_mul(n_cur, ci));
                let amp = r_div(one, r_sqrt(fl));
                let tpa = r_mul(ld(b + 36u), amp);
                let tba = r_mul(ld(b + 37u), amp);
                let wi = v_norm(v_sub(gy_g, v_scale(k, v_dot(gy_g, k))));
                let wo = v_norm(v_sub(gy_g, v_scale(k_out, v_dot(gy_g, k_out))));
                let pgi = v_cross(k, wi);
                let pgo = v_cross(k_out, wo);
                let sx2 = v_cross(k_out, eta);
                if (r_hi(r_sqrt(v_dot(sx2, sx2))) < 1e-12) {
                    s_ex = v_norm(v_sub(s_v, v_scale(k_out, v_dot(s_v, k_out))));
                } else {
                    s_ex = v_norm(sx2);
                }
                p_ex = v_cross(k_out, s_ex);
                flux = r_mul(flux, fl);
                for (var ij = 0u; ij < n9; ij++) {
                    let i = ij / 3u;
                    let j = ij % 3u;
                    let kk = r_mul(v_at(k_out, i), v_at(k, j));
                    pm[ij] = c_real(r_add(r_add(r_mul(r_mul(tpa, v_at(pgo, i)), v_at(pgi, j)), r_mul(r_mul(tba, v_at(wo, i)), v_at(wi, j))), kk));
                    qq[ij] = r_add(r_add(r_mul(v_at(s_ex, i), v_at(s_v, j)), r_mul(r_mul(sg, v_at(p_ex, i)), v_at(p_in, j))), kk);
                }
            } else {
            // the coating in the tangent frame of the surface's own normal: reversed from the back
            let n_g = to_global(b, h.n);
            let cg = v_dot(k, n_g);
            let a2 = r_mul(r_mul(n_cur_c.re, n_cur_c.re), r_sub(one, r_mul(cg, cg)));
            // a tapered coating: every layer's thickness times the factor at the local normal
            var d_scale = one;
            if ((flags & 16u) != 0u) { d_scale = taper_factor(b + 45u, h.n.z); }
            let film = iso_film(n_cur_c, smeta[m + 5u], smeta[m + 6u], r_hi(cg) < 0.0, n_out_c, k0, a2, d_scale);
            var j0 = film.ts;
            var j1 = film.tp;
            if (reflecting) { j0 = film.rs; j1 = film.rp; }
            // flux factor: cosines on refraction, bulk absorption over the segment
            var fl = one;
            if (!reflecting) {
                if (r_hi(r_mul(n_cur, ci)) > 0.0) {
                    var co = v_dot(k_out, eta);
                    if (r_hi(co) < 0.0) { co = r_neg(co); }
                    fl = r_div(r_mul(n_out, co), r_mul(n_cur, ci));
                } else {
                    fl = r_c(0.0);
                }
            }
            if (r_hi(n_cur_c.im) > 0.0 && r_hi(h.t) > 0.0) {
                fl = r_mul(fl, r_exp(r_neg(r_mul(r_mul(r_mul(r_c(2.0e6), k0), n_cur_c.im), h.t))));
            }
            flux = r_mul(flux, fl);
            // P = s_out s_inᵀ j0 + p_out p_inᵀ j1 + k_out kᵀ;  Q the same with j = (1, ±1)
            for (var ij = 0u; ij < n9; ij++) {
                let i = ij / 3u;
                let j = ij % 3u;
                let ss = r_mul(v_at(s_v, i), v_at(s_v, j));
                let pp = r_mul(v_at(p_out, i), v_at(p_in, j));
                let kk = r_mul(v_at(k_out, i), v_at(k, j));
                pm[ij] = c_add(c_add(c_scale(j0, ss), c_scale(j1, pp)), c_real(kk));
                qq[ij] = r_add(r_add(ss, r_mul(sg, pp)), kk);
            }
            }
            var np: array<Cx, 9>;
            var nq: array<R, 9>;
            for (var ij = 0u; ij < n9; ij++) {
                let i = ij / 3u;
                let j = ij % 3u;
                np[ij] = c_add(c_add(c_mul(pm[3u * i], prt[j]), c_mul(pm[3u * i + 1u], prt[3u + j])), c_mul(pm[3u * i + 2u], prt[6u + j]));
                nq[ij] = r_add(r_add(r_mul(qq[3u * i], qm[j]), r_mul(qq[3u * i + 1u], qm[3u + j])), r_mul(qq[3u * i + 2u], qm[6u + j]));
            }
            prt = np;
            qm = nq;
            if (!hit_any) {
                s_first = s_v;
                p_first = p_in;
            }
            hit_any = true;
            s_last = s_ex;
            p_last = p_ex;
        }
        if (!reflecting) { n_cur_c = n_out_c; }
        // }POL
        if (in_grin) { opl = r_add(opl, gopl); } else { opl = r_add(opl, r_mul(n_cur, h.t)); }
        if (!reflecting) {
            n_cur = n_out;
            grin_b = select(NO_GRIN, b, (flags & 8u) != 0u);
        }
        r = hit;
        k = k_out;
    }
    let o = 7u * i;
    put_out(o, r.x);
    put_out(o + 1u, r.y);
    put_out(o + 2u, r.z);
    put_out(o + 3u, k.x);
    put_out(o + 4u, k.y);
    put_out(o + 5u, k.z);
    put_out(o + 6u, opl);
    // POL{
    {
        let w = PW * i;
        for (var j = 0u; j < 9u; j++) {
            put_pol(w + 2u * j, prt[j].re);
            put_pol(w + 2u * j + 1u, prt[j].im);
            put_pol(w + 18u + j, qm[j]);
        }
        put_pol(w + 27u, flux);
        for (var j = 0u; j < 3u; j++) {
            put_pol(w + 28u + j, v_at(s_first, j));
            put_pol(w + 31u + j, v_at(p_first, j));
            put_pol(w + 34u + j, v_at(s_last, j));
            put_pol(w + 37u + j, v_at(p_last, j));
        }
        put_pol(w + 40u, r_c(select(0.0, 1.0, hit_any)));
    }
    // }POL
    sout[2u * i] = stop;
    sout[2u * i + 1u] = at;
}
