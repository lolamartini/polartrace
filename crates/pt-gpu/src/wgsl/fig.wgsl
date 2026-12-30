// The polarization figures of one traced ray, for the kernel that keeps no matrix of it (a plaid
// trace with polarization): transmission of unpolarized light, diattenuation, and retardance with
// the geometric rotation removed. The figures of pt-api's ray_pol, in the kernel's arithmetic.
// Joined after pol.wgsl.

struct Figures {
    t: R,
    d: R,
    // retardance (radians, 0..π)
    ret: R,
    // the retardance exists (it does not behind a perfect polarizer)
    has_ret: bool,
}

struct Cv {
    x: Cx,
    y: Cx,
    z: Cx,
}

fn c_abs2(a: Cx) -> R { return r_add(r_mul(a.re, a.re), r_mul(a.im, a.im)); }
fn cv_dot(a: V, b: Cv) -> Cx { return c_add(c_add(c_scale(b.x, a.x), c_scale(b.y, a.y)), c_scale(b.z, a.z)); }

// atan2(y, x) for y, x ≥ 0 and not both 0: the f32 angle, refined by the tangent of what is left. WGSL's atan2
// may be off by 2^-12; each round cubes the error.
fn r_atan2_pos(y: R, x: R) -> R {
    var a = r_c(atan2(r_hi(y), r_hi(x)));
    let lim = u32(U.one) * 2u;
    for (var i = 0u; i < lim; i++) {
        let q = r_sin_cos(a);
        a = r_add(a, r_div(r_sub(r_mul(y, q.c), r_mul(x, q.s)), r_add(r_mul(x, q.c), r_mul(y, q.s))));
    }
    return a;
}

fn figures(prt: array<Cx, 9>, qm: array<R, 9>, flux: R, s_in: V, p_in: V, s_out: V, p_out: V) -> Figures {
    var p = prt;
    var q = qm;
    // P and Q on the two incident basis vectors
    var e: array<Cv, 2>;
    var z: array<V, 2>;
    let two = u32(U.one) * 2u;
    for (var a = 0u; a < two; a++) {
        var b = s_in;
        if (a == 1u) { b = p_in; }
        e[a] = Cv(cv_dot(b, Cv(p[0], p[1], p[2])), cv_dot(b, Cv(p[3], p[4], p[5])), cv_dot(b, Cv(p[6], p[7], p[8])));
        z[a] = V(v_dot(b, V(q[0], q[1], q[2])), v_dot(b, V(q[3], q[4], q[5])), v_dot(b, V(q[6], q[7], q[8])));
    }
    var f: Figures;
    // the Jones matrix between the first hit's basis and the last hit's: transmission, diattenuation
    let j00 = cv_dot(s_out, e[0]);
    let j01 = cv_dot(s_out, e[1]);
    let j10 = cv_dot(p_out, e[0]);
    let j11 = cv_dot(p_out, e[1]);
    let h00 = r_add(c_abs2(j00), c_abs2(j10));
    let h11 = r_add(c_abs2(j01), c_abs2(j11));
    let h01 = c_add(c_mul(c_conj(j00), j01), c_mul(c_conj(j10), j11));
    let tr = r_add(h00, h11);
    f.t = r_mul(r_mul(tr, r_c(0.5)), flux);
    f.d = r_c(0.0);
    f.ret = r_c(0.0);
    f.has_ret = false;
    if (!(r_hi(tr) > 0.0)) { return f; }
    let dh = r_sub(h00, h11);
    f.d = r_div(r_sqrt(r_add(r_mul(dh, dh), r_mul(r_c(4.0), c_abs2(h01)))), tr);
    // the same from the transported basis: M = V·(positive), V in SU(2) once the root of its determinant's
    // phase is taken out, so cos(δ/2) : sin(δ/2) = |Re a| : √(Im a² + |b|²) without normalizing.
    // Scaled by a power of two first (exact), so that a dim ray's determinant keeps its digits
    let sc = r_c(ldexp(1.0, -i32(round(0.5 * log2(r_hi(tr))))));
    let m00 = c_scale(cv_dot(z[0], e[0]), sc);
    let m01 = c_scale(cv_dot(z[0], e[1]), sc);
    let m10 = c_scale(cv_dot(z[1], e[0]), sc);
    let m11 = c_scale(cv_dot(z[1], e[1]), sc);
    let det = c_sub(c_mul(m00, m11), c_mul(m01, m10));
    let t2 = r_add(r_add(c_abs2(m00), c_abs2(m11)), r_add(c_abs2(m01), c_abs2(m10)));
    // singular: 1 − D ≈ 2|det|²/tr² below 1e-9
    let rel = r_hi(r_div(c_abs2(det), r_mul(t2, t2)));
    if (!(2.0 * rel >= 1e-9)) { return f; }
    let w = c_conj(c_q_floor(det));
    let a = c_add(c_mul(w, m00), c_conj(c_mul(w, m11)));
    let b = c_sub(c_mul(w, m01), c_conj(c_mul(w, m10)));
    var re = a.re;
    if (r_hi(re) < 0.0) { re = r_neg(re); }
    f.ret = r_mul(r_c(2.0), r_atan2_pos(r_sqrt(r_add(r_mul(a.im, a.im), c_abs2(b))), re));
    f.has_ret = true;
    return f;
}
