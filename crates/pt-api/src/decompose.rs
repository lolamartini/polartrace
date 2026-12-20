//! Polar (Lu–Chipman) decomposition of Mueller matrices, applied to single
//! matrices, to every sample of the Jones pupil and to every pixel of the
//! Mueller PSF.
//!
//! S.-Y. Lu & R. A. Chipman, "Interpretation of Mueller matrices based on polar
//! decomposition", J. Opt. Soc. Am. A 13, 1106 (1996):
//! `M = M_Δ · M_R · M_D` (depolarizer · retarder · diattenuator).
//!
//! * Diattenuation vector `D = (m01, m02, m03)/m00`; `M_D = m00 [[1, Dᵀ], [D, m_D]]`,
//!   `m_D = √(1−D²) I + (1 − √(1−D²)) D̂D̂ᵀ`. Undefined beyond D = 1 − 1e-9.
//! * `M′ = M M_D⁻¹ = [[1, 0], [P_Δ, m′]]`; with λᵢ the eigenvalues of `m′m′ᵀ`,
//!   `m_Δ = ±[m′m′ᵀ + (√λ₁λ₂ + √λ₂λ₃ + √λ₃λ₁) I]⁻¹ [(√λ₁ + √λ₂ + √λ₃) m′m′ᵀ + √λ₁λ₂λ₃ I]`
//!   (sign of det m′), `m_R = m_Δ⁻¹ m′`.
//! * Retardance `R = acos(tr(M_R)/2 − 1)` (evaluated as atan2 of sin R and cos R), fast axis (Stokes) `R̂ᵢ = Σ εᵢⱼₖ (m_R)ⱼₖ / (2 sin R)`.
//!   Depolarization power `Δ = 1 − |tr m_Δ|/3`.
//! * The retarder is split into a linear retarder followed by a rotator,
//!   `M_R = M_rot(ψ) · M_LR(δ_L, θ_L)` (a half-wave linear retarder, where this
//!   split is not unique, is taken with ψ = 0), through the quaternion
//!   `Q = (cos R/2, R̂ sin R/2)`: `ψ = atan2(−Q₃, Q₀)` (positive ψ turns the
//!   polarization ellipse from +x towards +y), linear part = `Q` rotated back by ψ.
//!
//! Stokes convention: S₃ > 0 for (1, −i)/√2 (as everywhere in Polartrace).
//!
//! **Reflections.** The Jones pupil uses x′ = global x ⟂ k and y′ = k × x′, so a
//! reflection reverses the handedness of the basis and a perfect mirror reads as
//! diag(1, −1)·r. With `undo_flip` (default) `pupil_decompose` multiplies J by
//! diag(1, −1) when the chief ray has an odd number of reflections, so a
//! normal-incidence mirror is retardance-free (the PRT/Chipman reference). Then
//! external reflection beyond Brewster's angle and TIR read 180° − δ, where δ is
//! the Born & Wolf s–p phase difference; with `undo_flip: false` they read δ.
use super::*;
use pt_core::polarization::jones_to_mueller;

type M4 = [[f64; 4]; 4];
type M3 = [[f64; 3]; 3];

