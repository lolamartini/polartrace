//! Implementation-level tests (geometry, import, bookkeeping) that are not
//! literature comparisons.
use pt_core::material::Material;
use pt_core::math::*;
use pt_core::mesh::{Mesh, Triangle};
use pt_core::ray::*;
use pt_core::surface::*;
use pt_core::system::*;
use pt_core::thinfilm::coating::*;
use std::sync::Arc;

fn biaxial_coating() -> Coating {
    Coating::new("biaxial test")
        .layer(Medium::Biaxial { n: [Material::constant(1.5), Material::constant(1.7), Material::constant(1.9)], phi_deg: 20.0, theta_deg: 35.0, psi_deg: -50.0 }, Thickness::Nm(210.0))
        .layer(Medium::index(2.1), Thickness::Nm(70.0))
}

/// The same physical coated plate described two ways — hit from the back, or
/// flipped by π about its x axis (with layers and tensors re-expressed) and hit
/// from the front — must give identical PRT matrices.
#[test]
fn back_side_hit_equals_flipped_surface() {
    let wl = 0.6;
    let coat = biaxial_coating();
    let d = M3::from_diagonal(&V3::new(1.0, -1.0, -1.0));
    let dc = pt_core::math::cm(&d);
    let mut flipped = Coating::new("flipped");
    for l in coat.flatten().into_iter().rev() {
        let e = dc * l.medium.tensor(wl) * dc;
        let mut eps = [[[0.0; 2]; 3]; 3];
        for i in 0..3 {
            for j in 0..3 {
                eps[i][j] = [e[(i, j)].re, e[(i, j)].im];
            }
        }
        flipped = flipped.layer(Medium::Tensor { eps }, Thickness::Nm(l.thickness_nm()));
    }
    let rot = rot_y(0.3) * rot_x(-0.2);
    let k = V3::new(-0.2, 0.35, -1.0); // travelling toward −z: hits the back of surface A
    for mirror in [false, true] {
        let mk = |rotation: M3, c: &Coating| {
            let mut s = Surface::new("plate", V3::zeros(), Shape::Plane).with_rotation(rotation).with_material(Material::constant(1.52)).with_coating(c.clone());
            if mirror {
                s = s.mirror();
            }
            let mut sys = System::new("t");
            sys.push(s);
            sys.trace(&Ray::new(V3::new(0.1, 0.2, 5.0), k, wl))
        };
        let a = mk(rot, &coat);
        let b = mk(rot * d, &flipped);
        assert!(a.ok() && b.ok());
        let diff = (a.hits[0].prt - b.hits[0].prt).iter().map(|x| x.norm()).fold(0.0, f64::max);
        assert!(diff < 1e-12, "mirror={mirror} diff={diff}");
    }
}

/// Lossless biaxial coating through the tracer: reflected + transmitted flux = 1.
#[test]
fn tracer_energy_conservation_with_anisotropic_coating() {
    let coat = biaxial_coating();
    let ray = Ray::new(V3::new(0.0, 0.0, -1.0), V3::new(0.4, -0.3, 1.0), 0.55);
    let run = |mirror: bool| {
        let mut s = Surface::new("s", V3::zeros(), Shape::Plane).with_material(Material::constant(1.6)).with_coating(coat.clone());
        if mirror {
            s = s.mirror();
        }
        let mut sys = System::new("t");
        sys.push(s);
        sys.trace(&ray).transmission_unpolarized()
    };
    let total = run(false) + run(true);
    assert!((total - 1.0).abs() < 1e-12, "R+T = {total}");
}

