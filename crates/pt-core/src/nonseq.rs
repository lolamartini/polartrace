//! Non-sequential ray splitting for ghost analysis.
//!
//! A [`Scene`] is the set of *physical* surfaces of a prescription (rows that
//! describe the same surface visited several times are merged) with the medium
//! on each side. [`Scene::trace`] follows a ray through it: at every interface
//! the ray splits into a reflected and a transmitted child, each carrying its own
//! cumulative PRT matrix and flux, until a branch reaches the detector, leaves
//! the system, or falls below a power threshold.
//!
//! [`PreparedScene::split`] is the polarization splitter: it also handles
//! birefringent crystals on either side of a surface (every reflected and
//! transmitted crystal mode becomes a branch), coatings at crystal faces, and
//! records branches that leave the system. Rows marked `nonsequential` (prism
//! side faces, baffles) join the scene with the media given for their sides.
use crate::material::Material;
use crate::math::*;
use crate::prt::{self, Basis};
use crate::ray::Ray;
use crate::surface::*;
use crate::system::{eval_in_tangent_frame, Prescription};
use crate::thinfilm::coating::ResolvedCoating;

/// One physical surface with the media on its two sides. "Front" is the side a
/// ray travelling along the surface's local +z comes from.
#[derive(Clone, Debug)]
pub struct PhysSurface {
    pub surface: Surface,
    pub front: Material,
    pub back: Material,
    /// Crystal on each side, with the rotation of the surface that defines it
    /// (for axes given in a surface frame). `front`/`back` then hold n_o.
    pub front_cry: Option<(crate::crystal::Crystal, M3)>,
    pub back_cry: Option<(crate::crystal::Crystal, M3)>,
    /// Prescription rows that describe this surface.
    pub rows: Vec<usize>,
}

#[derive(Clone, Debug)]
pub struct Scene {
    pub surfaces: Vec<PhysSurface>,
    /// Index of the detector (the prescription's last row); rays end there.
    pub detector: usize,
    /// The prescription's own path: `(surface, reflected?)` per row.
    pub nominal: Vec<(usize, bool)>,
    /// Diffraction order of each nominal step at a grating.
    pub nominal_orders: Vec<Option<i32>>,
    pub ambient: Material,
    /// Bounding-volume hierarchy over the bounded surfaces (scenes of more than [`BVH_MIN`] surfaces).
    pub bvh: Option<Bvh>,
}

/// Scenes with more surfaces than this get a bounding-volume hierarchy for [`PreparedScene::nearest`].
pub const BVH_MIN: usize = 24;

/// Axis-aligned bounding-box tree over scene surfaces. Surfaces without a clear aperture are unbounded and are
/// always tested.
#[derive(Clone, Debug)]
pub struct Bvh {
    /// Nodes: box (min, max), and either children (left, right) or a leaf range into `items`.
    nodes: Vec<BvhNode>,
    items: Vec<usize>,
    unbounded: Vec<usize>,
}

#[derive(Clone, Debug)]
struct BvhNode {
    lo: V3,
    hi: V3,
    /// leaf: (start, count) into items; inner: count 0, start = left child (right = start + 1)
    start: usize,
    count: usize,
}

/// Global bounding box of a surface's clear aperture, or `None` (always tested) if it is unbounded, freeform or
/// deformed. Rotationally symmetric surfaces (plane, conic, even asphere, Q-con) take the sag range over the
/// aperture's circumscribed radius ρ from 1025 radial samples plus, for a conic that closes within ρ, its rim
/// sag 1/(c(1 + k)); the range is padded by 10 % plus 0.1 % of ρ.
pub fn surface_box(s: &Surface) -> Option<(V3, V3)> {
    let (hx, hy) = s.aperture.extent()?;
    if !(hx.is_finite() && hy.is_finite()) || s.deform.is_some() {
        return None;
    }
    let (c, k) = match &s.shape {
        Shape::Plane => (0.0, 0.0),
        Shape::Conic { c, k } | Shape::EvenAsphere { c, k, .. } | Shape::Qcon { c, k, .. } => (*c, *k),
        _ => return None,
    };
    let rho = hx.hypot(hy);
    let (mut zlo, mut zhi) = (0.0f64, 0.0f64);
    if !matches!(s.shape, Shape::Plane) {
        const M: usize = 1024;
        let coeffs: &[f64] = match &s.shape {
            Shape::EvenAsphere { coeffs, .. } => coeffs,
            _ => &[],
        };
        for q in 0..=M {
            let r = rho * q as f64 / M as f64;
            let mut zs: Vec<f64> = vec![];
            // closed form for conics and even aspheres, and the traced sag (Q-con, and as a cross-check)
            let arg = 1.0 - (1.0 + k) * c * c * r * r;
            if !matches!(s.shape, Shape::Qcon { .. }) && arg >= 0.0 {
                let r2 = r * r;
                let mut z = c * r2 / (1.0 + arg.sqrt());
                let mut rp = r2 * r2;
                for a in coeffs {
                    z += a * rp;
                    rp *= r2;
                }
                zs.push(z);
            }
            if let Some(h) = s.intersect_local(&V3::new(r, 0.0, -(10.0 + 10.0 * rho)), &V3::z()) {
                zs.push(h.1.z);
            }
            for z in zs.into_iter().filter(|z| z.is_finite()) {
                zlo = zlo.min(z);
                zhi = zhi.max(z);
            }
        }
        if c != 0.0 && k > -1.0 && 1.0 / (c.abs() * (1.0 + k).sqrt()) <= rho {
            let z = 1.0 / (c * (1.0 + k));
            zlo = zlo.min(z);
            zhi = zhi.max(z);
        }
    }
    let pad = 0.1 * (zhi - zlo) + 1e-3 * rho + 1e-9;
    let (zlo, zhi) = (zlo - pad, zhi + pad);
    let (px, py) = (hx * 1.001 + 1e-9, hy * 1.001 + 1e-9);
    let (mut lo, mut hi) = (V3::repeat(f64::INFINITY), V3::repeat(f64::NEG_INFINITY));
    for &x in &[-px, px] {
        for &y in &[-py, py] {
            for &z in &[zlo, zhi] {
                let g = s.origin + s.rotation * V3::new(x, y, z);
                lo = lo.inf(&g);
                hi = hi.sup(&g);
            }
        }
    }
    Some((lo, hi))
}