fn mul4(a: &M4, b: &M4) -> M4 {
    let mut o = [[0.0; 4]; 4];
    for i in 0..4 {
        for j in 0..4 {
            let mut s = 0.0;
            for k in 0..4 {
                s += a[i][k] * b[k][j];
            }
            o[i][j] = s;
        }
    }
    o
}
fn mul3(a: &M3, b: &M3) -> M3 {
    let mut o = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            let mut s = 0.0;
            for k in 0..3 {
                s += a[i][k] * b[k][j];
            }
            o[i][j] = s;
        }
    }
    o
}
fn det3(a: &M3) -> f64 {
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0])
}
fn inv3(a: &M3) -> Option<M3> {
    let d = det3(a);
    if !(d.abs() > 1e-300) {
        return None;
    }
    let c = |r1: usize, c1: usize, r2: usize, c2: usize| a[r1][c1] * a[r2][c2] - a[r1][c2] * a[r2][c1];
    Some([
        [c(1, 1, 2, 2) / d, -c(0, 1, 2, 2) / d, c(0, 1, 1, 2) / d],
        [-c(1, 0, 2, 2) / d, c(0, 0, 2, 2) / d, -c(0, 0, 1, 2) / d],
        [c(1, 0, 2, 1) / d, -c(0, 0, 2, 1) / d, c(0, 0, 1, 1) / d],
    ])
}
/// Gauss–Jordan inverse with partial pivoting.
fn inv4(a: &M4) -> Option<M4> {
    let mut m = *a;
    let mut o = [[0.0; 4]; 4];
    for (i, row) in o.iter_mut().enumerate() {
        row[i] = 1.0;
    }
    for c in 0..4 {
        let mut p = c;
        for r in c + 1..4 {
            if m[r][c].abs() > m[p][c].abs() {
                p = r;
            }
        }
        if !(m[p][c].abs() > 1e-300) {
            return None;
        }
        m.swap(c, p);
        o.swap(c, p);
        let piv = m[c][c];
        for k in 0..4 {
            m[c][k] /= piv;
            o[c][k] /= piv;
        }
        for r in 0..4 {
            if r != c {
                let f = m[r][c];
                if f != 0.0 {
                    for k in 0..4 {
                        m[r][k] -= f * m[c][k];
                        o[r][k] -= f * o[c][k];
                    }
                }
            }
        }
    }
    Some(o)
}
/// Eigenvalues of a symmetric 3×3 matrix (trigonometric closed form), descending, clamped ≥ 0.
fn eig_sym3(a: &M3) -> [f64; 3] {
    let p1 = a[0][1] * a[0][1] + a[0][2] * a[0][2] + a[1][2] * a[1][2];
    let mut l = if p1 == 0.0 {
        let mut d = [a[0][0], a[1][1], a[2][2]];
        d.sort_by(|x, y| y.partial_cmp(x).unwrap_or(std::cmp::Ordering::Equal));
        d
    } else {
        let q = (a[0][0] + a[1][1] + a[2][2]) / 3.0;
        let p2 = (a[0][0] - q).powi(2) + (a[1][1] - q).powi(2) + (a[2][2] - q).powi(2) + 2.0 * p1;
        let p = (p2 / 6.0).sqrt();
        let mut b = *a;
        for (i, row) in b.iter_mut().enumerate() {
            for (j, x) in row.iter_mut().enumerate() {
                *x = (a[i][j] - if i == j { q } else { 0.0 }) / p;
            }
        }
        let r = det3(&b) / 2.0;
        let phi = if r <= -1.0 { std::f64::consts::PI / 3.0 } else if r >= 1.0 { 0.0 } else { r.acos() / 3.0 };
        let l1 = q + 2.0 * p * phi.cos();
        let l3 = q + 2.0 * p * (phi + 2.0 * std::f64::consts::PI / 3.0).cos();
        [l1, 3.0 * q - l1 - l3, l3]
    };
    for x in l.iter_mut() {
        *x = x.max(0.0);
    }
    l
}
fn deg(x: f64) -> f64 {
    x.to_degrees()
}
/// (orientation, ellipticity) in degrees of a unit Stokes vector; orientation NaN on the poles.
fn axis(n: [f64; 3]) -> (f64, f64) {
    let o = if n[0].hypot(n[1]) > 1e-12 { deg(0.5 * n[1].atan2(n[0])) } else { f64::NAN };
    (o, deg(0.5 * n[2].clamp(-1.0, 1.0).asin()))
}

pub struct Lc {
    pub m00: f64,
    pub d: f64,
    pub dvec: [f64; 3],
    pub pvec: [f64; 3],
    pub ret: f64,
    pub rvec: [f64; 3],
    pub lin_ret: f64,
    pub lin_axis: f64,
    pub rotation: f64,
    pub depol: f64,
    pub depol_index: f64,
    pub md: M4,
    pub mr: Option<M4>,
    pub mdelta: Option<M4>,
}