/// A triangulated plane (via STL round trip) gives the same hit as an analytic plane.
#[test]
fn stl_mesh_matches_analytic_plane() {
    let mut stl = String::from("solid plate\n");
    let quad = [V3::new(-5.0, -5.0, 0.0), V3::new(5.0, -5.0, 0.0), V3::new(5.0, 5.0, 0.0), V3::new(-5.0, 5.0, 0.0)];
    for t in [[0, 1, 2], [0, 2, 3]] {
        stl += "facet normal 0 0 1\n outer loop\n";
        for i in t {
            stl += &format!("  vertex {} {} {}\n", quad[i].x, quad[i].y, quad[i].z);
        }
        stl += " endloop\nendfacet\n";
    }
    stl += "endsolid plate\n";
    let mesh = Arc::new(Mesh::from_stl_bytes(stl.as_bytes()).unwrap());
    assert_eq!(mesh.tris.len(), 2);
    let rot = rot_x(0.4);
    let trace = |shape: Shape| {
        let mut sys = System::new("t");
        sys.push(Surface::new("s", V3::new(0.0, 0.0, 3.0), shape).with_rotation(rot).with_material(Material::constant(1.5)));
        sys.trace(&Ray::new(V3::new(0.3, -0.4, -2.0), V3::new(0.1, 0.05, 1.0), 0.5))
    };
    let a = trace(Shape::Plane);
    let b = trace(Shape::Mesh { path: String::new(), mesh: Some(mesh) });
    assert!(a.ok() && b.ok());
    assert!((a.hits[0].r - b.hits[0].r).norm() < 1e-12);
    assert!((a.hits[0].prt - b.hits[0].prt).iter().map(|x| x.norm()).fold(0.0, f64::max) < 1e-12);
}

/// BVH agrees with brute force on a bumpy mesh.
#[test]
fn bvh_matches_brute_force() {
    let n = 24;
    let f = |x: f64, y: f64| 0.3 * (x * 1.3).sin() * (y * 0.9).cos();
    let mut tris = vec![];
    for i in 0..n {
        for j in 0..n {
            let p = |a: usize, b: usize| {
                let (x, y) = (a as f64 * 0.5 - 6.0, b as f64 * 0.5 - 6.0);
                V3::new(x, y, f(x, y))
            };
            tris.push(Triangle { v: [p(i, j), p(i + 1, j), p(i + 1, j + 1)], id: 0 });
            tris.push(Triangle { v: [p(i, j), p(i + 1, j + 1), p(i, j + 1)], id: 0 });
        }
    }
    let brute = Mesh::new(tris.clone());
    for s in 0..200 {
        let o = V3::new((s as f64 * 0.37).sin() * 5.0, (s as f64 * 0.73).cos() * 5.0, -4.0);
        let d = V3::new((s as f64).sin() * 0.3, (s as f64 * 1.7).cos() * 0.3, 1.0).normalize();
        let hit = brute.intersect(&o, &d, 1e-9);
        let mut best: Option<f64> = None;
        for t in &tris {
            if let Some((tt, _)) = Mesh::new(vec![*t]).intersect(&o, &d, 1e-9) {
                best = Some(best.map_or(tt, |b: f64| b.min(tt)));
            }
        }
        assert_eq!(hit.is_some(), best.is_some());
        if let (Some(h), Some(b)) = (hit, best) {
            assert!((h.0 - b).abs() < 1e-12);
        }
    }
}

/// Even asphere with zero polynomial terms equals the conic; biconic with equal
/// x/y parameters equals the conic.
#[test]
fn asphere_and_biconic_reduce_to_conic() {
    let (c, k) = (1.0 / 55.0, -0.6);
    let o = V3::new(3.0, -7.0, -10.0);
    let d = V3::new(0.05, 0.08, 1.0).normalize();
    let base = Surface::new("c", V3::zeros(), Shape::Conic { c, k }).intersect_local(&o, &d).unwrap();
    let asph = Surface::new("a", V3::zeros(), Shape::EvenAsphere { c, k, coeffs: vec![0.0, 0.0] }).intersect_local(&o, &d).unwrap();
    let bic = Surface::new("b", V3::zeros(), Shape::Biconic { cx: c, cy: c, kx: k, ky: k }).intersect_local(&o, &d).unwrap();
    assert!((base.1 - asph.1).norm() < 1e-11 && (base.2 - asph.2).norm() < 1e-11);
    assert!((base.1 - bic.1).norm() < 1e-9 && (base.2 - bic.2).norm() < 1e-7);
    // asphere term actually changes the sag: z = conic + a4 r^4
    let a4 = 1e-6;
    let s = Surface::new("a", V3::zeros(), Shape::EvenAsphere { c, k, coeffs: vec![a4] });
    let (_, p, n) = s.intersect_local(&o, &d).unwrap();
    let r2 = p.x * p.x + p.y * p.y;
    let sag = c * r2 / (1.0 + (1.0 - (1.0 + k) * c * c * r2).sqrt()) + a4 * r2 * r2;
    assert!((p.z - sag).abs() < 1e-12);
    // normal is perpendicular to a numerical tangent
    let h = 1e-6;
    let z = |x: f64, y: f64| {
        let r2 = x * x + y * y;
        c * r2 / (1.0 + (1.0 - (1.0 + k) * c * c * r2).sqrt()) + a4 * r2 * r2
    };
    let tx = V3::new(2.0 * h, 0.0, z(p.x + h, p.y) - z(p.x - h, p.y)).normalize();
    assert!(n.dot(&tx).abs() < 1e-8);
}

