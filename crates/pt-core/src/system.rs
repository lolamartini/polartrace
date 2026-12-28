//! Sequential optical system and the polarization ray tracer.
use crate::material::Material;
use crate::math::*;
use crate::polarization::{jones_to_mueller, Mueller};
use crate::prt::{self, Basis};
use crate::ray::*;
use crate::surface::*;
use crate::thinfilm::coating::{Coating, ResolvedCoating};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

/// A sequential system: rays visit `surfaces` in order. Each region of space
/// between surfaces has its own material (the `material_after` of the last
/// refracting surface; `ambient` before the first).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct System {
    #[serde(default)]
    pub name: String,
    pub ambient: Material,
    pub surfaces: Vec<Surface>,
}

/// A system with indices and coatings resolved at one wavelength. Build once per
/// wavelength, then trace any number of rays (thread-safe).
pub struct PreparedSystem<'a> {
    pub system: &'a System,
    pub wavelength_um: f64,
    /// Index of the ambient medium the ray starts in.
    pub n_ambient: C,
    /// Index of each surface's `material_after`.
    pub n_after: Vec<C>,
    pub coatings: Vec<ResolvedCoating>,
    /// Crystal after each surface (refracting surfaces only), resolved at this wavelength.
    pub crystals: Vec<Option<Result<crate::crystal::Resolved, String>>>,
    /// Gratings resolved at this wavelength.
    pub gratings: Vec<Option<Result<crate::rcwa::Resolved, String>>>,
    /// RCWA solutions by (surface, kx₀, ky₀, λ/Λ) bit patterns.
    pub gcache: GCache,
    /// The fast geometric tracer for ray aiming, built on first use (`None`: the system needs the full tracer).
    pub aimer: std::sync::OnceLock<Option<crate::batch::Aimer>>,
}

impl System {
    pub fn new(name: &str) -> System {
        System { name: name.to_string(), ambient: Material::air(), surfaces: vec![] }
    }
    pub fn push(&mut self, s: Surface) -> &mut Self {
        self.surfaces.push(s);
        self
    }

    /// The image (detector) surface: the last surface of the sequential path.
    pub fn image(&self) -> Option<&Surface> {
        self.surfaces.iter().rev().find(|s| !s.nonseq)
    }

    /// Load meshes referenced by `Shape::Mesh` surfaces (after deserialization).
    pub fn load_meshes(&mut self) -> Result<(), String> {
        for s in &mut self.surfaces {
            if let Shape::Mesh { path, mesh } = &mut s.shape {
                if mesh.is_none() {
                    *mesh = Some(std::sync::Arc::new(crate::mesh::Mesh::from_stl(&*path)?));
                }
            }
        }
        Ok(())
    }

    pub fn prepare(&self, wavelength_um: f64) -> PreparedSystem<'_> {
        let n_ambient = self.ambient.index(wavelength_um);
        // a crystal space uses n_o (first index) wherever a scalar index is needed (paraxial, ghosts)
        let n_after = self
            .surfaces
            .iter()
            .map(|s| match &s.crystal {
                Some(cr) if s.mode == Mode::Refract && !cr.indices.is_empty() => cr.indices[0].index(wavelength_um),
                _ => s.material_after.index(wavelength_um),
            })
            .collect();
        let coatings = self.surfaces.iter().map(|s| s.coating.resolve(wavelength_um)).collect();
        let crystals = self
            .surfaces
            .iter()
            .map(|s| match &s.crystal {
                Some(cr) if s.mode == Mode::Refract => Some(cr.resolve(&s.rotation, wavelength_um)),
                _ => None,
            })
            .collect();
        let gratings = self.surfaces.iter().map(|s| s.grating.as_ref().map(|g| crate::rcwa::resolve(g, wavelength_um))).collect();
        PreparedSystem { system: self, wavelength_um, n_ambient, n_after, coatings, crystals, gratings, gcache: Default::default(), aimer: Default::default() }
    }

    /// Trace one ray (prepares the system for the ray's wavelength).
    pub fn trace(&self, ray: &Ray) -> RayPath {
        self.prepare(ray.wavelength_um).trace(ray)
    }
}

/// One diffraction order at a grating surface.
pub struct GratingOrder {
    pub k_out: V3,
    pub bo: Basis,
    pub flux: f64,
    pub opl: f64,
    pub jones: CM2,
}


pub type GCache = std::sync::Mutex<std::collections::HashMap<(usize, u64, u64, u64), std::sync::Arc<crate::rcwa::Solution>>>;

