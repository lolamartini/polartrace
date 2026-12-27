// The reduce pass of a plaid trace: the traced rays of one launch, as the trace kernel left them
// in `rout` and `sout`, summed block by block, so that the host reads back RW words per block
// instead of a record per ray. Joined after the lines `const W` (words per value) and `const RW`
// (words per block) and eft.wgsl. With polarization (lines between `// POL{` and `// }POL`) it also
// sums the figures the trace kernel left in `pout`.
//
// Per block of U.block rays (RW u32 words; the f32 values as their bits):
//   0–4    rays by stop code (5 and above count as 3, absorbed)
//   5      rays that got through and landed outside the grid
//   6–9    x of the block's first ray that got through (its W words), the reference x0
//   10–13  y of that ray, y0
//   14–21  Σ(x − x0), Σ(y − y0), Σ(x − x0)², Σ(y − y0)² over the rays that got through, each (hi, lo)
//   with polarization (RW 32):
//   22, 23 rays with figures, and those with a retardance
//   24–29  Σ transmission, Σ diattenuation, Σ retardance² (radians²), each (hi, lo)
// The sums are double-floats about a point inside the spot: their terms are spot-sized, so
// they keep 48 bits of the spot's own scale whatever the field height. The host adds the
// blocks in double-double.
struct RParams {
    n_rays: u32,
    block: u32,
    one: f32,
    // 1: count the rays into the grid
    flags: u32,
    nx: u32,
    ny: u32,
    // blocks per row of the dispatch
    row: u32,
    pad0: u32,
    // the grid's lower-left corner (leading word), cells per mm, the corner's low word
    gx0: f32,
    gy0: f32,
    ginvx: f32,
    ginvy: f32,
    gx0l: f32,
    gy0l: f32,
    pad1: f32,
    pad2: f32,
}

@group(0) @binding(0) var<uniform> U: RParams;
@group(0) @binding(1) var<storage, read> rout: array<f32>;
@group(0) @binding(2) var<storage, read> sout: array<u32>;
@group(0) @binding(3) var<storage, read_write> red: array<u32>;
// a count per cell; with polarization then, per cell, the low and the high words of its transmission
// in units of 2^-24
@group(0) @binding(4) var<storage, read_write> grid: array<atomic<u32>>;
// POL{
// per ray FW values: transmission, diattenuation, retardance (radians), 0 none, 1 no retardance, 2 all
@group(0) @binding(5) var<storage, read> pout: array<f32>;
const FW: u32 = 4u;

fn fig(i: u32, j: u32) -> vec2<f32> {
    let o = (FW * i + j) * W;
    if (W == 1u) { return vec2<f32>(pout[o], 0.0); }
    return quick_two_sum(pout[o], pout[o + select(0u, 1u, W > 1u)]);
}
// }POL

fn df_add(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
    let s = two_sum(a.x, b.x);
    let t = two_sum(a.y, b.y);
    let u = quick_two_sum(s.x, s.y + t.x);
    return quick_two_sum(u.x, u.y + t.y);
}

fn df_sqr(a: vec2<f32>) -> vec2<f32> {
    let p = two_prod(a.x, a.x);
    return quick_two_sum(p.x, p.y + 2.0 * (a.x * a.y));
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let b = gid.x + gid.y * U.row;
    let lo = b * U.block;
    if (lo >= U.n_rays) { return; }
    let hi = min(lo + U.block, U.n_rays);
    var counts: array<u32, 5>;
    var x0: array<f32, 4>;
    var y0: array<f32, 4>;
    var s: array<vec2<f32>, 4>;
    var have = false;
    var outside = 0u;
    // POL{
    var pn = 0u;
    var rn = 0u;
    var ps: array<vec2<f32>, 3>;
    // }POL
    for (var i = lo; i < hi; i++) {
        let st = sout[2u * i];
        counts[select(3u, st, st <= 4u)] += 1u;
        if (st != 0u) { continue; }
        let bx = 7u * i * W;
        let by = bx + W;
        if (!have) {
            have = true;
            for (var k = 0u; k < W; k++) {
                x0[k] = rout[bx + k];
                y0[k] = rout[by + k];
            }
        }
        var dx = vec2<f32>(0.0, 0.0);
        var dy = vec2<f32>(0.0, 0.0);
        for (var k = 0u; k < W; k++) {
            dx = df_add(dx, two_sum(rout[bx + k], -x0[k]));
            dy = df_add(dy, two_sum(rout[by + k], -y0[k]));
        }
        s[0] = df_add(s[0], dx);
        s[1] = df_add(s[1], dy);
        s[2] = df_add(s[2], df_sqr(dx));
        s[3] = df_add(s[3], df_sqr(dy));
        // POL{
        let kind = pout[(FW * i + 3u) * W];
        var tr = vec2<f32>(0.0, 0.0);
        if (kind > 0.5) {
            pn += 1u;
            tr = fig(i, 0u);
            ps[0] = df_add(ps[0], tr);
            ps[1] = df_add(ps[1], fig(i, 1u));
            if (kind > 1.5) {
                rn += 1u;
                ps[2] = df_add(ps[2], df_sqr(fig(i, 2u)));
            }
        }
        // }POL
        if ((U.flags & 1u) != 0u) {
            var ux = rout[bx] - U.gx0;
            var uy = rout[by] - U.gy0;
            if (W > 1u) {
                ux += rout[bx + 1u] - U.gx0l;
                uy += rout[by + 1u] - U.gy0l;
            }
            ux *= U.ginvx;
            uy *= U.ginvy;
            if (ux >= 0.0 && uy >= 0.0 && ux < f32(U.nx) && uy < f32(U.ny)) {
                let cell = u32(floor(uy)) * U.nx + u32(floor(ux));
                atomicAdd(&grid[cell], 1u);
                // POL{
                // 64-bit sum: carry into the high word when the low one wraps
                let cells = U.nx * U.ny;
                let v = u32(round(clamp(tr.x * 16777216.0 + tr.y * 16777216.0, 0.0, 1073741824.0)));
                let was = atomicAdd(&grid[cells + cell], v);
                if (was + v < was) { atomicAdd(&grid[2u * cells + cell], 1u); }
                // }POL
            } else {
                outside += 1u;
            }
        }
    }
    let o = RW * b;
    for (var j = 0u; j < 5u; j++) { red[o + j] = counts[j]; }
    red[o + 5u] = outside;
    for (var k = 0u; k < 4u; k++) {
        red[o + 6u + k] = bitcast<u32>(x0[k]);
        red[o + 10u + k] = bitcast<u32>(y0[k]);
        red[o + 14u + 2u * k] = bitcast<u32>(s[k].x);
        red[o + 15u + 2u * k] = bitcast<u32>(s[k].y);
    }
    // POL{
    red[o + 22u] = pn;
    red[o + 23u] = rn;
    for (var k = 0u; k < 3u; k++) {
        red[o + 24u + 2u * k] = bitcast<u32>(ps[k].x);
        red[o + 25u + 2u * k] = bitcast<u32>(ps[k].y);
    }
    // }POL
}