impl Bvh {
    pub fn build(surfaces: &[PhysSurface]) -> Bvh {
        let mut unbounded = vec![];
        let mut boxed: Vec<(usize, V3, V3)> = vec![];
        for (i, ps) in surfaces.iter().enumerate() {
            match surface_box(&ps.surface) {
                Some((lo, hi)) => boxed.push((i, lo, hi)),
                None => unbounded.push(i),
            }
        }
        let mut bvh = Bvh { nodes: vec![], items: vec![], unbounded };
        if !boxed.is_empty() {
            bvh.nodes.push(BvhNode { lo: V3::zeros(), hi: V3::zeros(), start: 0, count: 0 });
            bvh.split(0, &mut boxed);
        }
        bvh
    }

    fn split(&mut self, node: usize, set: &mut [(usize, V3, V3)]) {
        let (mut lo, mut hi) = (V3::repeat(f64::INFINITY), V3::repeat(f64::NEG_INFINITY));
        let (mut clo, mut chi) = (V3::repeat(f64::INFINITY), V3::repeat(f64::NEG_INFINITY));
        for (_, a, b) in set.iter() {
            lo = lo.inf(a);
            hi = hi.sup(b);
            let c = (a + b) * 0.5;
            clo = clo.inf(&c);
            chi = chi.sup(&c);
        }
        self.nodes[node].lo = lo;
        self.nodes[node].hi = hi;
        let ext = chi - clo;
        let axis = if ext.x >= ext.y && ext.x >= ext.z { 0 } else if ext.y >= ext.z { 1 } else { 2 };
        if set.len() <= 4 || ext[axis] <= 0.0 {
            self.nodes[node].start = self.items.len();
            self.nodes[node].count = set.len();
            self.items.extend(set.iter().map(|q| q.0));
            return;
        }
        // median split on the centroid along the widest axis (ties by surface index: deterministic in both engines)
        set.sort_by(|a, b| (a.1[axis] + a.2[axis]).total_cmp(&(b.1[axis] + b.2[axis])).then(a.0.cmp(&b.0)));
        let mid = set.len() / 2;
        let left = self.nodes.len();
        self.nodes.push(BvhNode { lo: V3::zeros(), hi: V3::zeros(), start: 0, count: 0 });
        self.nodes.push(BvhNode { lo: V3::zeros(), hi: V3::zeros(), start: 0, count: 0 });
        self.nodes[node].start = left;
        self.nodes[node].count = 0;
        let (a, b) = set.split_at_mut(mid);
        self.split(left, a);
        self.split(left + 1, b);
    }