/// Diffraction order `m` of a grating on the reflected (`refl`) or transmitted
/// side. `groove` is the index filling the grooves when none is given (the
/// incident medium in sequential traces, the front medium in ghost traces).
/// `key` identifies the surface (and side of incidence) in the solution cache.
#[allow(clippy::too_many_arguments)]
pub fn grating_order_m(wl: f64, cache: &GCache, key_i: usize, rg: &crate::rcwa::Resolved, surf: &Surface, p_l: &V3, k: &V3, eta: &V3, n_in: C, n_out: C, groove: C, m: i32, refl: bool, geo: bool) -> Result<Option<GratingOrder>, String> {
    use crate::rcwa::{cdv, cmul, kz_branch};
    let i = key_i;
    let g = &rg.g;
    // a diffractive phase surface: the local period and direction from ∇φ
    let (period_um, angle_deg, phase_opl, eff) = match &g.phase {
        None => (g.period_um, g.angle_deg, None, 1.0),
        Some(ph) => {
            let (gx_, gy_) = ph.grad(p_l.x, p_l.y);
            let gn = gx_.hypot(gy_);
            let per = if gn > 1e-12 { 2.0 * std::f64::consts::PI / gn * 1e3 } else { f64::INFINITY };
            let ang = if gn > 1e-12 { gy_.atan2(gx_).to_degrees() } else { 0.0 };
            (per, ang, Some(m as f64 * ph.phase(p_l.x, p_l.y) * wl * 1e-3 / (2.0 * std::f64::consts::PI)), ph.efficiency(m, wl))
        }
    };
    let a = angle_deg.to_radians();
    let tv = surf.rotation * V3::new(a.cos(), a.sin(), 0.0);
    let gz = *eta;
    let tp = tv - gz * tv.dot(&gz);
    let tn = tp.norm();
    if tn < 1e-9 {
        return Ok(None);
    }
    let gx = tp * (1.0 / tn);
    let gy = gz.cross(&gx);
    let ratio = wl / period_um * tn;
    let n1 = n_in.re;
    let (kx0, ky0, kz0) = (n1 * k.dot(&gx), n1 * k.dot(&gy), n1 * k.dot(&gz));
    let kxm = kx0 + m as f64 * ratio;
    let eo = if refl { cmul((n_in.re, n_in.im), (n_in.re, n_in.im)) } else { cmul((n_out.re, n_out.im), (n_out.re, n_out.im)) };
    let kzm = kz_branch(eo.0 - kxm * kxm - ky0 * ky0, eo.1);
    if !(kzm.0 > 1e-9) {
        return Ok(None);
    }
    let k_out = (gx * kxm + gy * ky0 + gz * (if refl { -kzm.0 } else { kzm.0 })).normalize();
    let flux = if kz0.abs() > 0.0 { kzm.0 / kz0 } else { 0.0 };
    let bi = Basis::incident(k, eta);
    let so = k_out.cross(eta);
    let sn = so.norm();
    let so = if sn < 1e-12 { (bi.s - k_out * bi.s.dot(&k_out)).normalize() } else { so * (1.0 / sn) };
    let bo = Basis { s: so, p: k_out.cross(&so), k: k_out };
    let opl = phase_opl.unwrap_or_else(|| m as f64 * (wl / period_um) * (p_l.x * a.cos() + p_l.y * a.sin()));
    if geo {
        return Ok(Some(GratingOrder { k_out, bo, flux, opl, jones: CM2::zeros() }));
    }
    let (es, ep): ([crate::rcwa::Z; 3], [crate::rcwa::Z; 3]);
    if g.is_ideal() {
        let w = |kk: &V3| (gy - kk * gy.dot(kk)).normalize();
        let (wi, wo) = (w(k), w(&k_out));
        let (pi, po) = (k.cross(&wi), k_out.cross(&wo));
        let amp = eff.sqrt() / flux.sqrt();
        let (tpa, tba) = (g.t_pass.unwrap_or(1.0) * amp, g.t_block.unwrap_or(if g.phase.is_some() { 1.0 } else { 0.0 }) * amp);
        let out = |e: &V3| -> [crate::rcwa::Z; 3] { std::array::from_fn(|j| (tpa * pi.dot(e) * po[j] + tba * wi.dot(e) * wo[j], 0.0)) };
        es = out(&bi.s);
        ep = out(&bi.p);
    } else {
        let nh = g.harmonics();
        if m.unsigned_abs() as usize > nh {
            return Err("grating order beyond the harmonics".into());
        }
        let key = (i, kx0.to_bits(), ky0.to_bits(), ratio.to_bits());
        let cached = cache.lock().unwrap().get(&key).cloned();
        let sol = match cached {
            Some(s) => s,
            None => {
                let tg = |e: &V3| [(e.dot(&gx), 0.0), (e.dot(&gy), 0.0)];
                let e1 = cmul((n_in.re, n_in.im), (n_in.re, n_in.im));
                let layer = crate::rcwa::Layer { n: nh, kx0, ky0, ratio, d: 2.0 * std::f64::consts::PI * g.depth_um / wl, fill: g.fill, shift: 0.0, er: rg.er, eg: rg.eg.unwrap_or(cmul((groove.re, groove.im), (groove.re, groove.im))), eps1: e1, eps2: cmul((n_out.re, n_out.im), (n_out.re, n_out.im)), er_t: rg.er_t, eg_t: rg.eg_t, pg: rg.pg };
                let s = std::sync::Arc::new(crate::rcwa::rcwa_profile(g, &layer, &[tg(&bi.s), tg(&bi.p)])?);
                cache.lock().unwrap().insert(key, s.clone());
                s
            }
        };
        let idx = (m + nh as i32) as usize;
        let (side, kzz) = if refl { (&sol.refl, sol.k1[idx]) } else { (&sol.trans, sol.k2[idx]) };
        let full = |e: &[crate::rcwa::Z; 2]| -> [crate::rcwa::Z; 3] {
            let num = (e[0].0 * kxm + e[1].0 * ky0, e[0].1 * kxm + e[1].1 * ky0);
            let q = cdv(num.0, num.1, kzz.0, kzz.1);
            let ez = if refl { q } else { (-q.0, -q.1) };
            std::array::from_fn(|j| (e[0].0 * gx[j] + e[1].0 * gy[j] + ez.0 * gz[j], e[0].1 * gx[j] + e[1].1 * gy[j] + ez.1 * gz[j]))
        };
        es = full(&side[0][idx]);
        ep = full(&side[1][idx]);
    }
    let pr = |u: &V3, e: &[crate::rcwa::Z; 3]| c(e[0].0 * u[0] + e[1].0 * u[1] + e[2].0 * u[2], e[0].1 * u[0] + e[1].1 * u[1] + e[2].1 * u[2]);
    let jones = CM2::new(pr(&bo.s, &es), pr(&bo.s, &ep), pr(&bo.p, &es), pr(&bo.p, &ep));
    Ok(Some(GratingOrder { k_out, bo, flux, opl, jones }))
}