/// Systems round-trip through JSON.
#[test]
fn system_json_round_trip() {
    let sys = from_prescription("rt", Material::air(), &[
        Row::new(50.0, 5.0, Material::named("N-BK7"), 10.0).coating(biaxial_coating()),
        Row::new(-50.0, 0.0, Material::air(), 10.0),
    ]);
    let json = serde_json::to_string(&sys).unwrap();
    let back: System = serde_json::from_str(&json).unwrap();
    let ray = Ray::new(V3::new(1.0, 2.0, -3.0), V3::z(), 0.55);
    let (a, b) = (sys.trace(&ray), back.trace(&ray));
    assert!(a.ok());
    assert!((a.hits[1].prt_cum - b.hits[1].prt_cum).iter().map(|x| x.norm()).fold(0.0, f64::max) < 1e-15);
}

/// A 45° fold mirror with `Follow::Fold` turns the axis by 90° and the next
/// surface sits on the folded axis.
#[test]
fn fold_mirror_turns_the_axis() {
    let row = |radius: Option<f64>, thickness: f64, mirror: bool, tilt: [f64; 3], follow: Follow| RowSpec {
        mirror, tilt, follow,
        ..RowSpec::simple(radius, thickness, if mirror { Material::constant(1.5) } else { Material::air() }, None)
    };
    let p = Prescription { stop: None, name: "fold".into(), ambient: Material::air(), rows: vec![
        row(None, 20.0, false, [0.0; 3], Follow::None),
        row(None, -15.0, true, [45.0, 0.0, 0.0], Follow::Fold),
        row(None, 0.0, false, [0.0; 3], Follow::None),
    ], thermal: None  };
    let sys = p.build();
    let path = sys.trace(&Ray::new(V3::new(1.0, 0.5, -5.0), V3::z(), 0.55));
    assert!(path.ok());
    assert!((path.hits[1].k_out - V3::new(0.0, 1.0, 0.0)).norm() < 1e-12);
    // image plane vertex is 15 mm along +y from the mirror vertex
    assert!((sys.surfaces[2].origin - V3::new(0.0, 15.0, 20.0)).norm() < 1e-12);
    assert!((path.end.r.y - 15.0).abs() < 1e-12 && (path.end.r.x - 1.0).abs() < 1e-12);
    // External reflection from a dielectric below Brewster's angle has Fresnel phases
    // of 0 or π only: no retardance once the geometric rotation is removed.
    assert!(pt_core::analysis::retardance(&path) < 1e-9);
}