pub fn lu_chipman(m: &M4) -> Option<Lc> {
    let m00 = m[0][0];
    if !(m00 > 0.0) || !m00.is_finite() {
        return None;
    }
    let dvec = [m[0][1] / m00, m[0][2] / m00, m[0][3] / m00];
    let pvec = [m[1][0] / m00, m[2][0] / m00, m[3][0] / m00];
    let d = (dvec[0] * dvec[0] + dvec[1] * dvec[1] + dvec[2] * dvec[2]).sqrt();
    let mut sum = 0.0;
    for row in m {
        for x in row {
            sum += x * x;
        }
    }
    let depol_index = ((sum - m00 * m00).max(0.0) / (3.0 * m00 * m00)).sqrt();
    let sd = (1.0 - d * d).max(0.0).sqrt();
    let mut md = [[0.0; 4]; 4];
    md[0][0] = m00;
    for i in 0..3 {
        md[0][i + 1] = m00 * dvec[i];
        md[i + 1][0] = m00 * dvec[i];
        for j in 0..3 {
            let u = if d > 0.0 { (1.0 - sd) * dvec[i] * dvec[j] / (d * d) } else { 0.0 };
            md[i + 1][j + 1] = m00 * ((if i == j { sd } else { 0.0 }) + u);
        }
    }
    let mut out = Lc { m00, d, dvec, pvec, ret: f64::NAN, rvec: [f64::NAN; 3], lin_ret: f64::NAN, lin_axis: f64::NAN, rotation: f64::NAN, depol: f64::NAN, depol_index, md, mr: None, mdelta: None };
    if d > 1.0 - 1e-9 {
        return Some(out);
    }
    let mdi = match inv4(&md) {
        Some(x) => x,
        None => return Some(out),
    };
    let mp = mul4(m, &mdi);
    let mprime: M3 = [[mp[1][1], mp[1][2], mp[1][3]], [mp[2][1], mp[2][2], mp[2][3]], [mp[3][1], mp[3][2], mp[3][3]]];
    let pd = [mp[1][0], mp[2][0], mp[3][0]];
    let mt: M3 = [[mprime[0][0], mprime[1][0], mprime[2][0]], [mprime[0][1], mprime[1][1], mprime[2][1]], [mprime[0][2], mprime[1][2], mprime[2][2]]];
    let mm = mul3(&mprime, &mt);
    let l = eig_sym3(&mm);
    let (s1, s2, s3) = (l[0].sqrt(), l[1].sqrt(), l[2].sqrt());
    let k1 = s1 + s2 + s3;
    let k2 = (l[0] * l[1]).sqrt() + (l[1] * l[2]).sqrt() + (l[2] * l[0]).sqrt();
    let k3 = (l[0] * l[1] * l[2]).sqrt();
    let mut a = mm;
    let mut b = mm;
    for i in 0..3 {
        for j in 0..3 {
            b[i][j] *= k1;
        }
        a[i][i] += k2;
        b[i][i] += k3;
    }
    let ai = match inv3(&a) {
        Some(x) => x,
        None => return Some(out),
    };
    let sign = if det3(&mprime) < 0.0 { -1.0 } else { 1.0 };
    let mut mdl = mul3(&ai, &b);
    for row in mdl.iter_mut() {
        for x in row.iter_mut() {
            *x *= sign;
        }
    }
    out.depol = 1.0 - (mdl[0][0] + mdl[1][1] + mdl[2][2]).abs() / 3.0;
    out.mdelta = Some([[1.0, 0.0, 0.0, 0.0], [pd[0], mdl[0][0], mdl[0][1], mdl[0][2]], [pd[1], mdl[1][0], mdl[1][1], mdl[1][2]], [pd[2], mdl[2][0], mdl[2][1], mdl[2][2]]]);
    let mdli = match inv3(&mdl) {
        Some(x) => x,
        None => return Some(out),
    };
    let mr = mul3(&mdli, &mprime);
    out.mr = Some([[1.0, 0.0, 0.0, 0.0], [0.0, mr[0][0], mr[0][1], mr[0][2]], [0.0, mr[1][0], mr[1][1], mr[1][2]], [0.0, mr[2][0], mr[2][1], mr[2][2]]]);
    let cr = (mr[0][0] + mr[1][1] + mr[2][2] - 1.0) / 2.0;
    let av = [(mr[1][2] - mr[2][1]) / 2.0, (mr[2][0] - mr[0][2]) / 2.0, (mr[0][1] - mr[1][0]) / 2.0];
    let sr = (av[0] * av[0] + av[1] * av[1] + av[2] * av[2]).sqrt();
    // atan2 rather than acos(cr): accurate for small retardance
    let r = sr.atan2(cr);
    let n = if sr > 1e-6 {
        [av[0] / sr, av[1] / sr, av[2] / sr]
    } else if r > 1.0 {
        // near a half-wave retarder: (m_R + I)/2 = n nᵀ
        let bb = |i: usize, j: usize| (mr[i][j] + if i == j { 1.0 } else { 0.0 }) / 2.0;
        let mut i = 0;
        for k in 1..3 {
            if bb(k, k) > bb(i, i) {
                i = k;
            }
        }
        let ni = bb(i, i).max(0.0).sqrt();
        let mut v = [0.0; 3];
        for (j, x) in v.iter_mut().enumerate() {
            *x = if j == i { ni } else { bb(i, j) / ni };
        }
        v
    } else {
        [0.0, 0.0, 0.0]
    };
    let nn = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
    let n = if nn > 0.0 { [n[0] / nn, n[1] / nn, n[2] / nn] } else { n };
    out.ret = r;
    out.rvec = if nn > 0.0 { n } else { [f64::NAN; 3] };
    let (h, s) = ((r / 2.0).cos(), (r / 2.0).sin());
    let q = [h, s * n[0], s * n[1], s * n[2]];
    // a half-wave linear retarder (q₀ ≈ q₃ ≈ 0) splits non-uniquely: taken as rotation-free
    let psi = if q[0].hypot(q[3]) < 1e-7 { 0.0 } else { (-q[3]).atan2(q[0]) };
    let (c, sn) = (psi.cos(), psi.sin());
    let l0 = q[0].hypot(q[3]);
    let (l1, l2) = (c * q[1] + sn * q[2], c * q[2] - sn * q[1]);
    out.rotation = psi;
    out.lin_ret = 2.0 * (l1.hypot(l2)).atan2(l0);
    out.lin_axis = if l1.hypot(l2) > 1e-12 { 0.5 * l2.atan2(l1) } else { f64::NAN };
    Some(out)
}

