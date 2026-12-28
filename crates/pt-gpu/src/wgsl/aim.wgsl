// The aim pass of a plaid trace: the rays of a pupil grid aimed at the stop on the device, so
// that the host neither aims, lists nor uploads them. Joined after the precision's prelude
// and eft.wgsl.
//
// A ray is a column and a row of the grid; its stop target is (column value, row value) from
// `tab` (W words a value), as in gen.wgsl:
//   0–2     point source: its position.  Collimated beam: the ray through (0, 0) on z = 0, its start
//   3–5     collimated beam: the direction
//   6–11    the stop's frame: the first two rows of its inverse rotation
//   12–14   the stop's origin
//   16 …            one target x per column of the grid
//   16 + n_cols …   one target y per row of this launch
// `fit` is the host's polynomial map from target to launch point (f32: it only starts the
// iteration): center (2), 1/scale (2), then 121 coefficients of x and 121 of y (entry
// 11·i + j multiplies uⁱ vʲ).
//
// The first pass starts each ray at the map's point. Every later pass reads where the trace
// kernel left the last trial ray (`rout`, `sout`: through the system up to the stop, without
// apertures), accepts the trial if it came closer to the target, and steps by the map's
// derivative times the miss. Each pass writes the next trial ray into `rin`; the last one's is
// the ray to trace. A trial that fails, or no longer gains, ends the ray's iteration at its
// best point.
// `state`, SW words a ray: x and y of the best point (W words each), the pending step (2),
// the map's derivative (4, row-major), the best miss, and 1.0 while the ray still iterates.
struct AParams {
    n_rays: u32,
    n_rows: u32,
    n_cols: u32,
    // 1: point source; 2: the first pass
    flags: u32,
    // invocations per row of the dispatch
    row: u32,
    // 1.0, which the compiler cannot know (eft.wgsl)
    one: f32,
    degree: u32,
    pad: u32,
}

@group(0) @binding(0) var<uniform> U: AParams;
@group(0) @binding(1) var<storage, read> tab: array<f32>;
@group(0) @binding(2) var<storage, read> rows: array<u32>;
@group(0) @binding(3) var<storage, read_write> rin: array<f32>;
@group(0) @binding(4) var<storage, read> fit: array<f32>;
@group(0) @binding(5) var<storage, read_write> state: array<f32>;
@group(0) @binding(6) var<storage, read> rout: array<f32>;
@group(0) @binding(7) var<storage, read> sout: array<u32>;

const SW: u32 = 2u * W + 8u;

