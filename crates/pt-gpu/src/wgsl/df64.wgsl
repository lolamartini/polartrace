// R = double-float (hi, lo): two f32 words, ~48 bits. As hprec::Df.
alias R = vec2<f32>;
const EPS: f32 = 3.5527137e-15;
// words per value in the ray buffers
const W: u32 = 2u;
fn r_load(v: vec4<f32>) -> R { return v.xy; }
fn r_store(a: R) -> vec4<f32> { return vec4<f32>(a.x, a.y, 0.0, 0.0); }
fn r_c(x: f32) -> R { return vec2<f32>(x, 0.0); }
fn r_hi(a: R) -> f32 { return a.x; }
fn r_neg(a: R) -> R { return -a; }

fn r_add(a: R, b: R) -> R {
    let s = two_sum(a.x, b.x);
    let t = two_sum(a.y, b.y);
    let u = quick_two_sum(s.x, s.y + t.x);
    return quick_two_sum(u.x, u.y + t.y);
}
fn r_sub(a: R, b: R) -> R { return r_add(a, -b); }
fn r_mul(a: R, b: R) -> R {
    let p = two_prod(a.x, b.x);
    return quick_two_sum(p.x, p.y + (a.x * b.y + a.y * b.x));
}
fn df_mul_word(a: R, b: f32) -> R {
    let p = two_prod(a.x, b);
    return quick_two_sum(p.x, p.y + a.y * b);
}
fn r_div(a: R, b: R) -> R {
    let q1 = a.x / b.x;
    var r = r_sub(a, df_mul_word(b, q1));
    let q2 = r.x / b.x;
    r = r_sub(r, df_mul_word(b, q2));
    let q3 = r.x / b.x;
    return r_add(quick_two_sum(q1, q2), vec2<f32>(q3, 0.0));
}
fn r_sqrt(a: R) -> R {
    if (!(a.x > 0.0)) {
        if (a.x == 0.0) { return vec2<f32>(0.0, 0.0); }
        return vec2<f32>(nan_f32(), nan_f32());
    }
    let x = 1.0 / sqrt(a.x);
    let ax = a.x * x;
    let y = two_sum(ax, r_sub(a, r_mul(vec2<f32>(ax, 0.0), vec2<f32>(ax, 0.0))).x * (x * 0.5));
    return r_add(y, vec2<f32>(r_sub(a, r_mul(y, y)).x * (0.5 / y.x), 0.0));
}
