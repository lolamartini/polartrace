//! The geometric trace of several rays at once.
//!
//! [`super::trace_one`] follows one ray, and each step waits on the one before (a square root,
//! then a division, then the next square root): the processor idles. Here `L` rays go through
//! every surface together, each step done for all of them before the next, so the processor
//! overlaps their work and the compiler can use its vector instructions. Every value is computed
//! by the same operations in the same order as in `trace_one` (no fused multiply–add, which Rust
//! never introduces), so the results are bit for bit those of `trace_one`; a test checks it.
//!
//! Only what the common case needs is here: refraction, mirrors and total internal reflection,
//! apertures and absorbers, no gratings, gradient-index media, meshes or polarization. Planes and
//! conics are intersected in lanes; aspheres and the other iterated shapes call `trace_one`'s own
//! intersection for each ray (its Newton steps differ from ray to ray), and the rest of the
//! surface is again done in lanes. Everything else goes through `trace_one`.
use super::{edge_tolerance, intersect, BatchRay, BatchSystem, Kind, Stop, SurfR, TINY, V};
use crate::hprec::Real;
use crate::ray::Ray;

/// Rays traced together.
pub const L: usize = 8;

/// Whether every surface of `sys` is one [`trace`] handles.
pub fn eligible(sys: &BatchSystem) -> bool {
    sys.surfaces.iter().all(|s| s.kind != Kind::Mesh && s.grating.is_none() && s.grin.is_none() && s.mesh.is_none())
}

/// A placeholder record, overwritten before it is read.
pub const BLANK: BatchRay = BatchRay { stop: Stop::Ok, at: 0, r: [(0.0, 0.0); 3], k: [(0.0, 0.0); 3], opl: (0.0, 0.0) };

/// The crossing `conic_t` chooses, from the quantities computed for every lane (`sq` = √disc,
/// computed whatever the sign of `disc` and used only where `disc` ≥ 0, as `conic_roots` does).
#[inline]
#[allow(clippy::too_many_arguments)]
fn conic_pick<R: Real>(a: R, b: R, cc: R, disc: R, sq: R, c: R, g: R, oz: R, dz: R) -> Option<R> {
    if disc.approx() < 0.0 {
        return None;
    }
    let one = R::from_f64(1.0);
    let half = R::from_f64(0.5);
    let b_pos = b.approx() >= 0.0;
    let q = if b_pos { -(half * (b + sq)) } else { -(half * (b - sq)) };
    let near = if q.approx().abs() < TINY { None } else { Some(cc / q) };
    let far = if a.approx().abs() < TINY { None } else { Some(q / a) };
    // conic_roots stores the near crossing at index 1 when b ≥ 0, at 0 otherwise
    let (r0, r1) = if b_pos { (far, near) } else { (near, far) };
    let keep = |t: Option<R>| t.filter(|t| t.approx().is_finite() && (one - c * g * (oz + *t * dz)).approx() >= -1e-12);
    match (keep(r0), keep(r1)) {
        (Some(t), None) | (None, Some(t)) => Some(t),
        (Some(t), Some(u)) => {
            let (lo, hi) = if t.approx() < u.approx() { (t, u) } else { (u, t) };
            Some(if lo.approx() >= -1e-9 { lo } else { hi })
        }
        (None, None) => None,
    }
}