impl PreparedSystem<'_> {
    /// Direction, (s, p) → (s′, p′) Jones matrix, flux factor and phase (as optical path) of the traced
    /// order of a grating surface; `None` if that order is evanescent (mirrors gratingOrder in engine.js).
    #[allow(clippy::too_many_arguments)]
    pub fn grating_order(&self, i: usize, rg: &crate::rcwa::Resolved, surf: &Surface, p_l: &V3, k: &V3, eta: &V3, n_in: C, n_out: C, refl: bool, geo: bool) -> Result<Option<GratingOrder>, String> {
        grating_order_m(self.wavelength_um, &self.gcache, i, rg, surf, p_l, k, eta, n_in, n_out, n_in, rg.g.order, refl, geo)
    }

    /// Trace many rays in parallel.
    pub fn trace_all(&self, rays: &[Ray]) -> Vec<RayPath> {
        rays.par_iter().map(|r| self.trace(r)).collect()
    }

    /// Trace a single ray through every surface, recording the full
    /// polarization state at each interaction.
    pub fn trace(&self, ray: &Ray) -> RayPath {
        self.trace_opt(ray, false)
    }

    /// Geometry only: coatings, PRT and Jones matrices are skipped outside
    /// crystals, and the polarization fields of every hit are zero.
    pub fn trace_geometric(&self, ray: &Ray) -> RayPath {
        self.trace_opt(ray, true)
    }

    pub fn trace_opt(&self, ray: &Ray, geo: bool) -> RayPath {
        let mut hits: Vec<RayHit> = Vec::with_capacity(self.system.surfaces.len());
        let mut r = ray.r;
        let mut k = ray.k;
        let mut prt_cum = CM3::identity();
        let mut q_cum = M3::identity();
        let mut opl_cum = 0.0;
        let mut flux_cum = 1.0;
        let mut first_basis: Option<Basis> = None;
        let mut status = RayStatus::Ok;
        // The medium the ray is currently in: changes only on actual refraction.
        let mut n_cur = self.n_ambient;
        // In a crystal: the resolved crystal, the ray (energy) direction and the mode field.
        let mut cry_cur: Option<crate::crystal::Resolved> = None;
        let mut dir = k;
        let mut e_cur: Option<CV3> = None;
        // Row whose stress birefringence acts in the current medium.
        let mut stress_cur: Option<usize> = None;
        // Row whose gradient-index medium the ray is in.
        let mut grin_cur: Option<usize> = None;

        for (i, surf) in self.system.surfaces.iter().enumerate() {
            if surf.nonseq || surf.behaviour == crate::surface::Behaviour::Pass {
                continue;
            }
            // through a gradient-index medium: a curved path to this surface
            let mut grin_opl: Option<f64> = None;
            let mut grin_hit: Option<(f64, V3, V3)> = None;
            let mut grin_via: Vec<V3> = vec![];
            if let Some(j) = grin_cur {
                let sj = &self.system.surfaces[j];
                let Some(g) = sj.grin.as_ref().and_then(|gr| crate::grin::propagate(gr, &sj.rotation, &sj.origin, self.n_after[j].re, &r, &k, surf)) else {
                    status = RayStatus::Missed { surface: i };
                    break;
                };
                if !geo {
                    prt_cum = g.transport.map(|x| c(x, 0.0)) * prt_cum;
                }
                q_cum = g.transport * q_cum;
                k = g.k_end;
                dir = g.k_end;
                n_cur = c(g.n_end, n_cur.im);
                grin_opl = Some(g.opl);
                grin_hit = Some((g.arc, g.p_l, g.n_l));
                grin_via = g.via;
            }
            let n_in = n_cur;
            let mut n_out = self.n_after[i];
            let rt = surf.rotation.transpose();
            let o_l = rt * (r - surf.origin);
            let d_l = rt * dir;
            let Some((t, p_l, n_l)) = grin_hit.or_else(|| surf.intersect_local(&o_l, &d_l)) else {
                status = RayStatus::Missed { surface: i };
                break;
            };
            let seg_opl = grin_opl.unwrap_or(n_in.re * t);
            // entering a gradient-index medium: the index where the ray enters
            if let (Some(g), None) = (&surf.grin, &self.crystals[i]) {
                n_out = c(g.index(n_out.re, &p_l), n_out.im);
            }
            if !surf.aperture.contains(p_l.x, p_l.y) {
                status = RayStatus::Vignetted { surface: i };
                break;
            }
            if surf.behaviour == crate::surface::Behaviour::Absorb {
                status = RayStatus::Absorbed { surface: i };
                break;
            }
            let hit = surf.origin + surf.rotation * p_l;
            let mut eta = surf.rotation * n_l;
            if eta.dot(&dir) < 0.0 {
                eta = -eta;
            }
            let cos_i = k.dot(&eta).clamp(-1.0, 1.0);
            // stress birefringence along the segment just travelled (isotropic media only)
            let ps: Option<CM3> = match (stress_cur, geo, &cry_cur) {
                (Some(j), false, None) if grin_cur.is_none() => {
                    let sj = &self.system.surfaces[j];
                    sj.stress.as_ref().map(|st| crate::stress::segment_prt(st, &sj.rotation, &sj.origin, &r, &hit, &k, self.wavelength_um))
                }
                _ => None,
            };
            if let Some(ps) = &ps {
                prt_cum = ps * prt_cum;
            }
            // fold the stress retarder into the hit just recorded, and note the medium's stress
            let after_hit = |hits: &mut Vec<RayHit>, stress_cur: &mut Option<usize>, grin_cur: &mut Option<usize>, refracted: bool, crystal_after: bool| {
                if let (Some(ps), Some(h)) = (&ps, hits.last_mut()) {
                    let js = prt::jones_from_prt(ps, &h.basis_in, &h.basis_in);
                    h.prt *= ps;
                    h.jones *= js;
                    h.mueller = jones_to_mueller(&h.jones);
                }
                if refracted {
                    *stress_cur = if crystal_after { None } else { surf.stress.as_ref().map(|_| i) };
                    *grin_cur = if crystal_after { None } else { surf.grin.as_ref().map(|_| i) };
                }
            };

            // A crystal on either side: anisotropic interface solver.
            let cry_next = match &self.crystals[i] {
                Some(Ok(cr)) => Some(cr.clone()),
                Some(Err(_)) => {
                    status = RayStatus::Unsupported { surface: i };
                    break;
                }
                None => None,
            };
            if cry_cur.is_some() || cry_next.is_some() {
                use crate::crystal::{interact, Sel, Side, Stack};
                let mirror = surf.mode == Mode::Reflect;
                let refl_sel = match surf.reflect_mode.as_deref().map(Sel::parse) {
                    Some(Ok(sl)) => Some(sl),
                    Some(Err(_)) => {
                        status = RayStatus::Unsupported { surface: i };
                        break;
                    }
                    None => None,
                };
                let layers = coating_layers(surf, &self.coatings[i], &k, &n_l);
                let stack = Stack { layers: &layers, wl_um: self.wavelength_um };
                let side_in = match &cry_cur { Some(cr) => Side::Crystal(cr), None => Side::Iso(n_in) };
                let side_out = match (&cry_next, mirror) { (Some(cr), false) => Side::Crystal(cr), _ => Side::Iso(n_out) };
                let rf = match interact(side_in, &k, n_in.re, e_cur.as_ref(), &eta, side_out, &stack, mirror, refl_sel) {
                    Ok(x) => x,
                    Err(_) => {
                        status = RayStatus::Evanescent { surface: i };
                        break;
                    }
                };
                let reflecting = rf.interaction != Interaction::Refract;
                let b_in = Basis::incident(&k, &eta);
                let b_out = b_in.exiting(&rf.k_out);
                let p = rf.prt;
                let pr = |a: &V3, m: &CM3, b: &V3| -> C {
                    let mut s = c(0.0, 0.0);
                    for i in 0..3 {
                        for j in 0..3 {
                            s += m[(i, j)] * (a[i] * b[j]);
                        }
                    }
                    s
                };
                let jones = CM2::new(pr(&b_out.s, &p, &b_in.s), pr(&b_out.s, &p, &b_in.p), pr(&b_out.p, &p, &b_in.s), pr(&b_out.p, &p, &b_in.p));
                let q = prt::q_matrix(&b_in, &b_out, reflecting);
                prt_cum = p * prt_cum;
                q_cum = q * q_cum;
                let bulk = bulk_transmittance(n_in, t, self.wavelength_um);
                flux_cum *= rf.flux * bulk;
                let fb = *first_basis.get_or_insert(b_in);
                let jones_cum = prt::jones_from_prt(&prt_cum, &fb, &b_out);
                let opl = n_in.re * k.dot(&dir) * t;
                opl_cum += opl;
                // medium after: the incident one on reflection, else the next one
                let (n_after_c, cry_after) = if reflecting {
                    match &cry_cur {
                        Some(cr) => (c(rf.n_out, 0.0), Some(cr.with_sel(rf.sel_out.unwrap_or(cr.sel)))),
                        None => (n_in, None),
                    }
                } else {
                    match &cry_next {
                        Some(cr) => (c(rf.n_out, 0.0), Some(cr.clone())),
                        None => (n_out, None),
                    }
                };
                // atan2 rather than acos: well conditioned at normal incidence
                let aoe_c = rf.k_out.cross(&eta).norm().atan2(rf.k_out.dot(&eta).abs());
                hits.push(RayHit {
                    surface: i,
                    interaction: rf.interaction,
                    r: hit,
                    normal: eta,
                    k_in: k,
                    k_out: rf.k_out,
                    n_in,
                    n_out: n_after_c,
                    aoi: k.cross(&eta).norm().atan2(k.dot(&eta)),
                    aoe: aoe_c,
                    basis_in: b_in,
                    basis_out: b_out,
                    jones: if geo { CM2::zeros() } else { jones },
                    prt: if geo { CM3::zeros() } else { p },
                    prt_cum: if geo { CM3::zeros() } else { prt_cum },
                    q,
                    q_cum,
                    jones_cum: if geo { CM2::zeros() } else { jones_cum },
                    mueller: if geo { Mueller::zeros() } else { jones_to_mueller(&jones) },
                    mueller_cum: if geo { Mueller::zeros() } else { jones_to_mueller(&jones_cum) },
                    flux_factor: rf.flux * bulk,
                    flux_factor_cum: flux_cum,
                    path: t,
                    opl,
                    opl_cum,
                via: grin_via.clone(),
                });
                after_hit(&mut hits, &mut stress_cur, &mut grin_cur, !reflecting, cry_after.is_some());
                r = hit;
                k = rf.k_out;
                dir = rf.dir_out;
                n_cur = n_after_c;
                cry_cur = cry_after;
                e_cur = rf.e_out;
                continue;
            }

            if let Some(rg) = &self.gratings[i] {
                let reflecting = surf.mode == Mode::Reflect;
                let gr = match rg.as_ref().map_err(|e| e.clone()).and_then(|rg| self.grating_order(i, rg, surf, &p_l, &k, &eta, n_in, n_out, reflecting, geo)) {
                    Ok(Some(g)) => g,
                    Ok(None) => {
                        status = RayStatus::Evanescent { surface: i };
                        break;
                    }
                    Err(_) => {
                        status = RayStatus::Unsupported { surface: i };
                        break;
                    }
                };
                let b_in = Basis::incident(&k, &eta);
                let b_out = gr.bo;
                let k_out = gr.k_out;
                if reflecting {
                    n_out = n_in;
                }
                let p = if geo { CM3::zeros() } else { prt::prt_matrix(&b_in, &b_out, &gr.jones) };
                let q = prt::q_matrix(&b_in, &b_out, reflecting);
                if !geo {
                    prt_cum = p * prt_cum;
                }
                q_cum = q * q_cum;
                let bulk = bulk_transmittance(n_in, t, self.wavelength_um);
                flux_cum *= gr.flux * bulk;
                let fb = *first_basis.get_or_insert(b_in);
                let jones_cum = if geo { CM2::zeros() } else { prt::jones_from_prt(&prt_cum, &fb, &b_out) };
                let opl = seg_opl + gr.opl;
                opl_cum += opl;
                let cos_o = k_out.dot(&eta).abs();
                hits.push(RayHit {
                    surface: i,
                    interaction: if reflecting { Interaction::Reflect } else { Interaction::Refract },
                    r: hit,
                    normal: eta,
                    k_in: k,
                    k_out,
                    n_in,
                    n_out,
                    aoi: k.cross(&eta).norm().atan2(k.dot(&eta)),
                    aoe: cos_o.clamp(-1.0, 1.0).acos(),
                    basis_in: b_in,
                    basis_out: b_out,
                    jones: if geo { CM2::zeros() } else { gr.jones },
                    prt: p,
                    prt_cum: if geo { CM3::zeros() } else { prt_cum },
                    q,
                    q_cum,
                    jones_cum,
                    mueller: if geo { Mueller::zeros() } else { jones_to_mueller(&gr.jones) },
                    mueller_cum: if geo { Mueller::zeros() } else { jones_to_mueller(&jones_cum) },
                    flux_factor: gr.flux * bulk,
                    flux_factor_cum: flux_cum,
                    path: t,
                    opl,
                    opl_cum,
                via: grin_via.clone(),
                });
                after_hit(&mut hits, &mut stress_cur, &mut grin_cur, !reflecting, false);
                r = hit;
                k = k_out;
                dir = k_out;
                n_cur = n_out;
                continue;
            }

            // Direction after the surface
            let (k_out, interaction) = match surf.mode {
                Mode::Reflect => (prt::reflect(&k, &eta), Interaction::Reflect),
                Mode::Refract => match prt::refract(&k, &eta, n_in.re, n_out.re) {
                    Some(ko) => (ko, Interaction::Refract),
                    None => (prt::reflect(&k, &eta), Interaction::Tir),
                },
            };
            let reflecting = interaction != Interaction::Refract;

            let b_in = Basis::incident(&k, &eta);
            let b_out = b_in.exiting(&k_out);
            let n_behind = n_out;
            let jones = if geo {
                CM2::zeros()
            } else {
                let film = match eval_in_tangent_frame(surf, &self.coatings[i], n_in, n_behind, &k, &b_in.s, &n_l) {
                    Ok(f) => f,
                    Err(_) => {
                        status = RayStatus::CoatingError { surface: i };
                        break;
                    }
                };
                if reflecting { film.r } else { film.t }
            };
            if reflecting {
                n_out = n_in;
            }
            let cos_o = k_out.dot(&eta).abs();
            // a ray exactly tangent to the surface (cos θ = 0) carries no power across it: the limit of |t|²·flux is 0
            let flux = if reflecting { 1.0 } else if n_in.re * cos_i > 0.0 { (n_out.re * cos_o) / (n_in.re * cos_i) } else { 0.0 };

            let p = if geo { CM3::zeros() } else { prt::prt_matrix(&b_in, &b_out, &jones) };
            let q = prt::q_matrix(&b_in, &b_out, reflecting);
            if !geo {
                prt_cum = p * prt_cum;
            }
            q_cum = q * q_cum;
            let flux = flux * bulk_transmittance(n_in, t, self.wavelength_um);
            flux_cum *= flux;
            let fb = *first_basis.get_or_insert(b_in);
            let jones_cum = if geo { CM2::zeros() } else { prt::jones_from_prt(&prt_cum, &fb, &b_out) };
            let opl = seg_opl;
            opl_cum += opl;

            hits.push(RayHit {
                surface: i,
                interaction,
                r: hit,
                normal: eta,
                k_in: k,
                k_out,
                n_in,
                n_out,
                aoi: k.cross(&eta).norm().atan2(k.dot(&eta)),
                aoe: cos_o.clamp(-1.0, 1.0).acos(),
                basis_in: b_in,
                basis_out: b_out,
                jones,
                prt: p,
                prt_cum: if geo { CM3::zeros() } else { prt_cum },
                q,
                q_cum,
                jones_cum,
                mueller: if geo { Mueller::zeros() } else { jones_to_mueller(&jones) },
                mueller_cum: if geo { Mueller::zeros() } else { jones_to_mueller(&jones_cum) },
                flux_factor: flux,
                flux_factor_cum: flux_cum,
                path: t,
                opl,
                opl_cum,
                via: grin_via.clone(),
            });
            after_hit(&mut hits, &mut stress_cur, &mut grin_cur, interaction == Interaction::Refract, false);
            r = hit;
            k = k_out;
            dir = k_out;
            n_cur = n_out;
        }
        RayPath { start: *ray, hits, status, end: Ray { r, k, wavelength_um: ray.wavelength_um } }
    }
}

