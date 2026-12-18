// Batch geometric tracer: a line-by-line port of pt-core's batch::trace_one.
// Written once against the arithmetic `R` (r_add, r_mul, …) that one of the
// preludes (f32, df64, qf128) defines in front of this file.

struct Params {
    n_rays: u32,
    n_sys: u32,
    one: f32,
    row: u32,
}

@group(0) @binding(0) var<uniform> U: Params;
// scalars, one value per vec4 (as its words): per system the ambient index, then SS per surface
@group(0) @binding(1) var<storage, read> sc: array<vec4<f32>>;
// first 4 words per system: its first scalar, its first meta word, its number of surfaces;
// then per surface MS words: kind, number of coefficients, aperture kind, flags (1 reflect, 2 absorb), surface index
@group(0) @binding(2) var<storage, read> smeta: array<u32>;
// rays: position, direction (6 values each)
@group(0) @binding(3) var<storage, read> rin: array<vec4<f32>>;
// out: position, direction, optical path (7 values each)
@group(0) @binding(4) var<storage, read_write> rout: array<vec4<f32>>;
// in: the ray's system; out: stop code, surface index
@group(0) @binding(5) var<storage, read_write> sout: array<u32>;

// surface record: 0–2 origin, 3–11 rotation (row-major), 12 c, 13 k, 14 n after,
// 15–16 aperture bounds, 17… asphere coefficients
const SS: u32 = 29u;
const MS: u32 = 8u;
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
fn v_add(a: V, b: V) -> V { return V(r_add(a.x, b.x), r_add(a.y, b.y), r_add(a.z, b.z)); }
fn v_sub(a: V, b: V) -> V { return V(r_sub(a.x, b.x), r_sub(a.y, b.y), r_sub(a.z, b.z)); }
fn v_scale(a: V, s: R) -> V { return V(r_mul(a.x, s), r_mul(a.y, s), r_mul(a.z, s)); }
fn v_dot(a: V, b: V) -> R { return r_add(r_add(r_mul(a.x, b.x), r_mul(a.y, b.y)), r_mul(a.z, b.z)); }
fn v_neg(a: V) -> V { return V(r_neg(a.x), r_neg(a.y), r_neg(a.z)); }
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

fn intersect(b: u32, kind: u32, nc: u32, o: V, d: V) -> Hit {
    var h: Hit;
    h.ok = false;
    let one = r_c(1.0);
    let zero = r_c(0.0);
    if (kind == 0u) {
        if (abs(r_hi(d.z)) < 1e-14) { return h; }
        let t = r_neg(r_div(o.z, d.z));
        return Hit(true, t, v_add(o, v_scale(d, t)), V(zero, zero, one));
    }
    let c = ld(b + 12u);
    let k = ld(b + 13u);
    let ct = conic_t(c, k, o, d);
    if (kind == 1u) {
        if (!ct.ok) { return h; }
        let p = v_add(o, v_scale(d, ct.t));
        let n = v_norm(V(r_neg(r_mul(c, p.x)), r_neg(r_mul(c, p.y)), r_sub(one, r_mul(r_mul(c, r_add(one, k)), p.z))));
        return Hit(true, ct.t, p, n);
    }
    // even asphere: Newton from the conic crossing (or the vertex plane)
    var t = ct.t;
    if (!ct.ok) { t = r_neg(r_div(o.z, d.z)); }
    for (var it = 0; it < 60; it++) {
        let p = v_add(o, v_scale(d, t));
        let sg = asphere_sag(b, nc, p.x, p.y);
        if (!sg.ok) { return h; }
        let f = r_sub(p.z, sg.z);
        let fp = r_sub(r_sub(d.z, r_mul(sg.zx, d.x)), r_mul(sg.zy, d.y));
        if (abs(r_hi(fp)) < 1e-14) { return h; }
        let dt = r_div(f, fp);
        t = r_sub(t, dt);
        if (abs(r_hi(dt)) <= 256.0 * EPS * (1.0 + abs(r_hi(t)))) {
            let q = v_add(o, v_scale(d, t));
            let s2 = asphere_sag(b, nc, q.x, q.y);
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

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x + gid.y * U.row;
    if (i >= U.n_rays) { return; }
    let one = r_c(1.0);
    var r = V(r_load(rin[6u * i]), r_load(rin[6u * i + 1u]), r_load(rin[6u * i + 2u]));
    var k = V(r_load(rin[6u * i + 3u]), r_load(rin[6u * i + 4u]), r_load(rin[6u * i + 5u]));
    let sid = sout[2u * i];
    let sb = smeta[4u * sid];
    let mb = smeta[4u * sid + 1u];
    let ns = smeta[4u * sid + 2u];
    var n_cur = ld(sb);
    var opl = r_c(0.0);
    var stop = 0u;
    var at = 0u;
    for (var s = 0u; s < ns; s++) {
        let b = sb + 1u + s * SS;
        let m = mb + s * MS;
        let kind = smeta[m];
        let nc = smeta[m + 1u];
        let ak = smeta[m + 2u];
        let flags = smeta[m + 3u];
        at = smeta[m + 4u];
        let org = V(ld(b), ld(b + 1u), ld(b + 2u));
        let h = intersect(b, kind, nc, to_local(b, v_sub(r, org)), to_local(b, k));
        if (!h.ok) { stop = 1u; break; }
        if (!inside(b, ak, h.p)) { stop = 2u; break; }
        if ((flags & 2u) != 0u) { stop = 3u; break; }
        let hit = v_add(org, to_global(b, h.p));
        var eta = to_global(b, h.n);
        if (r_hi(v_dot(eta, k)) < 0.0) { eta = v_neg(eta); }
        let ci = v_dot(k, eta);
        let n_out = ld(b + 14u);
        var k_out: V;
        var reflecting = false;
        if ((flags & 1u) != 0u) {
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
        opl = r_add(opl, r_mul(n_cur, h.t));
        if (!reflecting) { n_cur = n_out; }
        r = hit;
        k = k_out;
    }
    let o = 7u * i;
    rout[o] = r_store(r.x);
    rout[o + 1u] = r_store(r.y);
    rout[o + 2u] = r_store(r.z);
    rout[o + 3u] = r_store(k.x);
    rout[o + 4u] = r_store(k.y);
    rout[o + 5u] = r_store(k.z);
    rout[o + 6u] = r_store(opl);
    sout[2u * i] = stop;
    sout[2u * i + 1u] = at;
}