/// In the ray-splitting tracer the branch that follows the prescription must
/// carry exactly the power the sequential tracer reports, and for a lossless
/// system everything that is launched must be accounted for.
#[test]
fn split_trace_nominal_branch_matches_sequential() {
    use pt_core::nonseq::{Options, Scene};
    let ar = Coating::new("ar").layer(Medium::index(1.38), Thickness::Qwot { at_um: 0.55 });
    let row = |radius: Option<f64>, thickness: f64, n: f64, coating: Coating| RowSpec { coating, ..RowSpec::simple(radius, thickness, Material::constant(n), Some(12.0)) };
    let p = Prescription { stop: None, name: "singlet".into(), ambient: Material::air(), rows: vec![
        row(Some(50.0), 5.0, 1.6, ar.clone()), row(Some(-70.0), 40.0, 1.0, biaxial_coating()), row(None, 0.0, 1.0, Coating::none()),
    ], thermal: None  };
    let mut p = p;
    p.rows[2].semi_diameter = None; // unlimited detector
    let (sys, scene) = (p.build(), Scene::from_prescription(&p, 0.55));
    assert_eq!(scene.surfaces.len(), 3);
    assert_eq!(scene.nominal, vec![(0, false), (1, false)]);
    let ray = Ray::new(V3::new(2.0, -5.0, -10.0), V3::new(0.02, 0.05, 1.0), 0.55);
    let seq = sys.trace(&ray);
    let (arrivals, truncated) = scene.prepare(0.55).trace(&ray, &Options { threshold: 1e-9, ..Options::default() });
    assert!(!truncated);
    let nominal = arrivals.iter().find(|a| a.steps == scene.nominal).expect("nominal branch");
    assert!((nominal.power - seq.transmission_unpolarized()).abs() < 1e-13);
    assert!((nominal.r - seq.end.r).norm() < 1e-11);
    // two-reflection ghost exists and is weaker than R1·R2 bound of a few 1e-3
    let ghost = arrivals.iter().find(|a| a.steps == vec![(0, false), (1, true), (0, true), (1, false)]).expect("double-bounce ghost");
    assert!(ghost.power > 1e-7 && ghost.power < 5e-2);
    // lossless system: reflected-back and transmitted branches sum to the input
    assert!(arrivals.iter().map(|a| a.power).sum::<f64>() <= 1.0 + 1e-12);
}

/// A surface placed with global coordinates must land exactly where the same
/// surface placed relative to the axis lands, and the axis must continue the
/// same way after it (including through a fold).
#[test]
fn global_placement_equals_relative_placement() {
    let mut rel = vec![
        RowSpec::simple(Some(40.0), 5.0, Material::constant(1.5), Some(10.0)),
        RowSpec { tilt: [12.0, -7.0, 30.0], decenter: [1.5, -0.8], follow: Follow::Fold, mirror: true, ..RowSpec::simple(None, -20.0, Material::constant(1.5), Some(15.0)) },
        RowSpec::simple(None, 0.0, Material::air(), None),
    ];
    rel[0].follow = Follow::None;
    let p_rel = Prescription { stop: None, name: "rel".into(), ambient: Material::air(), rows: rel.clone(), thermal: None  };
    let s_rel = p_rel.build();
    // read back the pose of the mirror and enter it as a global placement
    let m = &s_rel.surfaces[1];
    let r = m.rotation;
    // R = Rx(a)·Ry(b)·Rz(c): b = asin(r02), a = atan2(−r12, r22), c = atan2(−r01, r00)
    let b = r[(0, 2)].asin();
    let a = (-r[(1, 2)]).atan2(r[(2, 2)]);
    let cc = (-r[(0, 1)]).atan2(r[(0, 0)]);
    let mut glob = rel.clone();
    glob[1].global = Some(GlobalPose { origin: [m.origin.x, m.origin.y, m.origin.z], tilt: [a.to_degrees(), b.to_degrees(), cc.to_degrees()] });
    glob[1].tilt = [0.0; 3];
    glob[1].decenter = [0.0; 2];
    let s_glob = Prescription { stop: None, name: "glob".into(), ambient: Material::air(), rows: glob, thermal: None  }.build();
    for (x, y) in s_rel.surfaces.iter().zip(&s_glob.surfaces) {
        assert!((x.origin - y.origin).norm() < 1e-12, "origin {:?} vs {:?}", x.origin, y.origin);
        assert!((x.rotation - y.rotation).norm() < 1e-12);
    }
}

/// Biconic with equal x/y parameters reduces to the conic to machine precision
/// (analytic normals), and a cylinder leaves the flat direction untouched.
#[test]
fn biconic_and_cylinder() {
    let (c, k) = (1.0 / 55.0, -0.6);
    let o = V3::new(3.0, -7.0, -10.0);
    let d = V3::new(0.05, 0.08, 1.0).normalize();
    let base = Surface::new("c", V3::zeros(), Shape::Conic { c, k }).intersect_local(&o, &d).unwrap();
    let bic = Surface::new("b", V3::zeros(), Shape::Biconic { cx: c, cy: c, kx: k, ky: k }).intersect_local(&o, &d).unwrap();
    assert!((base.1 - bic.1).norm() < 1e-12 && (base.2 - bic.2).norm() < 1e-12);
    let cyl = Surface::new("y", V3::zeros(), Shape::Biconic { cx: 0.0, cy: c, kx: 0.0, ky: 0.0 });
    let (_, p, n) = cyl.intersect_local(&V3::new(4.0, 0.0, -5.0), &V3::z()).unwrap();
    assert!(p.z.abs() < 1e-15 && (n - V3::z()).norm() < 1e-15);
}