fn m4v(m: &M4) -> Value {
    json!(m.iter().map(|r| r.to_vec()).collect::<Vec<_>>())
}

pub fn lc_json(lc: &Lc) -> Value {
    let (dor, del) = if lc.d > 1e-12 { axis([lc.dvec[0] / lc.d, lc.dvec[1] / lc.d, lc.dvec[2] / lc.d]) } else { (f64::NAN, f64::NAN) };
    let (ror, rel) = if lc.rvec[0].is_finite() { axis(lc.rvec) } else { (f64::NAN, f64::NAN) };
    json!({
        "m00": lc.m00, "diattenuation": lc.d, "diattenuation_vector": lc.dvec, "d_orient_deg": dor, "d_ellip_deg": del,
        "polarizance_vector": lc.pvec, "polarizance": (lc.pvec[0] * lc.pvec[0] + lc.pvec[1] * lc.pvec[1] + lc.pvec[2] * lc.pvec[2]).sqrt(),
        "retardance_deg": deg(lc.ret), "fast_axis": lc.rvec, "fast_orient_deg": ror, "fast_ellip_deg": rel,
        "linear_retardance_deg": deg(lc.lin_ret), "linear_axis_deg": deg(lc.lin_axis), "rotation_deg": deg(lc.rotation),
        "depolarization_power": lc.depol, "depolarization_index": lc.depol_index,
        "m_d": m4v(&lc.md), "m_r": lc.mr.as_ref().map(m4v), "m_delta": lc.mdelta.as_ref().map(m4v),
    })
}

fn to_m4(v: &Value) -> Result<M4, String> {
    let mut m = [[0.0; 4]; 4];
    let rows = v.as_array().filter(|r| r.len() == 4).ok_or("mueller must be a 4 × 4 array")?;
    for (i, r) in rows.iter().enumerate() {
        let r = r.as_array().filter(|r| r.len() == 4).ok_or("mueller must be a 4 × 4 array")?;
        for (j, x) in r.iter().enumerate() {
            m[i][j] = x.as_f64().ok_or("mueller entries must be numbers")?;
        }
    }
    Ok(m)
}

pub(crate) fn run_mueller(req: &Value) -> Result<Value, String> {
    let m = to_m4(req.get("mueller").ok_or("mueller_decompose needs a 'mueller' matrix")?)?;
    let lc = lu_chipman(&m).ok_or("m00 must be positive")?;
    let mut o = lc_json(&lc);
    // realizability (Cloude): eigenvalues of the coherency matrix, number of Jones components
    let dec = pt_core::depol::decompose(&pt_core::polarization::Mueller::from_fn(|i, k| m[i][k]));
    o["coherency_eigenvalues"] = json!(dec.eigenvalues);
    o["physical"] = json!(!dec.filtered);
    o["components"] = json!(dec.components.len());
    Ok(o)
}

