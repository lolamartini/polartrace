// The generate pass of a plaid trace: the rays of a pupil grid, written into the trace kernel's
// ray buffer on the device, so that the host neither lists nor uploads them. Joined after the
// precision's prelude and eft.wgsl.
//
// A ray is a column and a row of the grid. Its coordinates come from tables the host fills
// with the values its own launch gives (`tab`, W words a value):
//   0–3            four values that every ray shares
//   4 …            one value per column of the grid
//   4 + n_cols …   one value per row of this launch
// Collimated beam: r = (column value, row value, shared 0), k = shared 1–3: the host's ray to
// the last bit. Point source: r = shared 0–2, k = (column value, row value, shared 3)
// normalized here, in the kernel's arithmetic.
// `rows` holds two words per row of the launch: the index one past the row's last ray, and
// the column its ray would have at index 0 (so column = that + index, wrapping).
struct GParams {
    n_rays: u32,
    n_rows: u32,
    n_cols: u32,
    // 1: point source
    flags: u32,
    // invocations per row of the dispatch
    row: u32,
    // 1.0, which the compiler cannot know (eft.wgsl)
    one: f32,
    pad1: u32,
    pad2: u32,
}

@group(0) @binding(0) var<uniform> U: GParams;
@group(0) @binding(1) var<storage, read> tab: array<f32>;
@group(0) @binding(2) var<storage, read> rows: array<u32>;
@group(0) @binding(3) var<storage, read_write> rin: array<f32>;

fn tv(i: u32) -> R {
    var v = vec4<f32>(0.0);
    for (var j = 0u; j < W; j++) { v[j] = tab[W * i + j]; }
    return r_load(v);
}
fn put(i: u32, a: R) {
    let v = r_store(a);
    for (var j = 0u; j < W; j++) { rin[W * i + j] = v[j]; }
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
    let x = tv(4u + rows[2u * lo + 1u] + i);
    let y = tv(4u + U.n_cols + lo);
    let o = 6u * i;
    if ((U.flags & 1u) != 0u) {
        let z = tv(3u);
        let len = r_sqrt(r_add(r_add(r_mul(x, x), r_mul(y, y)), r_mul(z, z)));
        put(o, tv(0u));
        put(o + 1u, tv(1u));
        put(o + 2u, tv(2u));
        put(o + 3u, r_div(x, len));
        put(o + 4u, r_div(y, len));
        put(o + 5u, r_div(z, len));
    } else {
        put(o, x);
        put(o + 1u, y);
        put(o + 2u, tv(0u));
        put(o + 3u, tv(1u));
        put(o + 4u, tv(2u));
        put(o + 5u, tv(3u));
    }
}