fn tv(i: u32) -> R {
    var v = vec4<f32>(0.0);
    for (var j = 0u; j < W; j++) { v[j] = tab[W * i + j]; }
    return r_load(v);
}
fn put(i: u32, a: R) {
    let v = r_store(a);
    for (var j = 0u; j < W; j++) { rin[W * i + j] = v[j]; }
}
fn st_get(i: u32) -> R {
    var v = vec4<f32>(0.0);
    for (var j = 0u; j < W; j++) { v[j] = state[i + j]; }
    return r_load(v);
}
fn st_put(i: u32, a: R) {
    let v = r_store(a);
    for (var j = 0u; j < W; j++) { state[i + j] = v[j]; }
}
fn end_at(i: u32) -> R {
    var v = vec4<f32>(0.0);
    for (var j = 0u; j < W; j++) { v[j] = rout[W * i + j]; }
    return r_load(v);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x + gid.y * U.row;
    if (i >= U.n_rays) { return; }
    // the first row that ends after ray i
    var lo = 0u;
    var hi = U.n_rows - 1u;
    while (lo < hi) {
        let mid = (lo + hi) / 2u;
        if (rows[2u * mid] > i) { hi = mid; } else { lo = mid + 1u; }
    }
    let tx = tv(16u + rows[2u * lo + 1u] + i);
    let ty = tv(16u + U.n_cols + lo);
    let so = SW * i;
    var x: R;
    var y: R;
    var d = vec2<f32>(0.0, 0.0);
    var g: vec4<f32>;
    var miss: f32;
    var live: f32;
    if ((U.flags & 2u) != 0u) {
        let u = (r_hi(tx) - fit[0]) * fit[2];
        let v = (r_hi(ty) - fit[1]) * fit[3];
        let n = U.degree;
        var pv: array<f32, 11>;
        pv[0] = 1.0;
        for (var j = 1u; j <= n; j++) { pv[j] = pv[j - 1u] * v; }
        // by powers of u: the rows' sums over v, then Horner in u (AimFit::guess)
        var px = 0.0;
        var py = 0.0;
        var xu = 0.0;
        var yu = 0.0;
        var xv = 0.0;
        var yv = 0.0;
        for (var ii = 0u; ii <= n; ii++) {
            let p = n - ii;
            var rx = 0.0;
            var ry = 0.0;
            var rdx = 0.0;
            var rdy = 0.0;
            for (var j = 0u; j <= n - p; j++) {
                let ax = fit[4u + 11u * p + j];
                let ay = fit[125u + 11u * p + j];
                rx += ax * pv[j];
                ry += ay * pv[j];
                if (j > 0u) {
                    rdx += f32(j) * ax * pv[j - 1u];
                    rdy += f32(j) * ay * pv[j - 1u];
                }
            }
            xu = xu * u + px;
            yu = yu * u + py;
            px = px * u + rx;
            py = py * u + ry;
            xv = xv * u + rdx;
            yv = yv * u + rdy;
        }
        x = r_c(px);
        y = r_c(py);
        g = vec4<f32>(xu * fit[2], xv * fit[3], yu * fit[2], yv * fit[3]);
        miss = 3.0e38;
        live = 1.0;
    } else {
        x = st_get(so);
        y = st_get(so + W);
        d = vec2<f32>(state[so + 2u * W], state[so + 2u * W + 1u]);
        g = vec4<f32>(state[so + 2u * W + 2u], state[so + 2u * W + 3u], state[so + 2u * W + 4u], state[so + 2u * W + 5u]);
        miss = state[so + 2u * W + 6u];
        live = state[so + 2u * W + 7u];
        if (live > 0.5) {
            var gained = false;
            if (sout[2u * i] == 0u) {
                // where the trial met the stop, in the stop's frame
                let ex = r_sub(end_at(7u * i), tv(12u));
                let ey = r_sub(end_at(7u * i + 1u), tv(13u));
                let ez = r_sub(end_at(7u * i + 2u), tv(14u));
                let fx = r_add(r_add(r_mul(tv(6u), ex), r_mul(tv(7u), ey)), r_mul(tv(8u), ez));
                let fy = r_add(r_add(r_mul(tv(9u), ex), r_mul(tv(10u), ey)), r_mul(tv(11u), ez));
                let mx = r_hi(r_sub(tx, fx));
                let my = r_hi(r_sub(ty, fy));
                let m = sqrt(mx * mx + my * my);
                if (m < miss) {
                    gained = true;
                    x = r_add(x, r_c(d.x));
                    y = r_add(y, r_c(d.y));
                    miss = m;
                    d = vec2<f32>(g.x * mx + g.y * my, g.z * mx + g.w * my);
                }
            }
            if (!gained) {
                d = vec2<f32>(0.0, 0.0);
                live = 0.0;
            }
        }
    }
    st_put(so, x);
    st_put(so + W, y);
    state[so + 2u * W] = d.x;
    state[so + 2u * W + 1u] = d.y;
    state[so + 2u * W + 2u] = g.x;
    state[so + 2u * W + 3u] = g.y;
    state[so + 2u * W + 4u] = g.z;
    state[so + 2u * W + 5u] = g.w;
    state[so + 2u * W + 6u] = miss;
    state[so + 2u * W + 7u] = live;
    // the ray through (x, y) + step on z = 0
    let lx = r_add(x, r_c(d.x));
    let ly = r_add(y, r_c(d.y));
    let o = 6u * i;
    if ((U.flags & 1u) != 0u) {
        let kx = r_sub(lx, tv(0u));
        let ky = r_sub(ly, tv(1u));
        let kz = r_neg(tv(2u));
        let len = r_sqrt(r_add(r_add(r_mul(kx, kx), r_mul(ky, ky)), r_mul(kz, kz)));
        put(o, tv(0u));
        put(o + 1u, tv(1u));
        put(o + 2u, tv(2u));
        put(o + 3u, r_div(kx, len));
        put(o + 4u, r_div(ky, len));
        put(o + 5u, r_div(kz, len));
    } else {
        put(o, r_add(lx, tv(0u)));
        put(o + 1u, r_add(ly, tv(1u)));
        put(o + 2u, tv(2u));
        put(o + 3u, tv(3u));
        put(o + 4u, tv(4u));
        put(o + 5u, tv(5u));
    }
}
