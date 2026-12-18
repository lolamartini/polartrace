// R = f32: one word, 24 bits.
alias R = f32;
const EPS: f32 = 5.9604645e-8;
// words per value in the ray buffers
const W: u32 = 1u;
fn r_load(v: vec4<f32>) -> R { return v.x; }
fn r_store(a: R) -> vec4<f32> { return vec4<f32>(a, 0.0, 0.0, 0.0); }
fn r_c(x: f32) -> R { return x; }
fn r_hi(a: R) -> f32 { return a; }
fn r_neg(a: R) -> R { return -a; }
fn r_add(a: R, b: R) -> R { return a + b; }
fn r_sub(a: R, b: R) -> R { return a - b; }
fn r_mul(a: R, b: R) -> R { return a * b; }
fn r_div(a: R, b: R) -> R { return a / b; }
fn r_sqrt(a: R) -> R { return sqrt(a); }