/// Polynomial terms reproduce a known sag, and a mesh hit exactly on a shared
/// vertex is decided by triangle order (deterministic across engines).
#[test]
fn polynomial_sag_and_mesh_tie_break() {
    let terms = vec![[2.0, 0.0, 0.01], [0.0, 2.0, 0.02], [1.0, 1.0, -0.003], [3.0, 1.0, 1e-5]];
    let s = Surface::new("p", V3::zeros(), Shape::Polynomial { c: 0.0, k: 0.0, terms: terms.clone() });
    let (_, p, n) = s.intersect_local(&V3::new(2.0, -3.0, -10.0), &V3::new(0.02, 0.01, 1.0).normalize()).unwrap();
    let f = |x: f64, y: f64| terms.iter().map(|t| t[2] * x.powi(t[0] as i32) * y.powi(t[1] as i32)).sum::<f64>();
    assert!((p.z - f(p.x, p.y)).abs() < 1e-12);
    let h = 1e-6;
    let tx = V3::new(2.0 * h, 0.0, f(p.x + h, p.y) - f(p.x - h, p.y)).normalize();
    let ty = V3::new(0.0, 2.0 * h, f(p.x, p.y + h) - f(p.x, p.y - h)).normalize();
    assert!(n.dot(&tx).abs() < 1e-8 && n.dot(&ty).abs() < 1e-8);
    // fan of 8 triangles around the origin, each tilted differently
    let mut flat = vec![];
    for i in 0..8 {
        let a0 = i as f64 * std::f64::consts::PI / 4.0;
        let a1 = a0 + std::f64::consts::PI / 4.0;
        flat.push([0.0, 0.0, 0.0, a0.cos(), a0.sin(), 0.1 * i as f64, a1.cos(), a1.sin(), 0.1 * (i + 1) as f64]);
    }
    let m = pt_core::mesh::Mesh::from_flat(&flat);
    let (_, n0) = m.intersect(&V3::new(0.0, 0.0, -1.0), &V3::z(), 1e-9).unwrap();
    let e = |i: usize| {
        let t = flat[i];
        let (a, b, c) = (V3::new(t[0], t[1], t[2]), V3::new(t[3], t[4], t[5]), V3::new(t[6], t[7], t[8]));
        (b - a).cross(&(c - a)).normalize()
    };
    assert!((n0 - e(0)).norm() < 1e-15, "first triangle in the list must win the tie");
}

/// Annular and elliptical apertures vignette where they should.
#[test]
fn aperture_shapes() {
    let mk = |a: Aperture| {
        let mut sys = System::new("a");
        sys.push(Surface::new("s", V3::zeros(), Shape::Plane).with_aperture(a));
        move |x: f64, y: f64| sys.trace(&Ray::new(V3::new(x, y, -1.0), V3::z(), 0.55)).ok()
    };
    let ann = mk(Aperture::Annular { inner: 2.0, outer: 5.0 });
    assert!(!ann(0.0, 1.0) && ann(0.0, 3.0) && !ann(4.0, 4.0));
    let ell = mk(Aperture::Elliptical { half_x: 6.0, half_y: 2.0 });
    assert!(ell(5.5, 0.0) && !ell(0.0, 2.5) && !ell(4.5, 1.5));
}