    /// Calls `test(i)` for every surface whose box the ray (origin `r`, direction `d`) enters before `limit()`.
    fn visit(&self, r: &V3, d: &V3, test: &mut dyn FnMut(usize), limit: &dyn Fn() -> f64) {
        for &i in &self.unbounded {
            test(i);
        }
        if self.nodes.is_empty() {
            return;
        }
        let inv = V3::new(1.0 / d.x, 1.0 / d.y, 1.0 / d.z);
        let enter = |n: &BvhNode| -> Option<f64> {
            let (mut t0, mut t1) = (f64::NEG_INFINITY, f64::INFINITY);
            for a in 0..3 {
                if d[a] == 0.0 {
                    if r[a] < n.lo[a] || r[a] > n.hi[a] {
                        return None;
                    }
                    continue;
                }
                let (ta, tb) = ((n.lo[a] - r[a]) * inv[a], (n.hi[a] - r[a]) * inv[a]);
                t0 = t0.max(ta.min(tb));
                t1 = t1.min(ta.max(tb));
            }
            (t1 >= t0 && t1 >= 0.0).then_some(t0)
        };
        let mut stack = vec![0usize];
        while let Some(k) = stack.pop() {
            let n = &self.nodes[k];
            let Some(t0) = enter(n) else { continue };
            let lim = limit();
            if t0 > lim + 1e-9 * (1.0 + lim.abs()) {
                continue;
            }
            if n.count > 0 {
                for &i in &self.items[n.start..n.start + n.count] {
                    test(i);
                }
            } else {
                stack.push(n.start + 1);
                stack.push(n.start);
            }
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// Branches carrying less than this fraction of the input power are dropped.
    pub threshold: f64,
    /// Maximum number of surface interactions along one branch.
    pub max_hits: usize,
    /// Input Jones vector on the transverse basis of the starting ray, or `None`
    /// for unpolarized light.
    pub state: Option<(C, C)>,
    /// Safety cap on interface evaluations per input ray.
    pub max_nodes: usize,
    /// Most scattering events along one branch (surfaces with a `scatter` model).
    pub max_scatter: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options { threshold: 1e-6, max_hits: 24, state: None, max_nodes: 4000, max_scatter: 1 }
    }
}

/// A branch that reached the detector.
#[derive(Clone, Debug)]
pub struct Arrival {
    /// `(surface, reflected?)` for every interaction before the detector.
    pub steps: Vec<(usize, bool)>,
    /// Diffraction order of each step at a grating (`None` elsewhere).
    pub orders: Vec<Option<i32>>,
    /// Whether each step scattered.
    pub scattered: Vec<bool>,
    /// Fraction of the branch's light depolarized by scattering.
    pub depolarized: f64,
    /// Fraction of the input power carried.
    pub power: f64,
    /// Landing point and direction (global).
    pub r: V3,
    pub k: V3,
    /// Polyline from the start point to the detector.
    pub points: Vec<V3>,
    pub prt: CM3,
}

struct Node {
    r: V3,
    k: V3,
    prt: CM3,
    flux: f64,
    steps: Vec<(usize, bool)>,
    orders: Vec<Option<i32>>,
    scat: Vec<bool>,
    depol: f64,
    points: Vec<V3>,
}

fn same_surface(a: &Surface, b: &Surface) -> bool {
    (a.origin - b.origin).norm() < 1e-9
        && (a.rotation - b.rotation).norm() < 1e-9
        && serde_json::to_string(&(&a.shape, &a.aperture, &a.coating)).ok() == serde_json::to_string(&(&b.shape, &b.aperture, &b.coating)).ok()
}

impl Scene {
    /// Merge prescription rows into physical surfaces and work out the medium on
    /// each side by walking the prescription with the axis ray.
    pub fn from_prescription(p: &Prescription, wl_um: f64) -> Scene {
        type Cry = Option<(crate::crystal::Crystal, M3)>;
        let sys = p.build();
        let axis = sys.trace(&Ray::new(V3::new(0.0, 0.0, -1.0), V3::z(), wl_um));
        let mut surfaces: Vec<PhysSurface> = vec![];
        let mut known: Vec<[bool; 2]> = vec![]; // [front, back] set by a refracting row
        let mut nominal = vec![];
        let mut nominal_orders = vec![];
        let mut cur: (Material, Cry) = (p.ambient.clone(), None);
        let mut detector = 0;
        // medium after each sequential row (material, crystal with its surface rotation)
        let after = |i: usize| -> (Material, Cry) {
            let s = &sys.surfaces[i];
            match (&s.crystal, s.mode) {
                (Some(c), Mode::Refract) => (c.indices.first().cloned().unwrap_or_else(|| s.material_after.clone()), Some((c.clone(), s.rotation))),
                _ => (s.material_after.clone(), None),
            }
        };
        let nsurf = sys.surfaces.len();
        for (i, s) in sys.surfaces.iter().enumerate() {
            // a dummy plane takes no part (unless it is the detector, or a non-sequential screen)
            if s.behaviour == Behaviour::Pass && i + 1 != nsurf && !s.nonseq {
                continue;
            }
            if s.nonseq {
                let row = &p.rows[i];
                let back = match row.back_medium_of { Some(k) if k < sys.surfaces.len() => after(k), _ => after(i) };
                let front = match (row.front_medium_of, &row.front_material) {
                    (Some(k), _) if k < sys.surfaces.len() => after(k),
                    (_, Some(m)) => (m.clone(), None),
                    _ => (p.ambient.clone(), None),
                };
                surfaces.push(PhysSurface { surface: s.clone(), front: front.0, back: back.0, front_cry: front.1, back_cry: back.1, rows: vec![i] });
                known.push([true, true]);
                continue;
            }
            let idx = match surfaces.iter().position(|q| !q.surface.nonseq && same_surface(&q.surface, s)) {
                Some(j) => j,
                None => {
                    surfaces.push(PhysSurface { surface: s.clone(), front: cur.0.clone(), back: cur.0.clone(), front_cry: cur.1.clone(), back_cry: cur.1.clone(), rows: vec![] });
                    known.push([false, false]);
                    surfaces.len() - 1
                }
            };
            surfaces[idx].rows.push(i);
            detector = idx;
            // which way the nominal ray crosses: +1 front → back
            let h = axis.hits.iter().find(|h| h.surface == i);
            let forward = h.map(|h| (s.rotation.transpose() * h.k_in).z >= 0.0).unwrap_or(true);
            let reflected = h.map(|h| h.interaction != crate::ray::Interaction::Refract).unwrap_or(s.mode == Mode::Reflect);
            let (near, far) = if forward { (0, 1) } else { (1, 0) };
            let q = &mut surfaces[idx];
            let set = |q: &mut PhysSurface, side: usize, m: &(Material, Cry)| {
                if side == 0 {
                    q.front = m.0.clone();
                    q.front_cry = m.1.clone();
                } else {
                    q.back = m.0.clone();
                    q.back_cry = m.1.clone();
                }
            };
            let aft = after(i);
            if s.mode == Mode::Refract {
                set(q, near, &cur);
                set(q, far, &aft);
                known[idx] = [true, true];
            } else {
                if !known[idx][near] {
                    set(q, near, &cur);
                }
                if !known[idx][far] {
                    set(q, far, &aft);
                }
            }
            nominal.push((idx, reflected));
            nominal_orders.push(s.grating.as_ref().map(|g| g.order));
            if s.mode == Mode::Refract && !reflected {
                cur = aft;
            }
        }
        nominal.pop(); // the detector row itself is not an interaction
        nominal_orders.pop();
        let bvh = (surfaces.len() > BVH_MIN).then(|| Bvh::build(&surfaces));
        Scene { surfaces, detector, nominal, nominal_orders, ambient: p.ambient.clone(), bvh }
    }

    pub fn prepare(&self, wl_um: f64) -> PreparedScene<'_> {
        PreparedScene {
            scene: self,
            n: self.surfaces.iter().map(|s| (s.front.index(wl_um), s.back.index(wl_um))).collect(),
            coatings: self.surfaces.iter().map(|s| s.surface.coating.resolve(wl_um)).collect(),
            cry: self.surfaces.iter().map(|s| (resolve_side(&s.front_cry, wl_um), resolve_side(&s.back_cry, wl_um))).collect(),
            gratings: self.surfaces.iter().map(|s| s.surface.grating.as_ref().map(|g| crate::rcwa::resolve(g, wl_um))).collect(),
            gcache: Default::default(),
            wl_um,
            ambient_n: self.ambient.index(wl_um),
        }
    }
}

fn resolve_side(c: &Option<(crate::crystal::Crystal, M3)>, wl_um: f64) -> Option<crate::crystal::Resolved> {
    let (cr, rot) = c.as_ref()?;
    // every mode is followed: the traced-mode setting is irrelevant here
    let mut cr = cr.clone();
    cr.mode = if cr.kind.eq_ignore_ascii_case("biaxial") { "slow".into() } else { "o".into() };
    cr.resolve(rot, wl_um).ok()
}

pub struct PreparedScene<'a> {
    pub scene: &'a Scene,
    n: Vec<(C, C)>,
    coatings: Vec<ResolvedCoating>,
    cry: Vec<(Option<crate::crystal::Resolved>, Option<crate::crystal::Resolved>)>,
    gratings: Vec<Option<Result<crate::rcwa::Resolved, String>>>,
    gcache: crate::system::GCache,
    wl_um: f64,
    ambient_n: C,
}

/// A propagating diffraction order leaving a grating.
struct GKid {
    refl: bool,
    m: i32,
    go: crate::system::GratingOrder,
}

/// Output basis for a direction `k` that need not be the specular one: the
/// incident s vector projected perpendicular to `k` (scattered light).
fn scatter_basis(b_in: &Basis, k: &V3) -> Basis {
    let so = b_in.s - k * k.dot(&b_in.s);
    let so = if so.norm() < 1e-12 { b_in.p - k * k.dot(&b_in.p) } else { so };
    let so = so.normalize();
    Basis { s: so, p: k.cross(&so), k: *k }
}