/// Internal transmittance of a straight path of `t` mm through a medium of
/// complex index `n` at `wl_um`: exp(−4πκt/λ) (Beer–Lambert with α = 4πκ/λ).
pub fn bulk_transmittance(n: C, t: f64, wl_um: f64) -> f64 {
    if n.im > 0.0 && t > 0.0 { (-4.0 * std::f64::consts::PI * n.im * t * 1000.0 / wl_um).exp() } else { 1.0 }
}

/// Evaluate a coating for a ray at a surface intercept. The coating frame is the
/// tangent frame there: z is the surface's own (unflipped) normal, x is the
/// surface's local x axis projected onto the tangent plane, so a coating on a
/// curved surface sees the local angle of incidence and anisotropic layers keep
/// a defined azimuth. `n_local` is the surface normal in local coordinates.
pub fn eval_in_tangent_frame(
    surf: &Surface,
    coating: &ResolvedCoating,
    n_in: C,
    n_out: C,
    k: &V3,
    s: &V3,
    n_local: &V3,
) -> Result<crate::thinfilm::FilmJones, String> {
    let tapered;
    let coating = match &surf.coating_taper {
        Some(tp) => {
            tapered = coating.scaled(tp.factor(n_local.z));
            &tapered
        }
        None => coating,
    };
    let n_g = surf.rotation * n_local;
    let x_ref = surf.rotation * V3::x();
    let mut x_t = x_ref - n_g * x_ref.dot(&n_g);
    if x_t.norm() < 1e-9 {
        let y_ref = surf.rotation * V3::y();
        x_t = y_ref - n_g * y_ref.dot(&n_g);
    }
    let x_t = x_t.normalize();
    let y_t = n_g.cross(&x_t);
    let k_t = V3::new(k.dot(&x_t), k.dot(&y_t), k.dot(&n_g));
    let s_t = V3::new(s.dot(&x_t), s.dot(&y_t), s.dot(&n_g));
    coating.eval(n_in, n_out, &k_t, Some(&s_t))
}