/// Trace `rays` (at most [`L`]) geometrically through `sys` (which must be [`eligible`]), writing
/// each ray's record to `out` in order: the same records as `trace_one(sys, conv, ray, false)`.
pub fn trace<R: Real>(sys: &BatchSystem, conv: &[SurfR<R>], rays: &[Ray], out: &mut [BatchRay]) {
    let m = rays.len();
    debug_assert!(m <= L && out.len() >= m);
    let f = R::from_f64;
    let (zero, one, two, four) = (R::zero(), f(1.0), f(2.0), f(4.0));
    // padding lanes repeat the first ray and are never alive
    let ray = |l: usize| &rays[if l < m { l } else { 0 }];
    let mut rx: [R; L] = std::array::from_fn(|l| f(ray(l).r.x));
    let mut ry: [R; L] = std::array::from_fn(|l| f(ray(l).r.y));
    let mut rz: [R; L] = std::array::from_fn(|l| f(ray(l).r.z));
    let mut kx: [R; L] = std::array::from_fn(|l| f(ray(l).k.x));
    let mut ky: [R; L] = std::array::from_fn(|l| f(ray(l).k.y));
    let mut kz: [R; L] = std::array::from_fn(|l| f(ray(l).k.z));
    let mut opl = [zero; L];
    let mut ncur = [f(sys.n_ambient); L];
    let mut alive: [bool; L] = std::array::from_fn(|l| l < m);
    let mut stop = [Stop::Ok; L];
    let mut at = [0usize; L];
    let tol = edge_tolerance(R::EPS);
    for (bs, s) in sys.surfaces.iter().zip(conv) {
        for l in 0..L {
            if alive[l] {
                at[l] = bs.index;
            }
        }
        let (o, mt) = (&s.origin, &s.rot);
        // into the surface's frame: Mᵀ (r − origin), Mᵀ k
        let mut ox = [zero; L];
        let mut oy = [zero; L];
        let mut oz = [zero; L];
        let mut dx = [zero; L];
        let mut dy = [zero; L];
        let mut dz = [zero; L];
        for l in 0..L {
            let (vx, vy, vz) = (rx[l] - o.x, ry[l] - o.y, rz[l] - o.z);
            ox[l] = mt[0] * vx + mt[3] * vy + mt[6] * vz;
            oy[l] = mt[1] * vx + mt[4] * vy + mt[7] * vz;
            oz[l] = mt[2] * vx + mt[5] * vy + mt[8] * vz;
            dx[l] = mt[0] * kx[l] + mt[3] * ky[l] + mt[6] * kz[l];
            dy[l] = mt[1] * kx[l] + mt[4] * ky[l] + mt[7] * kz[l];
            dz[l] = mt[2] * kx[l] + mt[5] * ky[l] + mt[8] * kz[l];
        }
        // the crossing, its point and the local normal
        let mut t = [zero; L];
        let mut hit = [false; L];
        let (mut nx, mut ny, mut nz) = ([zero; L], [zero; L], [one; L]);
        match bs.kind {
            Kind::Plane => {
                for l in 0..L {
                    hit[l] = !(dz[l].approx().abs() < 1e-14);
                    t[l] = -(oz[l] / dz[l]);
                }
            }
            Kind::Conic => {
                let (c, g) = (s.c, one + s.k);
                let mut a = [zero; L];
                let mut b = [zero; L];
                let mut cc = [zero; L];
                let mut disc = [zero; L];
                let mut sq = [zero; L];
                for l in 0..L {
                    a[l] = c * (dx[l] * dx[l] + dy[l] * dy[l] + g * dz[l] * dz[l]);
                    b[l] = two * (c * (ox[l] * dx[l] + oy[l] * dy[l] + g * oz[l] * dz[l]) - dz[l]);
                    cc[l] = c * (ox[l] * ox[l] + oy[l] * oy[l] + g * oz[l] * oz[l]) - two * oz[l];
                    disc[l] = b[l] * b[l] - four * a[l] * cc[l];
                    sq[l] = disc[l].sqrt();
                }
                for l in 0..L {
                    if alive[l] {
                        if let Some(tl) = conic_pick(a[l], b[l], cc[l], disc[l], sq[l], c, g, oz[l], dz[l]) {
                            hit[l] = true;
                            t[l] = tl;
                        }
                    }
                }
            }
            // aspheres and the other iterated shapes: each live ray's crossing as `trace_one` finds it
            _ => {}
        }
        let mut px = [zero; L];
        let mut py = [zero; L];
        let mut pz = [zero; L];
        for l in 0..L {
            px[l] = ox[l] + dx[l] * t[l];
            py[l] = oy[l] + dy[l] * t[l];
            pz[l] = oz[l] + dz[l] * t[l];
        }
        if !matches!(bs.kind, Kind::Plane | Kind::Conic) {
            for l in 0..L {
                if alive[l] {
                    if let Some((tl, p, n)) = intersect(bs, s, V::new(ox[l], oy[l], oz[l]), V::new(dx[l], dy[l], dz[l])) {
                        hit[l] = true;
                        t[l] = tl;
                        (px[l], py[l], pz[l]) = (p.x, p.y, p.z);
                        (nx[l], ny[l], nz[l]) = (n.x, n.y, n.z);
                    }
                }
            }
        }
        if bs.kind == Kind::Conic {
            let (c, ck) = (s.c, s.c * (one + s.k));
            for l in 0..L {
                let (ux, uy, uz) = (-(c * px[l]), -(c * py[l]), one - ck * pz[l]);
                let n = (ux * ux + uy * uy + uz * uz).sqrt();
                nx[l] = ux / n;
                ny[l] = uy / n;
                nz[l] = uz / n;
            }
        }
        // missed, outside the aperture, absorbed
        for l in 0..L {
            if !alive[l] {
                continue;
            }
            let why = if !hit[l] {
                Stop::Missed
            } else if !bs.aperture.contains_within(px[l].approx(), py[l].approx(), tol) {
                Stop::Vignetted
            } else if bs.absorb {
                Stop::Absorbed
            } else {
                continue;
            };
            stop[l] = why;
            alive[l] = false;
        }
        if !alive.iter().any(|&a| a) {
            break;
        }
        // back to the global frame, and the new direction
        let n_out = s.n_out;
        for l in 0..L {
            let hx = o.x + (mt[0] * px[l] + mt[1] * py[l] + mt[2] * pz[l]);
            let hy = o.y + (mt[3] * px[l] + mt[4] * py[l] + mt[5] * pz[l]);
            let hz = o.z + (mt[6] * px[l] + mt[7] * py[l] + mt[8] * pz[l]);
            let mut ex = mt[0] * nx[l] + mt[1] * ny[l] + mt[2] * nz[l];
            let mut ey = mt[3] * nx[l] + mt[4] * ny[l] + mt[5] * nz[l];
            let mut ez = mt[6] * nx[l] + mt[7] * ny[l] + mt[8] * nz[l];
            if (ex * kx[l] + ey * ky[l] + ez * kz[l]).approx() < 0.0 {
                (ex, ey, ez) = (-ex, -ey, -ez);
            }
            let ci = kx[l] * ex + ky[l] * ey + kz[l] * ez;
            let mu = ncur[l] / n_out;
            let d = one - mu * mu * (one - ci * ci);
            let reflecting = bs.reflect || d.approx() < 0.0;
            // reflection k − 2(k·η)η, or refraction μk + (√d − μ k·η)η; then normalized
            let (ux, uy, uz) = if reflecting {
                let w = two * ci;
                (kx[l] - ex * w, ky[l] - ey * w, kz[l] - ez * w)
            } else {
                let w = d.sqrt() - mu * ci;
                (kx[l] * mu + ex * w, ky[l] * mu + ey * w, kz[l] * mu + ez * w)
            };
            let n = (ux * ux + uy * uy + uz * uz).sqrt();
            if alive[l] {
                opl[l] = opl[l] + ncur[l] * t[l];
                if !reflecting {
                    ncur[l] = n_out;
                }
                (rx[l], ry[l], rz[l]) = (hx, hy, hz);
                (kx[l], ky[l], kz[l]) = (ux / n, uy / n, uz / n);
            }
        }
    }
    for l in 0..m {
        out[l] = BatchRay { stop: stop[l], at: at[l], r: [rx[l].to_dd(), ry[l].to_dd(), rz[l].to_dd()], k: [kx[l].to_dd(), ky[l].to_dd(), kz[l].to_dd()], opl: opl[l].to_dd() };
    }
}