/// Order label used in split steps: `m=+1`, `m=0`, `m=-2`.
pub fn order_label(m: i32) -> String {
    if m > 0 { format!("m=+{}", m) } else { format!("m={}", m) }
}

/// One interaction of a split branch.
#[derive(Clone, Debug, serde::Serialize)]
pub struct SplitStep {
    pub surface: usize,
    pub interaction: crate::ray::Interaction,
    /// Crystal mode after the interaction (`o`, `e`, `slow`, `fast`), if in a crystal.
    pub mode: Option<String>,
}

/// A finished branch of the polarization splitter.
#[derive(Clone, Debug)]
pub struct SplitBranch {
    pub steps: Vec<SplitStep>,
    /// Fraction of the input power carried.
    pub power: f64,
    /// `true`: reached the detector; `false`: left the system (or was absorbed).
    pub detected: bool,
    /// Stopped by an absorbing surface.
    pub absorbed: bool,
    pub r: V3,
    pub k: V3,
    pub dir: V3,
    pub points: Vec<V3>,
    pub prt: CM3,
    pub flux: f64,
    /// Phase index of the final medium and optical path length.
    pub opl: f64,
    /// Fraction of the branch's light depolarized by scattering.
    pub depolarized: f64,
}

#[derive(Clone, Debug, Default)]
pub struct SplitResult {
    pub branches: Vec<SplitBranch>,
    /// Power in branches dropped below the threshold or past `max_hits`.
    pub dropped: f64,
    pub truncated: bool,
}

#[derive(Clone)]
struct SNode {
    r: V3,
    k: V3,
    dir: V3,
    n: C,
    cry: Option<crate::crystal::Resolved>,
    e: Option<CV3>,
    prt: CM3,
    flux: f64,
    opl: f64,
    steps: Vec<SplitStep>,
    points: Vec<V3>,
    nscat: usize,
    depol: f64,
}