/// Rays through mesh vertices (where several triangles meet) must pick the same
/// triangle as a brute-force search with the lowest-index rule, whatever the BVH
/// layout. Regression test for rays grazing a bounding-box corner.
#[test]
fn bvh_vertex_hits_match_brute_force() {
    let (r, half, m) = (40.0f64, 12.0, 10);
    let z = |x: f64, y: f64| (x * x + y * y) / (r * (1.0 + (1.0 - (x * x + y * y) / (r * r)).sqrt()));
    let p = |i: usize, j: usize| {
        let (x, y) = (-half + 2.0 * half * i as f64 / m as f64, -half + 2.0 * half * j as f64 / m as f64);
        [x, y, z(x, y)]
    };
    let mut flat = vec![];
    for i in 0..m {
        for j in 0..m {
            let (a, b, c, d) = (p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1));
            flat.push([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
            flat.push([a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]]);
        }
    }
    let mesh = pt_core::mesh::Mesh::from_flat(&flat);
    let singles: Vec<_> = flat.iter().map(|t| pt_core::mesh::Mesh::from_flat(&[*t])).collect();
    let mut checked = 0;
    for i in 1..m {
        for j in 1..m {
            let v = p(i, j);
            for (dx, dy) in [(0.0174, -0.0349), (-0.03, 0.011), (0.0, 0.02)] {
                let d = V3::new(dx, dy, 1.0).normalize();
                let o = V3::new(v[0], v[1], v[2]) - d * 27.0;
                let got = mesh.intersect(&o, &d, 1e-9).unwrap();
                let mut best: Option<(f64, V3)> = None;
                for s in &singles {
                    if let Some((t, n)) = s.intersect(&o, &d, 1e-9) {
                        let tol = 1e-12 * (1.0 + best.map(|b| b.0.abs()).unwrap_or(0.0));
                        if best.map(|b| t < b.0 - tol).unwrap_or(true) {
                            best = Some((t, n));
                        }
                    }
                }
                let want = best.unwrap();
                assert!((got.1 - want.1).norm() < 1e-15, "vertex ({i},{j}) dir ({dx},{dy})");
                checked += 1;
            }
        }
    }
    assert_eq!(checked, 243);
}

/// Cooke triplet (f ≈ 50 mm) with the stop between the second and third
/// elements: aimed rays must meet the stop where they were aimed, at every field.
pub fn cooke_triplet() -> Prescription {
    let sk16 = Material::named("N-SK16");
    let f2 = Material::named("N-F2");
    let rows = vec![
        RowSpec::simple(Some(22.01359), 3.25896, sk16.clone(), Some(10.0)),
        RowSpec::simple(Some(-435.76044), 6.00755, Material::air(), Some(10.0)),
        RowSpec::simple(Some(-22.21328), 0.99997, f2.clone(), Some(6.5)),
        RowSpec::simple(Some(20.29192), 4.75041, Material::air(), Some(6.5)),
        RowSpec::simple(None, 2.0, Material::air(), Some(4.6)),
        RowSpec::simple(Some(79.68360), 2.95208, sk16, Some(8.5)),
        RowSpec::simple(Some(-18.39533), 42.20778, Material::air(), Some(8.5)),
        RowSpec::simple(None, 0.0, Material::air(), None),
    ];
    Prescription { stop: Some(4), name: "Cooke triplet".into(), ambient: Material::air(), rows, thermal: None }
}

#[test]
fn rays_aimed_at_the_stop_land_where_aimed() {
    use pt_core::analysis::{aim, aiming_system, Launch};
    let p = cooke_triplet();
    let sys = p.build();
    let aim_sys = aiming_system(&sys, 4);
    for wl in [0.4861, 0.5876, 0.6563] {
        let prep = aim_sys.prepare(wl);
        for deg in [0.0f64, 10.0, 20.0] {
            let dir = V3::new(0.0, deg.to_radians().tan(), 1.0).normalize();
            let launch = Launch::Collimated { dir, back: 20.0 };
            for target in [(0.0, 0.0), (0.0, 4.6), (0.0, -4.6), (4.6, 0.0), (2.0, -3.0)] {
                let ((x, y), ok) = aim(&prep, &launch, target, wl);
                assert!(ok, "aim failed at {deg}° {target:?}");
                let path = prep.trace(&launch.ray(x, y, wl));
                let h = path.hits.last().unwrap().r - sys.surfaces[4].origin;
                assert!((h.x - target.0).abs() < 1e-9 && (h.y - target.1).abs() < 1e-9);
            }
        }
    }
    // the full system still traces the aimed marginal ray at 20° (vignetting permitting)
    let ep = pt_core::analysis::entrance_pupil(&sys, 4, 0.5876, 1.0).unwrap();
    // entrance pupil is the stop imaged by the first two elements: a few mm behind
    // the stop plane (z = 15.0) and somewhat larger than the 9.2 mm stop
    assert!(ep.diameter > 9.2 && ep.diameter < 13.0 && ep.z > 15.0 && ep.z < 25.0, "{ep:?}");
}