/// Coating layers as global dielectric tensors (iso: n² I; anisotropic: the
/// film tensor in the surface's tangent frame, as `eval_in_tangent_frame`), in
/// the order a ray with wave direction `k` meets them.
pub fn coating_layers(surf: &Surface, coating: &ResolvedCoating, k: &V3, n_local: &V3) -> Vec<(CM3, f64)> {
    let tapered;
    let coating = match &surf.coating_taper {
        Some(tp) => {
            tapered = coating.scaled(tp.factor(n_local.z));
            &tapered
        }
        None => coating,
    };
    let n_g = surf.rotation * n_local;
    let mut out: Vec<(CM3, f64)> = if coating.isotropic {
        coating.iso.iter().map(|l| (CM3::identity() * (l.n * l.n), l.d_nm)).collect()
    } else {
        let x_ref = surf.rotation * V3::x();
        let mut x_t = x_ref - n_g * x_ref.dot(&n_g);
        if x_t.norm() < 1e-9 {
            let y_ref = surf.rotation * V3::y();
            x_t = y_ref - n_g * y_ref.dot(&n_g);
        }
        let x_t = x_t.normalize();
        let y_t = n_g.cross(&x_t);
        let t = M3::from_columns(&[x_t, y_t, n_g]);
        coating
            .aniso
            .iter()
            .map(|l| {
                let mut g = CM3::zeros();
                for i in 0..3 {
                    for j in 0..3 {
                        let mut s = c(0.0, 0.0);
                        for a in 0..3 {
                            for b in 0..3 {
                                s += l.eps[(a, b)] * (t[(i, a)] * t[(j, b)]);
                            }
                        }
                        g[(i, j)] = s;
                    }
                }
                (g, l.d_nm)
            })
            .collect()
    };
    if k.dot(&n_g) < 0.0 {
        out.reverse();
    }
    out
}

/// One row of a lens prescription (Zemax-style): radius of curvature, thickness
/// to the next surface, medium after the surface, semi-diameter.
#[derive(Clone, Debug)]
pub struct Row {
    pub name: String,
    pub radius: f64,
    pub conic: f64,
    pub thickness: f64,
    pub material: Material,
    pub semi_diameter: f64,
    pub coating: Coating,
    pub mirror: bool,
}