impl PreparedScene<'_> {
    /// Every propagating order of the grating on surface `i`, or `None` when the
    /// surface has no grating. Mirror rows diffract into reflected orders only;
    /// transmission gratings into both. The ideal model gives its one order.
    #[allow(clippy::too_many_arguments)]
    fn grating_kids(&self, i: usize, p_l: &V3, k: &V3, eta: &V3, forward: bool, n_in: C, n_out: C, mirror: bool) -> Option<Vec<GKid>> {
        let rg = match self.gratings[i].as_ref()? {
            Ok(r) => r,
            Err(_) => return Some(vec![]),
        };
        let s = &self.scene.surfaces[i].surface;
        let ideal = rg.g.is_ideal();
        let sides: &[bool] = if ideal { if mirror { &[true] } else { &[false] } } else if mirror { &[true] } else { &[true, false] };
        let ms: Vec<i32> = if ideal { vec![rg.g.order] } else { let nh = rg.g.harmonics() as i32; (-nh..=nh).collect() };
        let mut out = vec![];
        for &refl in sides {
            for &m in &ms {
                if let Ok(Some(go)) = crate::system::grating_order_m(self.wl_um, &self.gcache, 2 * i + forward as usize, rg, s, p_l, k, eta, n_in, n_out, self.n[i].0, m, refl, false) {
                    out.push(GKid { refl, m, go });
                }
            }
        }
        Some(out)
    }

    /// Split-trace one ray. Returns the detector arrivals and whether the node
    /// cap was reached (results then incomplete).
    pub fn trace(&self, ray: &Ray, opt: &Options) -> (Vec<Arrival>, bool) {
        let (x0, y0) = prt::transverse_basis(&ray.k);
        let power = |prt: &CM3, flux: f64| -> f64 {
            let amp = |e: CV3| e.iter().map(|z| z.norm_sqr()).sum::<f64>();
            match opt.state {
                Some((a, b)) => amp(prt * (cv(&x0) * a + cv(&y0) * b)) * flux / (a.norm_sqr() + b.norm_sqr()),
                None => 0.5 * (amp(prt * cv(&x0)) + amp(prt * cv(&y0))) * flux,
            }
        };
        let mut out = vec![];
        let mut stack = vec![Node { r: ray.r, k: ray.k, prt: CM3::identity(), flux: 1.0, steps: vec![], orders: vec![], scat: vec![], depol: 0.0, points: vec![ray.r] }];
        let mut nodes = 0usize;
        let mut truncated = false;
        while let Some(node) = stack.pop() {
            // nearest surface ahead
            let mut best: Option<(f64, usize, V3, V3)> = None;
            for (i, ps) in self.scene.surfaces.iter().enumerate() {
                let s = &ps.surface;
                if s.behaviour == Behaviour::Pass && i != self.scene.detector {
                    continue;
                }
                let rt = s.rotation.transpose();
                let (o, d) = (rt * (node.r - s.origin), rt * node.k);
                if let Some((t, p, n)) = s.intersect_after(&o, &d, 1e-7) {
                    if s.aperture.contains(p.x, p.y) && best.as_ref().map(|b| t < b.0 - 1e-9 * (1.0 + b.0.abs())).unwrap_or(true) {
                        best = Some((t, i, p, n));
                    }
                }
            }
            let Some((_, i, p_l, n_l)) = best else { continue };
            let s = &self.scene.surfaces[i].surface;
            let hit = s.origin + s.rotation * p_l;
            let mut points = node.points.clone();
            points.push(hit);
            if i == self.scene.detector {
                out.push(Arrival { steps: node.steps, orders: node.orders, scattered: node.scat, depolarized: node.depol, power: power(&node.prt, node.flux), r: hit, k: node.k, points, prt: node.prt });
                continue;
            }
            if node.steps.len() >= opt.max_hits || s.behaviour == Behaviour::Absorb {
                continue;
            }
            nodes += 1;
            if nodes > opt.max_nodes {
                truncated = true;
                break;
            }
            let n_g = s.rotation * n_l;
            let forward = node.k.dot(&n_g) >= 0.0;
            let (n_in, n_out) = if forward { self.n[i] } else { (self.n[i].1, self.n[i].0) };
            let eta = if forward { n_g } else { -n_g };
            let cos_i = node.k.dot(&eta).clamp(-1.0, 1.0);
            let b_in = Basis::incident(&node.k, &eta);
            if let Some(kids) = self.grating_kids(i, &p_l, &node.k, &eta, forward, n_in, n_out, s.mode == Mode::Reflect) {
                for g in kids {
                    let prt_new = prt::prt_matrix(&b_in, &g.go.bo, &g.go.jones) * node.prt;
                    let flux = node.flux * g.go.flux;
                    if power(&prt_new, flux) >= opt.threshold {
                        let mut steps = node.steps.clone();
                        steps.push((i, g.refl));
                        let mut orders = node.orders.clone();
                        orders.push(Some(g.m));
                        let mut scat = node.scat.clone();
                        scat.push(false);
                        stack.push(Node { r: hit, k: g.go.k_out, prt: prt_new, flux, steps, orders, scat, depol: node.depol, points: points.clone() });
                    }
                }
                continue;
            }
            let Ok(film) = eval_in_tangent_frame(s, &self.coatings[i], n_in, n_out, &node.k, &b_in.s, &n_l) else { continue };
            let spawn = |k_out: V3, jones: &CM2, flux: f64, reflected: bool, scattered: bool, depol: f64, stack: &mut Vec<Node>| {
                let bo = if scattered { scatter_basis(&b_in, &k_out) } else { b_in.exiting(&k_out) };
                let prt_new = prt::prt_matrix(&b_in, &bo, jones) * node.prt;
                if power(&prt_new, flux) >= opt.threshold {
                    let mut steps = node.steps.clone();
                    steps.push((i, reflected));
                    let mut orders = node.orders.clone();
                    orders.push(None);
                    let mut scat = node.scat.clone();
                    scat.push(scattered);
                    stack.push(Node { r: hit, k: k_out, prt: prt_new, flux, steps, orders, scat, depol, points: points.clone() });
                }
            };
            let mirror = s.mode == Mode::Reflect;
            let nscat = node.scat.iter().filter(|x| **x).count();
            let sc = s.scatter.as_ref().filter(|_| nscat < opt.max_scatter);
            let xref = s.rotation * V3::x();
            let side = |k_spec: V3, jones: &CM2, flux: f64, reflected: bool, stack: &mut Vec<Node>| {
                match sc.filter(|sc| sc.applies(reflected, mirror)) {
                    Some(sc) => {
                        spawn(k_spec, jones, flux * (1.0 - sc.tis), reflected, false, node.depol, stack);
                        let dp = 1.0 - (1.0 - node.depol) * (1.0 - sc.depolarization);
                        for (k_s, w) in crate::scatter::directions(sc, &k_spec, &eta, &xref) {
                            spawn(k_s, jones, flux * sc.tis * w, reflected, true, dp, stack);
                        }
                    }
                    None => spawn(k_spec, jones, flux, reflected, false, node.depol, stack),
                }
            };
            let k_t = prt::refract(&node.k, &eta, n_in.re, n_out.re);
            if s.behaviour != Behaviour::Refract || k_t.is_none() {
                side(prt::reflect(&node.k, &eta), &film.r, node.flux, true, &mut stack);
            }
            if let (Some(k_t), false) = (k_t, s.behaviour == Behaviour::Reflect) {
                let cos_o = k_t.dot(&eta).abs();
                side(k_t, &film.t, node.flux * (n_out.re * cos_o) / (n_in.re * cos_i), false, &mut stack);
            }
        }
        (out, truncated)
    }

    /// Nearest surface ahead of a node (pass-through surfaces skipped unless they
    /// are the detector): `(t, scene index, local point, local normal)`. Of
    /// coincident surfaces (within 1e-9 relative) the first in the scene wins, so
    /// a patch listed before the face it lies on (a grating region) takes the hit.
    fn nearest(&self, r: &V3, dir: &V3, keep: &dyn Fn(usize) -> bool) -> Option<(f64, usize, V3, V3)> {
        if let Some(bvh) = &self.scene.bvh {
            // same rule as the scan below, for any visiting order: the nearer hit wins, and of hits within
            // 1e-9 relative the lower scene index
            let best: std::cell::Cell<Option<(f64, usize, V3, V3)>> = std::cell::Cell::new(None);
            let mut test = |i: usize| {
                let s = &self.scene.surfaces[i].surface;
                if s.behaviour == Behaviour::Pass && !keep(i) {
                    return;
                }
                let rt = s.rotation.transpose();
                let (o, d) = (rt * (r - s.origin), rt * dir);
                if let Some((t, p, n)) = s.intersect_after(&o, &d, 1e-7) {
                    if s.aperture.contains(p.x, p.y) {
                        let better = match best.get() {
                            None => true,
                            Some(b) => {
                                let tol = 1e-9 * (1.0 + b.0.abs());
                                t < b.0 - tol || (t <= b.0 + tol && i < b.1)
                            }
                        };
                        if better {
                            best.set(Some((t, i, p, n)));
                        }
                    }
                }
            };
            bvh.visit(r, dir, &mut test, &|| best.get().map(|b| b.0).unwrap_or(f64::INFINITY));
            return best.get();
        }
        let mut best: Option<(f64, usize, V3, V3)> = None;
        for (i, ps) in self.scene.surfaces.iter().enumerate() {
            let s = &ps.surface;
            if s.behaviour == Behaviour::Pass && !keep(i) {
                continue;
            }
            let rt = s.rotation.transpose();
            let (o, d) = (rt * (r - s.origin), rt * dir);
            if let Some((t, p, n)) = s.intersect_after(&o, &d, 1e-7) {
                if s.aperture.contains(p.x, p.y) && best.as_ref().map(|b| t < b.0 - 1e-9 * (1.0 + b.0.abs())).unwrap_or(true) {
                    best = Some((t, i, p, n));
                }
            }
        }
        best
    }

    /// Every child of a node meeting surface `i` (reflected and transmitted
    /// waves, crystal modes, diffraction orders, scattered directions), filtered
    /// by the surface's mode. `az` turns the scatter grid about the normal (rad).
    #[allow(clippy::too_many_arguments)]
    /// `pick`: Monte Carlo walks pass a uniform number here, and a scattering surface then
    /// returns one scatter direction, drawn with probability w_j/W and carrying the weight W
    /// of all of them (unbiased: the walk's choice among the children is by power). `None`
    /// returns every direction (deterministic splitting).
    #[allow(clippy::too_many_arguments)]
    fn interact(&self, node: &SNode, i: usize, p_l: &V3, n_l: &V3, hit: V3, opl: f64, points: &[V3], max_scatter: usize, az: f64, pick: Option<f64>) -> Vec<SNode> {
        use crate::crystal::{children, Side, Stack};
        use crate::ray::Interaction;
        let s = &self.scene.surfaces[i].surface;
        let mut kids: Vec<SNode> = vec![];
        let n_g = s.rotation * n_l;
        let forward = node.dir.dot(&n_g) >= 0.0;
        let n_out = if forward { self.n[i].1 } else { self.n[i].0 };
        let cry_out = if forward { &self.cry[i].1 } else { &self.cry[i].0 };
        let eta = if forward { n_g } else { -n_g };
        let mirror = s.mode == Mode::Reflect;
        // the branch carries the index of the medium it is in
        let n_in = node.n;
        let pts = |extra: bool| -> Vec<V3> { let _ = extra; points.to_vec() };
        if node.cry.is_none() && cry_out.is_none() {
            // isotropic on both sides: Fresnel / thin-film coefficients
            let cos_i = node.k.dot(&eta).clamp(-1.0, 1.0);
            let b_in = Basis::incident(&node.k, &eta);
            if let Some(gk) = self.grating_kids(i, p_l, &node.k, &eta, forward, n_in, n_out, mirror) {
                for g in gk {
                    let mut st = node.steps.clone();
                    st.push(SplitStep { surface: i, interaction: if g.refl { Interaction::Reflect } else { Interaction::Refract }, mode: Some(order_label(g.m)) });
                    let prt_g = prt::prt_matrix(&b_in, &g.go.bo, &g.go.jones) * node.prt;
                    kids.push(SNode { r: hit, k: g.go.k_out, dir: g.go.k_out, n: if g.refl { n_in } else { n_out }, cry: None, e: None, prt: prt_g, flux: node.flux * g.go.flux, opl: opl + g.go.opl, steps: st, points: pts(false), nscat: node.nscat, depol: node.depol });
                }
                return kids;
            }
            let Ok(film) = eval_in_tangent_frame(s, &self.coatings[i], n_in, n_out, &node.k, &b_in.s, n_l) else { return kids };
            let k_r = prt::reflect(&node.k, &eta);
            let k_t = prt::refract(&node.k, &eta, n_in.re, n_out.re);
            let tir = !mirror && k_t.is_none();
            let sc = s.scatter.as_ref().filter(|_| node.nscat < max_scatter);
            let xref0 = s.rotation * V3::x();
            let xref = if az == 0.0 { xref0 } else { xref0 * az.cos() + eta.cross(&xref0) * az.sin() + eta * (eta.dot(&xref0) * (1.0 - az.cos())) };
            // one side of the interface: the specular child and, with a scatter model, the scattered ones
            let mut side = |k_spec: V3, jones: &CM2, flux: f64, inter: Interaction, n: C| {
                let reflected = inter != Interaction::Refract;
                let mk = |k: V3, f: f64, scattered: bool, depol: f64| {
                    let mut st = node.steps.clone();
                    st.push(SplitStep { surface: i, interaction: inter, mode: if scattered { Some("scatter".to_string()) } else { None } });
                    let bo = if scattered { scatter_basis(&b_in, &k) } else { b_in.exiting(&k) };
                    let pk = prt::prt_matrix(&b_in, &bo, jones) * node.prt;
                    SNode { r: hit, k, dir: k, n, cry: None, e: None, prt: pk, flux: f, opl, steps: st, points: points.to_vec(), nscat: node.nscat + scattered as usize, depol }
                };
                match sc.filter(|sc| sc.applies(reflected, mirror)) {
                    Some(sc) => {
                        kids.push(mk(k_spec, flux * (1.0 - sc.tis), false, node.depol));
                        let dp = 1.0 - (1.0 - node.depol) * (1.0 - sc.depolarization);
                        let dirs = crate::scatter::directions(sc, &k_spec, &eta, &xref);
                        match pick {
                            None => {
                                for (k_s, w) in dirs {
                                    kids.push(mk(k_s, flux * sc.tis * w, true, dp));
                                }
                            }
                            Some(u) => {
                                let wsum: f64 = dirs.iter().map(|d| d.1).sum();
                                if !dirs.is_empty() && wsum > 0.0 {
                                    let (mut acc, mut j) = (0.0, dirs.len() - 1);
                                    for (q, d) in dirs.iter().enumerate() {
                                        acc += d.1;
                                        if u * wsum < acc {
                                            j = q;
                                            break;
                                        }
                                    }
                                    kids.push(mk(dirs[j].0, flux * sc.tis * wsum, true, dp));
                                }
                            }
                        }
                    }
                    None => kids.push(mk(k_spec, flux, false, node.depol)),
                }
            };
            if s.behaviour != Behaviour::Refract || k_t.is_none() {
                side(k_r, &film.r, node.flux, if tir { Interaction::Tir } else { Interaction::Reflect }, n_in);
            }
            if let (Some(k_t), false) = (k_t, s.behaviour == Behaviour::Reflect) {
                let cos_o = k_t.dot(&eta).abs();
                side(k_t, &film.t, node.flux * (n_out.re * cos_o) / (n_in.re * cos_i), Interaction::Refract, n_out);
            }
            return kids;
        }
        let layers = crate::system::coating_layers(s, &self.coatings[i], &node.k, n_l);
        let stk = Stack { layers: &layers, wl_um: self.wl_um };
        let side_in = match &node.cry { Some(cr) => Side::Crystal(cr), None => Side::Iso(n_in) };
        let side_out = match cry_out { Some(cr) => Side::Crystal(cr), None => Side::Iso(n_out) };
        let Ok(cs) = children(side_in, &node.k, node.n.re, node.e.as_ref(), &eta, side_out, &stk, mirror) else { return kids };
        let any_t = cs.iter().any(|(rf, _)| rf.interaction == Interaction::Refract);
        for (rf, lab) in cs {
            let reflected = rf.interaction != Interaction::Refract;
            if (s.behaviour == Behaviour::Refract && reflected && any_t) || (s.behaviour == Behaviour::Reflect && !reflected) {
                continue;
            }
            let cry = if reflected { node.cry.clone().map(|c| c.with_sel(lab.unwrap_or(c.sel))) } else { cry_out.clone().map(|c| c.with_sel(lab.unwrap_or(c.sel))) };
            let n = if cry.is_some() { c(rf.n_out, 0.0) } else if reflected { n_in } else { n_out };
            let mut st = node.steps.clone();
            st.push(SplitStep { surface: i, interaction: rf.interaction, mode: lab.map(|l| match l {
                crate::crystal::Sel::Ordinary => "o".to_string(),
                crate::crystal::Sel::Extraordinary => "e".to_string(),
                crate::crystal::Sel::Slow => "slow".to_string(),
                crate::crystal::Sel::Fast => "fast".to_string(),
            }) });
            kids.push(SNode { r: hit, k: rf.k_out, dir: rf.dir_out, n, cry, e: rf.e_out, prt: rf.prt * node.prt, flux: node.flux * rf.flux, opl, steps: st, points: points.to_vec(), nscat: node.nscat, depol: node.depol });
        }
        kids
    }

    fn start_node(&self, ray: &Ray) -> SNode {
        let k0 = ray.k.normalize();
        // the ambient medium (a crystal start is not supported)
        SNode { r: ray.r, k: k0, dir: k0, n: self.ambient_n, cry: None, e: None, prt: CM3::identity(), flux: 1.0, opl: 0.0, steps: vec![], points: vec![ray.r], nscat: 0, depol: 0.0 }
    }

    /// Polarization ray splitting with crystals and escapes. `escape` is the
    /// length (mm) of the segment drawn for a branch leaving the system.
    pub fn split(&self, ray: &Ray, opt: &Options, escape: f64) -> SplitResult {
        let (x0, y0) = prt::transverse_basis(&ray.k);
        let power = |prt: &CM3, flux: f64| -> f64 { state_power(prt, flux, &x0, &y0, opt.state) };
        let mut res = SplitResult::default();
        let mut stack = vec![self.start_node(ray)];
        let mut nodes = 0usize;
        let det = self.scene.detector;
        while let Some(node) = stack.pop() {
            let best = self.nearest(&node.r, &node.dir, &|i| i == det);
            let pw = power(&node.prt, node.flux);
            let Some((t, i, p_l, n_l)) = best else {
                let mut points = node.points.clone();
                points.push(node.r + node.dir * escape);
                res.branches.push(SplitBranch { steps: node.steps, power: pw, detected: false, absorbed: false, r: node.r, k: node.k, dir: node.dir, points, prt: node.prt, flux: node.flux, opl: node.opl, depolarized: node.depol });
                continue;
            };
            let s = &self.scene.surfaces[i].surface;
            let hit = s.origin + s.rotation * p_l;
            let opl = node.opl + node.n.re * node.k.dot(&node.dir) * t;
            let mut points = node.points.clone();
            points.push(hit);
            if i == det || s.behaviour == Behaviour::Absorb {
                let absorbed = i != det;
                res.branches.push(SplitBranch { steps: node.steps, power: pw, detected: !absorbed, absorbed, r: hit, k: node.k, dir: node.dir, points, prt: node.prt, flux: node.flux, opl, depolarized: node.depol });
                continue;
            }
            if node.steps.len() >= opt.max_hits {
                res.dropped += pw;
                continue;
            }
            nodes += 1;
            if nodes > opt.max_nodes {
                res.truncated = true;
                break;
            }
            for child in self.interact(&node, i, &p_l, &n_l, hit, opl, &points, opt.max_scatter, 0.0, None) {
                let pc = power(&child.prt, child.flux);
                if pc >= opt.threshold {
                    stack.push(child);
                } else {
                    res.dropped += pc;
                }
            }
        }
        res
    }

    /// One Monte Carlo walk: at each interface one child is chosen with
    /// probability proportional to its power and carries the power of all of
    /// them (so the weight falls only by absorption and losses); scatter grids
    /// turn by a random azimuth. Rays end on a `detectors` surface, an absorbing
    /// surface, by escaping, past `max_hits`, or by Russian roulette below
    /// `opt.threshold` (survivors double). `rnd` gives uniform numbers in [0, 1).
    /// `pass`: detector surfaces that record the ray ([`McEnd::crossings`]) and let it go on (a dummy plane is
    /// crossed; a real surface then acts as usual). An absorbing surface with a `scatter` model is a matte black
    /// wall: `tis` of the light scatters back from it and the rest is absorbed there ([`McEnd::absorbed_along`]).
    #[allow(clippy::too_many_arguments)]
    pub fn walk(&self, ray: &Ray, opt: &Options, detectors: &[usize], pass: &[usize], rnd: &mut dyn FnMut() -> f64, escape: f64) -> McEnd {
        let (x0, y0) = prt::transverse_basis(&ray.k);
        let power = |prt: &CM3, flux: f64| -> f64 { state_power(prt, flux, &x0, &y0, opt.state) };
        let mut node = self.start_node(ray);
        let mut loss = 0.0;
        let mut scale = 1.0; // roulette factor
        let mut crossings: Vec<Crossing> = vec![];
        let mut absorbed_along: Vec<(usize, f64)> = vec![];
        loop {
            let pw = power(&node.prt, node.flux) * scale;
            let Some((t, i, p_l, n_l)) = self.nearest(&node.r, &node.dir, &|i| detectors.contains(&i) || pass.contains(&i)) else {
                let mut points = node.points;
                points.push(node.r + node.dir * escape);
                return McEnd { end: McKind::Escaped, surface: None, r: node.r, k: node.k, local: V3::zeros(), power: pw, loss, steps: node.steps, points, depolarized: node.depol, crossings, absorbed_along };
            };
            let s = &self.scene.surfaces[i].surface;
            let hit = s.origin + s.rotation * p_l;
            let opl = node.opl + node.n.re * node.k.dot(&node.dir) * t;
            let mut points = node.points.clone();
            points.push(hit);
            if pass.contains(&i) && !detectors.contains(&i) {
                crossings.push(Crossing { surface: i, local: p_l, k: node.k, power: pw, steps: node.steps.clone() });
                if s.behaviour == Behaviour::Pass {
                    node.r = hit;
                    node.opl = opl;
                    node.points = points;
                    continue;
                }
            }
            if detectors.contains(&i) || (s.behaviour == Behaviour::Absorb && s.scatter.as_ref().is_none_or(|sc| !(sc.tis > 0.0) || node.nscat >= opt.max_scatter)) {
                let end = if detectors.contains(&i) { McKind::Detected } else { McKind::Absorbed };
                return McEnd { end, surface: Some(i), r: hit, k: node.k, local: p_l, power: pw, loss, steps: node.steps, points, depolarized: node.depol, crossings, absorbed_along };
            }
            if s.behaviour == Behaviour::Absorb {
                // matte black wall: scatter tis of the light back off the surface, absorb the rest here
                let sc = s.scatter.as_ref().unwrap();
                let n_g = s.rotation * n_l;
                let eta = if node.dir.dot(&n_g) >= 0.0 { n_g } else { -n_g };
                let k_r = prt::reflect(&node.k, &eta);
                let az = 2.0 * std::f64::consts::PI * rnd();
                let xref0 = s.rotation * V3::x();
                let xref = xref0 * az.cos() + eta.cross(&xref0) * az.sin() + eta * (eta.dot(&xref0) * (1.0 - az.cos()));
                let dirs = crate::scatter::directions(sc, &k_r, &eta, &xref);
                let wsum: f64 = dirs.iter().map(|d| d.1).sum();
                if dirs.is_empty() || !(wsum > 0.0) {
                    return McEnd { end: McKind::Absorbed, surface: Some(i), r: hit, k: node.k, local: p_l, power: pw, loss, steps: node.steps, points, depolarized: node.depol, crossings, absorbed_along };
                }
                let u = rnd() * wsum;
                let (mut acc, mut pick) = (0.0, dirs.len() - 1);
                for (j, d) in dirs.iter().enumerate() {
                    acc += d.1;
                    if u < acc {
                        pick = j;
                        break;
                    }
                }
                let k_s = dirs[pick].0;
                let b_in = Basis::incident(&node.k, &eta);
                let bo = scatter_basis(&b_in, &k_s);
                let prt_s = prt::prt_matrix(&b_in, &bo, &CM2::identity()) * node.prt;
                let mut st = node.steps.clone();
                st.push(SplitStep { surface: i, interaction: crate::ray::Interaction::Reflect, mode: Some("scatter".to_string()) });
                let flux = node.flux * sc.tis.min(1.0) * wsum;
                let depol = 1.0 - (1.0 - node.depol) * (1.0 - sc.depolarization);
                node = SNode { r: hit, k: k_s, dir: k_s, n: node.n, cry: None, e: None, prt: prt_s, flux, opl, steps: st, points, nscat: node.nscat + 1, depol };
                let p_now = power(&node.prt, node.flux) * scale;
                absorbed_along.push((i, (pw - p_now).max(0.0)));
                if p_now < opt.threshold {
                    if rnd() < 0.5 {
                        scale *= 2.0;
                    } else {
                        return McEnd { end: McKind::Lost, surface: Some(i), r: hit, k: node.k, local: p_l, power: 0.0, loss: loss + p_now, steps: node.steps, points: node.points, depolarized: node.depol, crossings, absorbed_along };
                    }
                }
                continue;
            }
            if node.steps.len() >= opt.max_hits {
                return McEnd { end: McKind::Lost, surface: Some(i), r: hit, k: node.k, local: p_l, power: pw, loss, steps: node.steps, points, depolarized: node.depol, crossings, absorbed_along };
            }
            let az = if s.scatter.is_some() { 2.0 * std::f64::consts::PI * rnd() } else { 0.0 };
            let pick = if s.scatter.is_some() { Some(rnd()) } else { None };
            let kids = self.interact(&node, i, &p_l, &n_l, hit, opl, &points, opt.max_scatter, az, pick);
            let pws: Vec<f64> = kids.iter().map(|k| power(&k.prt, k.flux) * scale).collect();
            let total: f64 = pws.iter().sum();
            if kids.is_empty() || !(total > 0.0) {
                return McEnd { end: McKind::Absorbed, surface: Some(i), r: hit, k: node.k, local: p_l, power: pw, loss, steps: node.steps, points, depolarized: node.depol, crossings, absorbed_along };
            }
            if pw - total > 1e-12 * pw {
                loss += pw - total;
            }
            let u = rnd() * total;
            let mut acc = 0.0;
            let mut pick = kids.len() - 1;
            for (j, p) in pws.iter().enumerate() {
                acc += p;
                if u < acc {
                    pick = j;
                    break;
                }
            }
            let mut child = kids.into_iter().nth(pick).unwrap();
            // the chosen child carries the power of all the children
            child.flux *= total / pws[pick];
            node = child;
            let p_now = power(&node.prt, node.flux) * scale;
            if p_now < opt.threshold {
                if rnd() < 0.5 {
                    scale *= 2.0;
                } else {
                    return McEnd { end: McKind::Lost, surface: Some(i), r: hit, k: node.k, local: p_l, power: 0.0, loss: loss + p_now, steps: node.steps, points: node.points, depolarized: node.depol, crossings, absorbed_along };
                }
            }
        }
    }
}