fn mu4(j: &CM2) -> M4 {
    let mu = jones_to_mueller(j);
    let mut m = [[0.0; 4]; 4];
    for (i, row) in m.iter_mut().enumerate() {
        for (k, x) in row.iter_mut().enumerate() {
            *x = mu[(i, k)];
        }
    }
    m
}

/// Lu–Chipman decomposition of every Jones-pupil sample (non-depolarizing, so
/// this is the diattenuator–retarder polar decomposition of J).
pub(crate) fn run_pupil(req: &Value) -> Result<Value, String> {
    let batch_mode = crate::batch::mode(req)?;
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad pupil_decompose request: {e}"))?;
    t.batch = batch_mode;
    let n = req.get("n").and_then(|v| v.as_u64()).unwrap_or(21) as usize;
    let undo = req.get("undo_flip").and_then(|v| v.as_bool()).unwrap_or(true);
    let jp = psf::jones_pupil(&t, n, req)?;
    let flip = undo && jp.chief_reflections % 2 == 1;
    let fl = CM2::new(c(1.0, 0.0), c(0.0, 0.0), c(0.0, 0.0), c(-1.0, 0.0));
    let pts: Vec<Value> = jp.points.iter().map(|p| match p.jones {
        Some(j) => {
            let j = if flip { fl * j } else { j };
            let m = match &p.comps {
                Some(cs) => {
                    let md = psf::comp_mueller(cs, flip);
                    std::array::from_fn(|i| std::array::from_fn(|k| md[(i, k)]))
                }
                None => mu4(&j),
            };
            let mut v = lu_chipman(&m).map(|lc| lc_json(&lc)).unwrap_or(Value::Null);
            if let Value::Object(o) = &mut v {
                let drop: &[&str] = if p.comps.is_some() { &["m_d", "m_r", "m_delta"] } else { &["m_d", "m_r", "m_delta", "polarizance_vector", "polarizance", "depolarization_power", "depolarization_index"] };
                for k in drop {
                    o.remove(*k);
                }
                o.insert("i".into(), json!(p.i));
                o.insert("j".into(), json!(p.j));
                o.insert("px".into(), json!(p.px));
                o.insert("py".into(), json!(p.py));
                o.insert("mueller".into(), json!(m.iter().map(|r| r.to_vec()).collect::<Vec<_>>()));
            }
            v
        }
        None => json!({"i": p.i, "j": p.j, "px": p.px, "py": p.py}),
    }).collect();
    Ok(json!({"n": n, "wl": jp.wl, "reflections": jp.chief_reflections, "flip_removed": flip, "points": pts, "n_components": jp.n_components}))
}

/// Lu–Chipman maps of a cropped Mueller PSF (16 arrays of `w × w`); pixels where
/// m₀₀ is below `floor` × its peak are null. Each pixel's MPSF is the Mueller
/// matrix of one Jones matrix (the ARM there), so it is non-depolarizing; the
/// window-integrated matrix `sum` is not, and is decomposed separately.
/// `flip` multiplies by diag(1, 1, −1, −1) first (odd reflections, as in `pupil_decompose`).
pub(crate) fn psf_maps(mpsf: &[Vec<f64>], floor: f64, flip: bool, depol: bool) -> Value {
    let len = mpsf[0].len();
    let peak = mpsf[0].iter().cloned().fold(0.0, f64::max);
    let (mut dia, mut ret, mut rot) = (Vec::with_capacity(len), Vec::with_capacity(len), Vec::with_capacity(len));
    let mut dpi = Vec::with_capacity(len);
    let mut sum = [[0.0; 4]; 4];
    let sg = |r: usize| if flip && r >= 2 { -1.0 } else { 1.0 };
    for k in 0..len {
        let mut m = [[0.0; 4]; 4];
        for (e, a) in mpsf.iter().enumerate() {
            m[e / 4][e % 4] = sg(e / 4) * a[k];
            sum[e / 4][e % 4] += sg(e / 4) * a[k];
        }
        let lc = if m[0][0] > floor * peak { lu_chipman(&m) } else { None };
        match lc {
            Some(l) => {
                dia.push(json!(l.d));
                ret.push(json!(deg(l.ret)));
                rot.push(json!(deg(l.rotation)));
                dpi.push(json!(l.depol_index));
            }
            None => {
                dia.push(Value::Null);
                ret.push(Value::Null);
                rot.push(Value::Null);
                dpi.push(Value::Null);
            }
        }
    }
    let total = lu_chipman(&sum).map(|l| lc_json(&l)).unwrap_or(Value::Null);
    let mut o = json!({"diattenuation": dia, "retardance_deg": ret, "rotation_deg": rot, "floor": floor, "flip_removed": flip,
        "sum": sum.iter().map(|r| r.to_vec()).collect::<Vec<_>>(), "integrated": total});
    if depol {
        o["depolarization_index"] = json!(dpi);
    }
    o
}