#[test]
fn batched_aiming_takes_the_steps_of_single_aiming() {
    use pt_core::analysis::{aim, aim_many, aiming_system, ends_cpu, Launch};
    let p = cooke_triplet();
    let sys = p.build();
    let aim_sys = aiming_system(&sys, 4);
    // targets on, inside and well outside the stop (some cannot be reached: the rays miss a lens)
    let mut targets = vec![(0.0, 0.0), (0.0, 4.6), (4.6, 0.0), (2.0, -3.0), (0.0, 60.0), (-80.0, 5.0)];
    for i in 0..40 {
        let a = i as f64 * 0.37;
        targets.push((4.6 * (i as f64 / 40.0) * a.cos(), 4.6 * (i as f64 / 40.0) * a.sin()));
    }
    for wl in [0.4861, 0.6563] {
        let prep = aim_sys.prepare(wl);
        for deg in [0.0f64, 14.0] {
            let launch = Launch::Collimated { dir: V3::new(0.0, deg.to_radians().tan(), 1.0).normalize(), back: 20.0 };
            let many = aim_many(&prep, &launch, &targets, wl, &|rays| ends_cpu(&prep, rays));
            for (t, m) in targets.iter().zip(&many) {
                // the same steps, so the same numbers, bit for bit
                assert_eq!(*m, aim(&prep, &launch, *t, wl), "{deg}° {t:?}");
            }
            assert!(many.iter().filter(|m| !m.1).count() >= 2, "the unreachable targets fail");
        }
    }
}

#[test]
fn fast_aiming_tracer_follows_the_full_tracer() {
    use pt_core::analysis::{aiming_system, ends_cpu, Launch};
    let sys = cooke_triplet().build();
    let aim_sys = aiming_system(&sys, 4);
    let prep = aim_sys.prepare(0.5876);
    assert!(prep.aimer.get_or_init(|| pt_core::batch::Aimer::new(&prep)).is_some(), "the triplet takes the fast path");
    let launch = Launch::Collimated { dir: V3::new(0.0, 0.2, 1.0).normalize(), back: 20.0 };
    let rays: Vec<_> = (0..200).map(|i| launch.ray(-12.0 + 0.12 * i as f64, 0.07 * i as f64 - 7.0, 0.5876)).collect();
    let fast = ends_cpu(&prep, &rays);
    let mut both = 0;
    for (r, f) in rays.iter().zip(fast) {
        let path = prep.trace_geometric(r);
        let full = (path.ok() && path.hits.len() == prep.system.surfaces.len()).then(|| path.hits.last().unwrap().r);
        assert_eq!(full.is_some(), f.is_some(), "{r:?}");
        if let (Some(a), Some(b)) = (full, f) {
            assert!((a - b).norm() < 1e-12, "{} mm", (a - b).norm());
            both += 1;
        }
    }
    assert!(both > 100);
}

#[test]
fn aiming_many_problems_at_once_gives_each_its_own_answer() {
    use pt_core::analysis::{aim_many, aim_problems, aiming_system, ends_cpu, AimProblem, Launch};
    let sys = cooke_triplet().build();
    let aim_sys = aiming_system(&sys, 4);
    let preps: Vec<_> = [0.4861, 0.6563].iter().map(|w| aim_sys.prepare(*w)).collect();
    let targets: Vec<(f64, f64)> = (0..25).map(|i| (4.6 * ((i % 5) as f64 / 4.0 - 0.5), 4.6 * ((i / 5) as f64 / 4.0 - 0.5))).chain([(0.0, 70.0)]).collect();
    let few = &targets[..7];
    let launches = [0.0f64, 9.0, 18.0].map(|deg| Launch::Collimated { dir: V3::new(0.0, deg.to_radians().tan(), 1.0).normalize(), back: 20.0 });
    let mut probs = vec![];
    for l in &launches {
        for (k, p) in preps.iter().enumerate() {
            // problems of different sizes
            probs.push(AimProblem { prep: p, launch: *l, targets: if k == 0 { &targets } else { few }, wl: p.wavelength_um });
        }
    }
    let all = aim_problems(&probs, &|req| probs.iter().zip(req).map(|(p, r)| ends_cpu(p.prep, r)).collect());
    for (p, got) in probs.iter().zip(&all) {
        let alone = aim_many(p.prep, &p.launch, p.targets, p.wl, &|r| ends_cpu(p.prep, r));
        assert_eq!(*got, alone);
    }
}

