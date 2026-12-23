// The reduce pass of a plaid trace: the traced rays of one launch, as the trace kernel left them
// in `rout` and `sout`, summed block by block, so that the host reads back RW words per block
// instead of a record per ray. Joined after a `const W` line (words per value) and eft.wgsl.
//
// Per block of U.block rays (RW u32 words; the f32 values as their bits):
//   0–4    rays by stop code (5 and above count as 3, absorbed)
//   5      rays that got through and landed outside the grid
//   6–9    x of the block's first ray that got through (its W words), the reference x0
//   10–13  y of that ray, y0
//   14–21  Σ(x − x0), Σ(y − y0), Σ(x − x0)², Σ(y − y0)² over the rays that got through, each (hi, lo)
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
@group(0) @binding(4) var<storage, read_write> grid: array<atomic<u32>>;

const RW: u32 = 24u;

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
                atomicAdd(&grid[u32(floor(uy)) * U.nx + u32(floor(ux))], 1u);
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
}