/// Polarization across the field: one Jones pupil per field point (a grid
/// `grid = {nx, ny, x_max, y_max}` of field angles, or of object positions for
/// a point source, or the source's own fields), each summarised by the
/// Lu–Chipman decomposition of the pupil-summed Mueller matrix, pupil means and
/// maxima of diattenuation and retardance, the chief ray, and the fraction of
/// light leaking into the state orthogonal to the input.
/// Orientations in degrees on (−90, 90]; within 1e-6° of −90 goes to +90 so both engines agree at the cut.
fn wrap_o(o: f64) -> f64 {
    if o.is_finite() && o < -90.0 + 1e-6 { o + 180.0 } else { o }
}

pub(crate) fn run_field_map(req: &Value) -> Result<Value, String> {
    let batch_mode = crate::batch::mode(req)?;
    let n = req.get("n").and_then(|v| v.as_u64()).unwrap_or(11) as usize;
    let undo = req.get("undo_flip").and_then(|v| v.as_bool()).unwrap_or(true);
    let mut r2 = req.clone();
    let t0: TraceReq = serde_json::from_value(r2.clone()).map_err(|e| format!("bad field_map request: {e}"))?;
    let kind = t0.kind().to_string();
    if kind == "list" {
        return Err("field maps need a collimated beam or a point source".into());
    }
    let mut z0 = 0.0;
    if kind == "point" {
        let s = t0.source.as_ref();
        let p0 = s.and_then(|s| s.points.first().copied()).or(s.and_then(|s| s.position)).ok_or("point source needs a position")?;
        z0 = p0[2];
    }
    let mut grid = Value::Null;
    let pts: Vec<[f64; 2]> = match req.get("grid").filter(|g| !g.is_null()) {
        Some(g) => {
            let gi = |k: &str| g.get(k).and_then(|v| v.as_f64()).unwrap_or(1.0).trunc().max(1.0) as usize;
            let gf = |k: &str| g.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
            let (nx, ny, xm, ym) = (gi("nx"), gi("ny"), gf("x_max"), gf("y_max"));
            if nx * ny > 441 {
                return Err("at most 441 field points (21 × 21)".into());
            }
            let ax = |k: usize, m: usize, mx: f64| if m == 1 { 0.0 } else { -mx + 2.0 * mx * k as f64 / (m - 1) as f64 };
            grid = json!({"nx": nx, "ny": ny, "x_max": xm, "y_max": ym});
            (0..ny).flat_map(|j| (0..nx).map(move |i| [ax(i, nx, xm), ax(j, ny, ym)])).collect()
        }
        None => t0.launches()?.iter().map(|(_, l)| [l[0].as_f64().unwrap_or(0.0), l[1].as_f64().unwrap_or(0.0)]).collect(),
    };
    if r2.get("source").is_none_or(|s| s.is_null()) {
        r2["source"] = json!({});
    }
    if kind == "point" {
        r2["source"]["points"] = json!(pts.iter().map(|p| [p[0], p[1], z0]).collect::<Vec<_>>());
    } else {
        r2["source"]["fields"] = json!(pts);
    }
    let mut t: TraceReq = serde_json::from_value(r2).map_err(|e| format!("bad field_map request: {e}"))?;
    t.batch = batch_mode;
    let si = match input_state(req) {
        Some((a, b)) => {
            let ab = a * b.conj();
            [a.norm_sqr() + b.norm_sqr(), a.norm_sqr() - b.norm_sqr(), 2.0 * ab.re, 2.0 * ab.im]
        }
        None => [1.0, 1.0, 0.0, 0.0],
    };
    let pn = (si[1] * si[1] + si[2] * si[2] + si[3] * si[3]).sqrt();
    let sh = if pn > 0.0 { [si[1] / pn, si[2] / pn, si[3] / pn] } else { [1.0, 0.0, 0.0] };
    let half = (n - 1) / 2;
    let fl = CM2::new(c(1.0, 0.0), c(0.0, 0.0), c(0.0, 0.0), c(-1.0, 0.0));
    // every field point is independent: parallel when worth it (pt_core::par), in point order
    let fields: Vec<Value> = pt_core::par::map_range(pts.len(), |fi| -> Value {
        let f = &pts[fi];
        let jp = match psf::jones_pupil_at(&t, n, fi, t.wl, None) {
            Ok(j) => j,
            Err(e) => return json!({"field": f, "error": e}),
        };
        let flip = undo && jp.chief_reflections % 2 == 1;
        let mut sum = [[0.0f64; 4]; 4];
        let (mut rays, mut launched, mut ds, mut dmax, mut rs, mut rmax, mut nr) = (0usize, 0usize, 0.0f64, 0.0f64, 0.0f64, 0.0f64, 0usize);
        let mut chief = Value::Null;
        for p in &jp.points {
            if p.px * p.px + p.py * p.py <= 1.0 + 1e-12 {
                launched += 1;
            }
            let j = match p.jones {
                Some(j) => if flip { fl * j } else { j },
                None => continue,
            };
            let m: M4 = match &p.comps {
                Some(cs) => {
                    let md = psf::comp_mueller(cs, flip);
                    std::array::from_fn(|i| std::array::from_fn(|k| md[(i, k)]))
                }
                None => mu4(&j),
            };
            rays += 1;
            for a in 0..4 {
                for b in 0..4 {
                    sum[a][b] += m[a][b];
                }
            }
            let lc = match lu_chipman(&m) {
                Some(l) => l,
                None => continue,
            };
            ds += lc.d;
            dmax = dmax.max(lc.d);
            if lc.ret.is_finite() {
                let r = deg(lc.ret);
                rs += r;
                rmax = rmax.max(r);
                nr += 1;
            }
            if p.i == half && p.j == half {
                let (ro, re) = if lc.rvec[0].is_finite() { axis(lc.rvec) } else { (f64::NAN, f64::NAN) };
                chief = json!({"diattenuation": lc.d, "retardance_deg": deg(lc.ret), "fast_orient_deg": wrap_o(ro), "fast_ellip_deg": re, "transmission": m[0][0]});
            }
        }
        let rf = rays as f64;
        let mut o = json!({"field": f, "rays": rays, "launched": launched, "vignetted": if launched > 0 { 1.0 - rf / launched as f64 } else { 0.0 },
            "transmission": if rays > 0 { sum[0][0] / rf } else { f64::NAN }, "dia_mean": if rays > 0 { ds / rf } else { f64::NAN }, "dia_max": dmax,
            "ret_mean_deg": if nr > 0 { rs / nr as f64 } else { f64::NAN }, "ret_max_deg": rmax, "chief": chief, "strehl": jp.strehl, "rms_waves": jp.rms_waves,
            "reflections": jp.chief_reflections, "flip_removed": flip});
        if let Some(lc) = lu_chipman(&sum) {
            let j = lc_json(&lc);
            for k in ["diattenuation", "d_orient_deg", "retardance_deg", "fast_orient_deg", "fast_ellip_deg", "linear_retardance_deg", "linear_axis_deg", "depolarization_index"] {
                o[k] = j[k].clone();
            }
            // a near-perfect polarizer has no meaningful retarder part
            if lc.d > 1.0 - 1e-4 {
                for k in ["retardance_deg", "fast_orient_deg", "fast_ellip_deg", "linear_retardance_deg", "linear_axis_deg"] {
                    o[k] = Value::Null;
                }
            }
            for k in ["d_orient_deg", "fast_orient_deg", "linear_axis_deg"] {
                if let Some(x) = o[k].as_f64() {
                    o[k] = json!(wrap_o(x));
                }
            }
            let so: [f64; 4] = std::array::from_fn(|a| sum[a][0] * si[0] + sum[a][1] * si[1] + sum[a][2] * si[2] + sum[a][3] * si[3]);
            o["leak"] = if so[0] > 0.0 { json!((so[0] - (sh[0] * so[1] + sh[1] * so[2] + sh[2] * so[3])) / (2.0 * so[0])) } else { Value::Null };
        }
        o
    });
    Ok(json!({"kind": kind, "n": n, "wl": t.wl, "grid": grid, "input_stokes": si, "fields": fields}))
}