/// Many targets on a grid filling the stop (half-extent `a`), and a few that cannot be reached.
fn stop_grid(n: usize, a: f64) -> Vec<(f64, f64)> {
    let mut t = vec![];
    for iy in 0..n {
        for ix in 0..n {
            let (x, y) = (a * (2.0 * ix as f64 / (n - 1) as f64 - 1.0), a * (2.0 * iy as f64 / (n - 1) as f64 - 1.0));
            if x * x + y * y <= a * a {
                t.push((x, y));
            }
        }
    }
    t.extend([(0.0, 60.0), (-80.0, 5.0)]);
    t
}

#[test]
fn warm_started_aiming_meets_the_same_targets() {
    use pt_core::analysis::{aim, aim_problems, aim_problems_cpu, aiming_system, ends_cpu, AimProblem, Launch, AIM_WARM_MIN};
    use std::cell::Cell;
    let sys = cooke_triplet().build();
    let aim_sys = aiming_system(&sys, 4);
    let preps: Vec<_> = [0.4861, 0.6563].iter().map(|w| aim_sys.prepare(*w)).collect();
    let targets = stop_grid(41, 4.6);
    assert!(targets.len() >= AIM_WARM_MIN);
    let mut probs = vec![];
    for deg in [0.0f64, 14.0, 20.0] {
        let launch = Launch::Collimated { dir: V3::new(0.0, deg.to_radians().tan(), 1.0).normalize(), back: 20.0 };
        for p in &preps {
            probs.push(AimProblem { prep: p, launch, targets: &targets, wl: p.wavelength_um });
        }
    }
    let traced = Cell::new(0usize);
    let rounds = aim_problems(&probs, &|req| {
        traced.set(traced.get() + req.iter().map(|r| r.len()).sum::<usize>());
        probs.iter().zip(req).map(|(p, r)| ends_cpu(p.prep, r)).collect()
    });
    // the CPU's own loop takes the same steps
    assert!(rounds == aim_problems_cpu(&probs));
    let per_target = traced.get() as f64 / (probs.len() * targets.len()) as f64;
    assert!(per_target < 4.0, "{per_target} rays per target");
    for (p, got) in probs.iter().zip(&rounds) {
        for (t, g) in targets.iter().zip(got) {
            let cold = aim(p.prep, &p.launch, *t, p.wl);
            assert_eq!(g.1, cold.1, "{t:?}");
            if cold.1 {
                // both meet the target within 1e-10 mm, so the launch points agree to about that
                let d = (g.0 .0 - cold.0 .0).hypot(g.0 .1 - cold.0 .1);
                assert!(d < 2e-10, "{t:?}: {d:e} mm");
            } else {
                // a target that cannot be reached fails as it does alone, at the same point
                assert_eq!(*g, cold);
            }
        }
    }
}

#[test]
fn warm_started_aiming_does_not_depend_on_the_threads() {
    use pt_core::analysis::{aim_problems_cpu, aiming_system, AimProblem, Launch};
    use pt_core::par::{set_mode, Mode};
    let sys = cooke_triplet().build();
    let aim_sys = aiming_system(&sys, 4);
    let prep = aim_sys.prepare(0.5876);
    let targets = stop_grid(45, 4.6);
    let launch = Launch::Collimated { dir: V3::new(0.1, 0.25, 1.0).normalize(), back: 20.0 };
    let probs = [AimProblem { prep: &prep, launch, targets: &targets, wl: 0.5876 }];
    set_mode(Mode::Off, 1);
    let serial = aim_problems_cpu(&probs);
    set_mode(Mode::On, 0);
    let parallel = aim_problems_cpu(&probs);
    set_mode(Mode::Auto, 0);
    assert!(serial == parallel);
}
