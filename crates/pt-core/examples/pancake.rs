//! Folded "pancake" path traced sequentially through thin-film-defined elements:
//! half mirror → quarter-wave film → reflective polarizer (reflect) →
//! quarter-wave film → half mirror (reflect) → quarter-wave film →
//! reflective polarizer (transmit).
//!
//! Everything is immersed in n = 1.57 so only the coatings act.
//! Run: `cargo run --release --example pancake`
use pt_core::material::Material;
use pt_core::math::*;
use pt_core::polarization as pol;
use pt_core::ray::Ray;
use pt_core::surface::*;
use pt_core::system::System;
use pt_core::thinfilm::coating::*;
use pt_core::validation::reflective_polarizer;

fn main() {
    let wl = 0.55;
    let host = Material::constant(1.57);
    // ~50/50 beamsplitter: thin silver-like film (illustrative constant index)
    let half_mirror = Coating::new("half mirror").layer(Medium::Iso(Material::complex(0.13, 3.3)), Thickness::Nm(24.0));
    // quarter-wave retarder film, slow axis at 45°
    let qwp = Coating::new("QWP 45°").layer(Medium::biaxial_in_plane(1.67, 1.57, 1.57, 45.0), Thickness::Nm(wl * 1000.0 / (4.0 * 0.10)));
    let rp = reflective_polarizer();
    println!("reflective polarizer: {} layers, {:.1} µm", rp.layer_count(), rp.total_thickness_nm() / 1000.0);

    let plane = |name: &str, z: f64, c: &Coating| Surface::new(name, V3::new(0.0, 0.0, z), Shape::Plane).with_material(host.clone()).with_coating(c.clone());
    let mut sys = System::new("pancake (flat demo)");
    sys.ambient = host.clone();
    sys.push(plane("half mirror (T)", 0.0, &half_mirror));
    sys.push(plane("QWP pass 1", 5.0, &qwp));
    sys.push(plane("reflective polarizer (R)", 6.0, &rp).mirror());
    sys.push(plane("QWP pass 2", 5.0, &qwp));
    sys.push(plane("half mirror (R)", 0.0, &half_mirror).mirror());
    sys.push(plane("QWP pass 3", 5.0, &qwp));
    sys.push(plane("reflective polarizer (T)", 6.0, &rp));

    for aoi in [0.0f64, 10.0, 20.0] {
        let a = aoi.to_radians();
        let path = sys.trace(&Ray::new(V3::new(0.0, 0.0, -1.0), V3::new(a.sin(), 0.0, a.cos()), wl));
        let last = path.last().unwrap();
        println!("\nAOI {aoi}° — status {:?}", path.status);
        for h in &path.hits {
            println!("  {:26} {:?}  AOI {:5.2}°  cumulative unpolarized T = {:.4}", sys.surfaces[h.surface].name, h.interaction, h.aoi.to_degrees(), pol::mean_intensity(&h.jones_cum) * h.flux_factor_cum);
        }
        let i = c(0.0, 1.0);
        for (name, es, ep) in [("circular (1, +i)", c(1.0, 0.0), i), ("circular (1, −i)", c(1.0, 0.0), -i)] {
            let out = last.jones_cum * nalgebra::Vector2::new(es, ep);
            println!("  input {name}: folded-path throughput = {:.4}", (out[0].norm_sqr() + out[1].norm_sqr()) / 2.0);
        }
        println!("  ideal lossless 50/50 pancake: 0.2500");
    }
}
