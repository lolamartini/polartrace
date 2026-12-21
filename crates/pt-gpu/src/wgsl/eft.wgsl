// Error-free transformations on f32 (Knuth two_sum, Dekker quick_two_sum,
// Veltkamp split, Dekker two_prod).
//
// They need every operation rounded as written. WGSL has no `precise`, and a
// shader compiler may treat float arithmetic as real algebra: Mesa, for one,
// factors `x*c + y*c` and reassociates sums, which turns the captured rounding
// errors into zero. On Vulkan the host therefore compiles this source to SPIR-V
// itself and marks every float operation `NoContraction` (the SPIR-V form of
// GLSL's `precise`), which forbids that. The `U.one` factors (1.0 from a
// uniform, so `x * U.one` cannot be folded) are a weaker guard for the other
// backends: they keep products out of fused multiply-adds and block the
// simplest cancellations.

fn two_sum(a: f32, b: f32) -> vec2<f32> {
    let s = a + b;
    let v = s * U.one - a;
    return vec2<f32>(s, (a - (s - v) * U.one) + (b - v));
}

fn quick_two_sum(a: f32, b: f32) -> vec2<f32> {
    let s = a + b;
    return vec2<f32>(s, b - (s * U.one - a));
}

fn split(a: f32) -> vec2<f32> {
    let t = (4097.0 * a) * U.one;
    let hi = t - (t * U.one - a);
    return vec2<f32>(hi, a - hi);
}

fn two_prod(a: f32, b: f32) -> vec2<f32> {
    let p = (a * b) * U.one;
    let x = split(a);
    let y = split(b);
    return vec2<f32>(p, ((x.x * y.x - p) + x.x * y.y + x.y * y.x) + x.y * y.y);
}

fn three_sum(a: ptr<function, f32>, b: ptr<function, f32>, c: ptr<function, f32>) {
    let t = two_sum(*a, *b);
    let u = two_sum(*c, t.x);
    *a = u.x;
    let v = two_sum(t.y, u.y);
    *b = v.x;
    *c = v.y;
}

fn three_sum2(a: ptr<function, f32>, b: ptr<function, f32>, c: f32) {
    let t = two_sum(*a, *b);
    let u = two_sum(c, t.x);
    *a = u.x;
    *b = t.y + u.y;
}

// NaN and infinity are built at run time (times U.one): a browser's WGSL compiler (Tint) evaluates a
// constant bitcast and refuses a NaN or infinite result
fn nan_f32() -> f32 {
    return bitcast<f32>(0x7fc00000u * u32(U.one));
}