impl Row {
    /// `radius = f64::INFINITY` for a flat.
    pub fn new(radius: f64, thickness: f64, material: Material, semi_diameter: f64) -> Row {
        Row {
            name: String::new(),
            radius,
            conic: 0.0,
            thickness,
            material,
            semi_diameter,
            coating: Coating::none(),
            mirror: false,
        }
    }
    pub fn coating(mut self, c: Coating) -> Row {
        self.coating = c;
        self
    }
    pub fn conic(mut self, k: f64) -> Row {
        self.conic = k;
        self
    }
    pub fn named(mut self, n: &str) -> Row {
        self.name = n.to_string();
        self
    }
}

/// Build an on-axis system along +z from a prescription table. The first
/// surface vertex is at z = 0.
pub fn from_prescription(name: &str, ambient: Material, rows: &[Row]) -> System {
    let mut sys = System::new(name);
    sys.ambient = ambient;
    let mut z = 0.0;
    for (i, row) in rows.iter().enumerate() {
        let shape = if row.radius.is_infinite() && row.conic == 0.0 {
            Shape::Plane
        } else {
            Shape::Conic { c: if row.radius.is_infinite() { 0.0 } else { 1.0 / row.radius }, k: row.conic }
        };
        let nm = if row.name.is_empty() { format!("S{}", i + 1) } else { row.name.clone() };
        let mut s = Surface::new(&nm, V3::new(0.0, 0.0, z), shape)
        .with_material(row.material.clone())
        .with_coating(row.coating.clone());
        if row.semi_diameter.is_finite() && row.semi_diameter > 0.0 {
            s = s.with_aperture(Aperture::Circular { radius: row.semi_diameter });
        }
        if row.mirror {
            s = s.mirror();
        }
        sys.push(s);
        z += row.thickness;
    }
    sys
}

/// How the optical axis continues after a tilted or decentered surface.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Follow {
    /// Only this surface is tilted/decentered; later vertices stay on the old axis.
    #[default]
    None,
    /// Later surfaces are placed in the tilted, decentered frame (a coordinate break).
    Tilt,
    /// The axis is folded as by a reflection: the tilt is applied twice
    /// (coordinate break – mirror – coordinate break). Use for fold mirrors and
    /// total-internal-reflection faces; thickness after it is negative, as for
    /// any mirror.
    Fold,
}

/// Row deformation: `zernike` coefficients (mm; Fringe, or Standard/Noll with
/// `set: "standard"`) over `norm_radius` (default the semi-diameter, else 1 mm).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DeformSpec {
    #[serde(default)]
    pub zernike: Vec<f64>,
    #[serde(default)]
    pub norm_radius: Option<f64>,
    #[serde(default)]
    pub set: Option<String>,
}