fn state_power(prt: &CM3, flux: f64, x0: &V3, y0: &V3, state: Option<(C, C)>) -> f64 {
    let amp = |e: CV3| e.iter().map(|z| z.norm_sqr()).sum::<f64>();
    match state {
        Some((a, b)) => amp(prt * (cv(x0) * a + cv(y0) * b)) * flux / (a.norm_sqr() + b.norm_sqr()),
        None => 0.5 * (amp(prt * cv(x0)) + amp(prt * cv(y0))) * flux,
    }
}

/// How a Monte Carlo ray ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum McKind {
    Detected,
    Absorbed,
    Escaped,
    Lost,
}

/// The end of one Monte Carlo walk.
#[derive(Clone, Debug)]
pub struct McEnd {
    pub end: McKind,
    /// Scene surface where it ended (detected, absorbed or lost there).
    pub surface: Option<usize>,
    pub r: V3,
    pub k: V3,
    /// Landing point in that surface's local frame.
    pub local: V3,
    /// Power carried at the end (fraction of the ray's start power).
    pub power: f64,
    /// Power lost on the way (absorbing coatings, evanescent waves, dropped orders).
    pub loss: f64,
    pub steps: Vec<SplitStep>,
    pub points: Vec<V3>,
    pub depolarized: f64,
    /// Pass-through detectors crossed on the way, in order.
    pub crossings: Vec<Crossing>,
    /// Power absorbed on the way by matte (scattering) absorbers: (surface, power).
    pub absorbed_along: Vec<(usize, f64)>,
}

/// A ray crossing a pass-through detector.
#[derive(Clone, Debug)]
pub struct Crossing {
    pub surface: usize,
    /// Point in the surface's local frame.
    pub local: V3,
    pub k: V3,
    pub power: f64,
    pub steps: Vec<SplitStep>,
}
