// R = quad-float: four f32 words, ~96 bits. As hprec::Qf (Hida, Li & Bailey's
// quad-double algorithms on f32 words).
alias R = vec4<f32>;
const EPS: f32 = 1.2621775e-29;
fn r_load(v: vec4<f32>) -> R { return v; }
fn r_store(a: R) -> vec4<f32> { return a; }
fn r_c(x: f32) -> R { return vec4<f32>(x, 0.0, 0.0, 0.0); }
fn r_hi(a: R) -> f32 { return a.x; }
fn r_neg(a: R) -> R { return -a; }

fn qf_renorm(c0i: f32, c1i: f32, c2i: f32, c3i: f32, c4i: f32) -> R {
    var u = quick_two_sum(c3i, c4i);
    let c4 = u.y;
    u = quick_two_sum(c2i, u.x);
    let c3 = u.y;
    u = quick_two_sum(c1i, u.x);
    let c2 = u.y;
    u = quick_two_sum(c0i, u.x);
    u = quick_two_sum(u.x, u.y);
    var s0 = u.x;
    var s1 = u.y;
    var s2 = 0.0;
    var s3 = 0.0;
    if (s1 != 0.0) {
        u = quick_two_sum(s1, c2); s1 = u.x; s2 = u.y;
        if (s2 != 0.0) {
            u = quick_two_sum(s2, c3); s2 = u.x; s3 = u.y;
            if (s3 != 0.0) { s3 = s3 + c4; } else { u = quick_two_sum(s2, c4); s2 = u.x; s3 = u.y; }
        } else {
            u = quick_two_sum(s1, c3); s1 = u.x; s2 = u.y;
            if (s2 != 0.0) { u = quick_two_sum(s2, c4); s2 = u.x; s3 = u.y; } else { u = quick_two_sum(s1, c4); s1 = u.x; s2 = u.y; }
        }
    } else {
        u = quick_two_sum(s0, c2); s0 = u.x; s1 = u.y;
        if (s1 != 0.0) {
            u = quick_two_sum(s1, c3); s1 = u.x; s2 = u.y;
            if (s2 != 0.0) { u = quick_two_sum(s2, c4); s2 = u.x; s3 = u.y; } else { u = quick_two_sum(s1, c4); s1 = u.x; s2 = u.y; }
        } else {
            u = quick_two_sum(s0, c3); s0 = u.x; s1 = u.y;
            if (s1 != 0.0) { u = quick_two_sum(s1, c4); s1 = u.x; s2 = u.y; } else { u = quick_two_sum(s0, c4); s0 = u.x; s1 = u.y; }
        }
    }
    return vec4<f32>(s0, s1, s2, s3);
}

fn r_add(a: R, b: R) -> R {
    let u0 = two_sum(a.x, b.x);
    let u1 = two_sum(a.y, b.y);
    let u2 = two_sum(a.z, b.z);
    let u3 = two_sum(a.w, b.w);
    let s0 = u0.x;
    var t0 = u0.y;
    var s1 = u1.x;
    var t1 = u1.y;
    var s2 = u2.x;
    var t2 = u2.y;
    var s3 = u3.x;
    let t3 = u3.y;
    let w = two_sum(s1, t0);
    s1 = w.x;
    t0 = w.y;
    three_sum(&s2, &t0, &t1);
    three_sum2(&s3, &t0, t2);
    t2 = t0 + t1 + t3;
    return qf_renorm(s0, s1, s2, s3, t2);
}
fn r_sub(a: R, b: R) -> R { return r_add(a, -b); }

fn r_mul(a: R, b: R) -> R {
    let w0 = two_prod(a.x, b.x);
    let w1 = two_prod(a.x, b.y);
    let w2 = two_prod(a.y, b.x);
    let w3 = two_prod(a.x, b.z);
    let w4 = two_prod(a.y, b.y);
    let w5 = two_prod(a.z, b.x);
    let p0 = w0.x;
    var q0 = w0.y;
    var p1 = w1.x;
    var q1 = w1.y;
    var p2 = w2.x;
    var q2 = w2.y;
    var p3 = w3.x;
    let q3 = w3.y;
    var p4 = w4.x;
    let q4 = w4.y;
    var p5 = w5.x;
    let q5 = w5.y;
    three_sum(&p1, &p2, &q0);
    three_sum(&p2, &q1, &q2);
    three_sum(&p3, &p4, &p5);
    let e0 = two_sum(p2, p3);
    let s0 = e0.x;
    var t0 = e0.y;
    let e1 = two_sum(q1, p4);
    var s1 = e1.x;
    let t1 = e1.y;
    var s2 = q2 + p5;
    let e2 = two_sum(s1, t0);
    s1 = e2.x;
    t0 = e2.y;
    s2 = s2 + (t0 + t1);
    s1 = s1 + (a.x * b.w + a.y * b.z + a.z * b.y + a.w * b.x + q0 + q3 + q4 + q5);
    return qf_renorm(p0, p1, s0, s1, s2);
}

fn qf_mul_word(a: R, b: f32) -> R {
    let w0 = two_prod(a.x, b);
    let w1 = two_prod(a.y, b);
    let w2 = two_prod(a.z, b);
    var q1 = w1.y;
    var p2 = w2.x;
    var q2 = w2.y;
    let p3 = a.w * b;
    let e = two_sum(w0.y, w1.x);
    var s2 = e.y;
    three_sum(&s2, &q1, &p2);
    three_sum2(&q1, &q2, p3);
    return qf_renorm(w0.x, e.x, s2, q1, q2 + p2);
}

fn r_div(a: R, b: R) -> R {
    let b0 = b.x;
    let q0 = a.x / b0;
    var r = r_sub(a, qf_mul_word(b, q0));
    let q1 = r.x / b0;
    r = r_sub(r, qf_mul_word(b, q1));
    let q2 = r.x / b0;
    r = r_sub(r, qf_mul_word(b, q2));
    let q3 = r.x / b0;
    r = r_sub(r, qf_mul_word(b, q3));
    let q4 = r.x / b0;
    return qf_renorm(q0, q1, q2, q3, q4);
}

fn r_sqrt(a: R) -> R {
    if (!(a.x > 0.0)) {
        if (a.x == 0.0) { return r_c(0.0); }
        return r_c(nan_f32());
    }
    let h = qf_mul_word(a, 0.5);
    let r0 = r_c(1.0 / sqrt(a.x));
    let r1 = r_add(r0, r_mul(r0, r_sub(r_c(0.5), r_mul(h, r_mul(r0, r0)))));
    let r2 = r_add(r1, r_mul(r1, r_sub(r_c(0.5), r_mul(h, r_mul(r1, r1)))));
    let r3 = r_add(r2, r_mul(r2, r_sub(r_c(0.5), r_mul(h, r_mul(r2, r2)))));
    return r_mul(a, r3);
}