/// Serializable lens prescription (what the UI edits): one row per surface.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RowSpec {
    #[serde(default)]
    pub name: String,
    /// Radius of curvature in mm; `null` for a flat.
    pub radius: Option<f64>,
    #[serde(default)]
    pub conic: f64,
    /// Even-asphere coefficients a4, a6, … (empty for a pure conic).
    #[serde(default)]
    pub asphere: Vec<f64>,
    /// Distance along the local z axis to the next vertex (negative after a mirror).
    pub thickness: f64,
    /// Medium after the surface (ignored for mirrors).
    pub material: Material,
    /// Clear semi-diameter in mm; `null` for unlimited.
    pub semi_diameter: Option<f64>,
    #[serde(default)]
    pub coating: Coating,
    #[serde(default)]
    pub mirror: bool,
    /// Decenter (x, y) in mm in the current frame, applied before the tilt.
    #[serde(default)]
    pub decenter: [f64; 2],
    /// Tilt angles (degrees) about the local x, y, z axes: `R = Rx·Ry·Rz`.
    #[serde(default)]
    pub tilt: [f64; 3],
    #[serde(default)]
    pub follow: Follow,
    /// Surface type: `standard` (sphere/conic/even asphere from `radius`,
    /// `conic`, `asphere`), `biconic` (`radius`/`conic` in y, `radius_x`/
    /// `conic_x` in x; a cylinder when one radius is flat), `polynomial`
    /// (`radius`/`conic` base plus `poly` terms), or `mesh` (`mesh` triangles).
    #[serde(default)]
    pub kind: SurfaceKind,
    #[serde(default)]
    pub radius_x: Option<f64>,
    #[serde(default)]
    pub conic_x: f64,
    /// XY polynomial terms `[i, j, a]`: `z += a·xⁱ·yʲ`.
    #[serde(default)]
    pub poly: Vec<[f64; 3]>,
    /// Triangles in the surface's local frame, nine coordinates each (mm).
    #[serde(default)]
    pub mesh: Vec<[f64; 9]>,
    /// Zernike surface coefficients (mm), `zernike_set` "fringe" (default) or "standard".
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub zernike: Vec<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zernike_set: Option<String>,
    /// Q-con coefficients a₀, a₁, … (mm).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub qcon: Vec<f64>,
    /// Normalization radius of Zernike and Q-con terms (mm; default the semi-diameter).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub norm_radius: Option<f64>,
    /// Clear aperture; overrides `semi_diameter` when given.
    #[serde(default)]
    pub aperture: Option<Aperture>,
    /// Absolute placement: when given, the vertex is at `origin` (global, mm)
    /// and the surface is rotated by `tilt` (degrees, `R = Rx·Ry·Rz`) from the
    /// global axes; `decenter` and `tilt` above are ignored. `follow` still
    /// decides how the running axis continues.
    #[serde(default)]
    pub global: Option<GlobalPose>,
    /// Birefringent medium after this surface (see `crystal`); `material` then serves as n_o for paraxial work.
    #[serde(default)]
    pub crystal: Option<crate::crystal::Crystal>,
    /// Mode traced after a reflection inside a crystal at this surface (default: same label).
    #[serde(default)]
    pub reflect_mode: Option<String>,
    /// Depolarizing Mueller matrix at this surface.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub depolarizer: Option<crate::depol::Depolarizer>,
    /// Surface deformation (STOP analysis): Zernike terms (mm) added to the sag.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deformation: Option<DeformSpec>,
    /// Ruled grating: the ray continues in one diffraction order (see `rcwa`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grating: Option<crate::rcwa::Grating>,
    /// Stress birefringence in the medium after this row (see `stress`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stress: Option<crate::stress::Stress>,
    /// Radial temperature difference across the element after this row; becomes
    /// a radial stress birefringence when the row has no `stress` of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thermal_gradient: Option<ThermalGradient>,
    /// Surface scatter, used by the ghost and splitting analyses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scatter: Option<crate::scatter::Scatter>,
    /// Coating thickness across the surface (see [`crate::surface::CoatingTaper`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coating_taper: Option<crate::surface::CoatingTaper>,
    /// Gradient index of the medium after this row (see [`crate::grin`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grin: Option<crate::grin::Grin>,
    /// `refract`, `reflect`, `split`, `absorb` or `pass` (default: automatic; see
    /// [`crate::surface::Behaviour`]). `reflect` makes the row a mirror.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub surface_mode: Option<crate::surface::Behaviour>,
    /// A surface for non-sequential ray splitting only (a prism's side face, a
    /// baffle): skipped by the sequential tracer, placed like any row but it does
    /// not move the running axis. The medium on its +z side is `material`
    /// (+ `crystal`) or that after row `back_medium_of`; on its −z side
    /// `front_material` or that after row `front_medium_of` (default: ambient).
    #[serde(default)]
    pub nonsequential: bool,
    #[serde(default)]
    pub front_material: Option<Material>,
    #[serde(default)]
    pub front_medium_of: Option<usize>,
    #[serde(default)]
    pub back_medium_of: Option<usize>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SurfaceKind {
    #[default]
    Standard,
    Biconic,
    Polynomial,
    Mesh,
    Zernike,
    Qcon,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct GlobalPose {
    pub origin: [f64; 3],
    #[serde(default)]
    pub tilt: [f64; 3],
}

fn curv(r: Option<f64>) -> f64 {
    r.filter(|r| r.is_finite() && *r != 0.0).map(|r| 1.0 / r).unwrap_or(0.0)
}

impl RowSpec {
    /// A standard surface row with everything else at its default.
    pub fn simple(radius: Option<f64>, thickness: f64, material: Material, semi_diameter: Option<f64>) -> RowSpec {
        RowSpec {
            name: String::new(), radius, conic: 0.0, asphere: vec![], thickness, material, semi_diameter,
            coating: Coating::none(), mirror: false, decenter: [0.0; 2], tilt: [0.0; 3], follow: Follow::None,
            kind: SurfaceKind::Standard, radius_x: None, conic_x: 0.0, poly: vec![], mesh: vec![], zernike: vec![], zernike_set: None, qcon: vec![], norm_radius: None, aperture: None, global: None, crystal: None, reflect_mode: None, depolarizer: None, deformation: None, grating: None, stress: None, thermal_gradient: None, scatter: None, grin: None, coating_taper: None, surface_mode: None, nonsequential: false, front_material: None, front_medium_of: None, back_medium_of: None,
        }
    }

    /// The surface shape this row describes.
    pub fn shape(&self) -> Shape {
        let c = curv(self.radius);
        match self.kind {
            SurfaceKind::Biconic => Shape::Biconic { cx: curv(self.radius_x), cy: c, kx: self.conic_x, ky: self.conic },
            SurfaceKind::Polynomial => Shape::Polynomial { c, k: self.conic, terms: self.poly.clone() },
            SurfaceKind::Zernike => Shape::Zernike { c, k: self.conic, norm: self.norm_radius.filter(|r| *r > 0.0).or(self.semi_diameter).unwrap_or(1.0), coeffs: self.zernike.clone(), standard: self.zernike_set.as_deref() == Some("standard") },
            SurfaceKind::Qcon => Shape::Qcon { c, k: self.conic, norm: self.norm_radius.filter(|r| *r > 0.0).or(self.semi_diameter).unwrap_or(1.0), coeffs: self.qcon.clone() },
            SurfaceKind::Mesh => {
                let mut h = 0.0f64;
                for (i, t) in self.mesh.iter().enumerate() {
                    for (j, v) in t.iter().enumerate() {
                        h += v * (1.0 + ((i * 9 + j) % 97) as f64);
                    }
                }
                Shape::Mesh { path: format!("inline:{}:{:e}", self.mesh.len(), h), mesh: Some(std::sync::Arc::new(crate::mesh::Mesh::from_flat(&self.mesh))) }
            }
            SurfaceKind::Standard => {
                if !self.asphere.is_empty() {
                    Shape::EvenAsphere { c, k: self.conic, coeffs: self.asphere.clone() }
                } else if c == 0.0 {
                    Shape::Plane
                } else {
                    Shape::Conic { c, k: self.conic }
                }
            }
        }
    }

    /// The clear aperture this row describes.
    pub fn clear_aperture(&self) -> Aperture {
        match self.aperture {
            Some(a) => a,
            None => match self.semi_diameter.filter(|v| v.is_finite() && *v > 0.0) {
                Some(sd) => Aperture::Circular { radius: sd },
                None => Aperture::None,
            },
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Prescription {
    #[serde(default)]
    pub name: String,
    pub ambient: Material,
    pub rows: Vec<RowSpec>,
    /// Row index of the aperture stop, if one is designated.
    #[serde(default)]
    pub stop: Option<usize>,
    /// System temperature (see [`Prescription::at_temperature`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thermal: Option<SystemThermal>,
}

/// Temperature of the whole system.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct SystemThermal {
    /// Temperature (°C).
    pub temperature_c: f64,
    /// Temperature at which the prescription's dimensions hold (°C, default 20).
    #[serde(default = "twenty_c")]
    pub reference_c: f64,
    /// Expansion of the mount, which sets the air spaces (1/K; default aluminum 23.6e-6).
    #[serde(default = "al_cte")]
    pub mount_cte: f64,
}
fn twenty_c() -> f64 {
    20.0
}
fn al_cte() -> f64 {
    23.6e-6
}

/// A radial temperature difference across an element (edge minus center, the
/// temperature rising as r²), which stresses it (plane-stress free disc):
/// σ_r − σ_θ = αEΔT·r²/(2R²), birefringence Δn = −K(σ_r − σ_θ) between the
/// radial and tangential directions (K > 0: tension makes the stress direction
/// the fast axis, as in most glasses).
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct ThermalGradient {
    /// Edge minus center temperature (K).
    pub delta_k: f64,
    /// Radius R where ΔT is reached (mm; default the semi-diameter, else 10).
    #[serde(default)]
    pub radius: Option<f64>,
    /// Young's modulus (GPa; default 82, N-BK7).
    #[serde(default = "e_bk7")]
    pub youngs_gpa: f64,
    /// Stress-optic coefficient K (10⁻¹²/Pa; default 2.77, N-BK7).
    #[serde(default = "k_bk7")]
    pub stress_optic: f64,
    /// Expansion coefficient (1/K; default the glass's thermal data, else 7.1e-6).
    #[serde(default)]
    pub cte: Option<f64>,
}
fn e_bk7() -> f64 {
    82.0
}
fn k_bk7() -> f64 {
    2.77
}

impl Prescription {
    /// The prescription at its `thermal.temperature_c`, with thermal gradients
    /// turned into stress birefringence (and `thermal` cleared).
    ///
    /// ΔT = T − `reference_c` for dimensions. The gap after a row filled with a
    /// glass that has thermal data grows by (1 + α_glass ΔT); air gaps (index
    /// ≤ 1.01) by (1 + α_mount ΔT); other materials keep their thickness. A
    /// surface scales by (1 + αΔT) with the glass after it, else the glass
    /// before it, else (mirrors, air–air) the mount: radius and semi-diameter
    /// × s, asphere terms aₚ rᵖ × s^(1−p), conic unchanged. Glasses with thermal
    /// data become `Material::Thermal` at T − t_ref (absolute index; the air's
    /// change is not modeled).
    pub fn at_temperature(&self) -> Prescription {
        let mut p = self.clone();
        p.thermal = None;
        let glass_t = |m: &Material| m.thermal();
        let airy = |m: &Material| m.index(0.5876).re <= 1.01;
        if let Some(th) = self.thermal {
            let dtm = th.temperature_c - th.reference_c;
            let n = self.rows.len();
            for i in 0..n {
                let row = &self.rows[i];
                let after = glass_t(&row.material);
                let before = if i > 0 { glass_t(&self.rows[i - 1].material) } else { None };
                let scale_a = if row.mirror { th.mount_cte } else { after.or(before).map(|d| d.cte).unwrap_or(th.mount_cte) };
                let sc = 1.0 + scale_a * dtm;
                let r = &mut p.rows[i];
                if i + 1 < n {
                    let gap_a = if row.mirror || r.nonsequential { None } else if let Some(d) = after { Some(d.cte) } else if airy(&row.material) { Some(th.mount_cte) } else { None };
                    if row.mirror {
                        r.thickness *= 1.0 + th.mount_cte * dtm;
                    } else if let Some(a) = gap_a {
                        r.thickness *= 1.0 + a * dtm;
                    }
                }
                r.radius = r.radius.map(|x| x * sc);
                r.radius_x = r.radius_x.map(|x| x * sc);
                r.semi_diameter = r.semi_diameter.map(|x| x * sc);
                r.norm_radius = r.norm_radius.map(|x| x * sc);
                for a in r.zernike.iter_mut().chain(r.qcon.iter_mut()) {
                    *a *= sc;
                }
                for (k, a) in r.asphere.iter_mut().enumerate() {
                    *a *= sc.powi(1 - (2 * k as i32 + 4));
                }
                if let Some(d) = after {
                    if !row.mirror {
                        r.material = Material::Thermal { base: Box::new(row.material.clone()), dt: th.temperature_c - d.t_ref, data: d };
                    }
                }
            }
        }
        for i in 0..p.rows.len() {
            if let (Some(g), None) = (self.rows[i].thermal_gradient, &self.rows[i].stress) {
                let row = &self.rows[i];
                let alpha = g.cte.or(row.material.thermal().map(|d| d.cte)).unwrap_or(7.1e-6);
                // σ_r − σ_θ at R (Pa), birefringence radial − tangential, in nm/cm
                let ds = alpha * g.youngs_gpa * 1e9 * g.delta_k / 2.0;
                let b = -g.stress_optic * 1e-12 * ds * 1e7;
                p.rows[i].stress = Some(crate::stress::Stress { kind: "radial".into(), nm_per_cm: b, angle_deg: 0.0, radius: Some(g.radius.or(row.semi_diameter).unwrap_or(10.0)), power: Some(2.0) });
            }
            p.rows[i].thermal_gradient = None;
        }
        p
    }

    /// Build the system. The first vertex is at the global origin with the axis
    /// along +z; each row is placed in a running frame that advances by
    /// `thickness` along its z axis and is modified by `decenter`/`tilt`
    /// according to `follow`.
    pub fn build(&self) -> System {
        if self.thermal.is_some() || self.rows.iter().any(|r| r.thermal_gradient.is_some()) {
            return self.at_temperature().build();
        }
        let mut sys = System::new(&self.name);
        sys.ambient = self.ambient.clone();
        let mut origin = V3::zeros();
        let mut frame = M3::identity();
        for (i, row) in self.rows.iter().enumerate() {
            let rad = |d: f64| d.to_radians();
            let (vertex, pose) = match row.global {
                Some(g) => (V3::new(g.origin[0], g.origin[1], g.origin[2]), rot_x(rad(g.tilt[0])) * rot_y(rad(g.tilt[1])) * rot_z(rad(g.tilt[2]))),
                None => {
                    let tilt = rot_x(rad(row.tilt[0])) * rot_y(rad(row.tilt[1])) * rot_z(rad(row.tilt[2]));
                    (origin + frame * V3::new(row.decenter[0], row.decenter[1], 0.0), frame * tilt)
                }
            };
            // the surface's rotation relative to the running frame
            let rel = frame.transpose() * pose;
            let nm = if row.name.is_empty() { format!("S{}", i + 1) } else { row.name.clone() };
            let mut s = Surface::new(&nm, vertex, row.shape()).with_rotation(pose).with_material(row.material.clone()).with_coating(row.coating.clone());
            s.crystal = row.crystal.clone();
            s.reflect_mode = row.reflect_mode.clone();
            s.depolarizer = row.depolarizer.clone();
            if let Some(df) = &row.deformation {
                if df.zernike.iter().any(|a| *a != 0.0) {
                    let norm = df.norm_radius.filter(|r| *r > 0.0).or(row.semi_diameter.filter(|r| *r > 0.0)).unwrap_or(1.0);
                    s.deform = Some(crate::surface::Deform { coeffs: df.zernike.clone(), norm, standard: df.set.as_deref() == Some("standard") });
                }
            }
            s.grating = row.grating.clone();
            s.stress = row.stress.clone();
            s.scatter = row.scatter.clone();
            s.grin = row.grin.clone();
            s.coating_taper = row.coating_taper.clone();
            s.nonseq = row.nonsequential;
            s.behaviour = row.surface_mode.unwrap_or_default();
            s = s.with_aperture(row.clear_aperture());
            if (row.mirror && s.behaviour != crate::surface::Behaviour::Refract) || s.behaviour == crate::surface::Behaviour::Reflect {
                s = s.mirror();
            }
            sys.push(s);
            if row.nonsequential {
                continue; // does not move the running axis
            }
            match row.follow {
                Follow::None => {}
                Follow::Tilt => {
                    frame = pose;
                    origin = vertex;
                }
                Follow::Fold => {
                    frame = pose * rel;
                    origin = vertex;
                }
            }
            origin += frame * V3::new(0.0, 0.0, row.thickness);
        }
        sys
    }
}
