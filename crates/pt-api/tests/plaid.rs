//! `trace_batch` in plaid mode and on streamed traces: the summary equals the per-ray path's,
//! chunks sized by tiny forced limits give the same answer, and rays that do not fit the
//! response go to a file that `parse_rays` reads back.
use serde_json::{json, Value};

fn call(v: Value) -> Value {
    serde_json::from_str(&pt_api::call(&v.to_string())).unwrap()
}

fn ok(v: Value) -> Value {
    let r = call(v);
    assert!(r.get("error").is_none(), "{r}");
    r
}

fn with(base: &Value, extra: Value) -> Value {
    let mut r = base.clone();
    for (k, v) in extra.as_object().unwrap() {
        r[k] = v.clone();
    }
    r
}

/// A triplet from `design_start` with an `n × n` grid per field; `aim` false launches the grid
/// on the first vertex plane (some of a wide beam is vignetted) instead of aiming at the stop.
fn triplet(n: u64, aim: bool) -> Value {
    let d = call(json!({"cmd": "design_start", "kind": "triplet", "efl": 50, "fno": 4, "field_deg": 20}));
    assert!(d.get("error").is_none(), "{d}");
    let mut src = d["source"].clone();
    src["n"] = json!(n);
    src["pattern"] = json!("grid");
    if !aim {
        src["aim"] = json!("first");
        src["radius"] = json!(9.0);
    }
    json!({"cmd": "trace_batch", "prescription": d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"], "source": src})
}

fn gpu() -> bool {
    let have = call(json!({"cmd": "gpu_info"}))["available"] == true;
    if !have {
        eprintln!("no GPU adapter: skipped");
    }
    have
}

/// The summaries agree: fates and ray counts exactly, centroids to `tol` mm, RMS spots to `tol` relative.
fn same_summary(a: &Value, b: &Value, tol: f64, what: &str) {
    near_summary(a, b, tol, 0, what)
}

/// As [`same_summary`], but up to `moved` rays may have another fate (rays that graze an aperture,
/// where the device's f32 square root and division, not correctly rounded on every GPU, can tip them).
fn near_summary(a: &Value, b: &Value, tol: f64, moved: u64, what: &str) {
    assert_eq!(a["n"], b["n"], "{what}");
    if moved == 0 {
        assert_eq!(a["counts"], b["counts"], "{what}");
    } else {
        let off: u64 = ["ok", "vignetted", "missed", "absorbed", "evanescent"].iter().map(|k| a["counts"][k].as_u64().unwrap_or(0).abs_diff(b["counts"][k].as_u64().unwrap_or(0))).sum();
        assert!(off <= 2 * moved, "{what}: counts {} vs {}", a["counts"], b["counts"]);
    }
    let (sa, sb) = (a["spots"].as_array().unwrap(), b["spots"].as_array().unwrap());
    assert_eq!(sa.len(), sb.len(), "{what}");
    assert!(!sa.is_empty(), "{what}: no spots");
    for (x, y) in sa.iter().zip(sb) {
        for k in ["field_index", "wl", "wl_index"] {
            assert_eq!(x[k], y[k], "{what} {k}");
        }
        assert!(x["rays"].as_u64().unwrap_or(0).abs_diff(y["rays"].as_u64().unwrap_or(0)) <= moved, "{what} rays {} vs {}", x["rays"], y["rays"]);
        for j in 0..2 {
            let (p, q) = (x["centroid"][j].as_f64().unwrap(), y["centroid"][j].as_f64().unwrap());
            assert!((p - q).abs() <= tol, "{what} centroid {p} vs {q}");
        }
        let (p, q) = (x["rms"].as_f64().unwrap(), y["rms"].as_f64().unwrap());
        assert!((p - q).abs() <= tol * q.abs(), "{what} rms {p} vs {q}");
    }
}

#[test]
fn plaid_summary_equals_the_per_ray_summary() {
    // the same rays (aimed once, from the aim cache); only the summation differs:
    // double-double sums against the per-ray path's f64 sums about the centroid
    for (base, name) in [(triplet(41, true), "aimed"), (triplet(41, false), "wide beam")] {
        for p in ["f32", "df64", "f64", "qf128", "dd"] {
            let rays = ok(with(&base, json!({"precision": p, "output": "summary"})));
            let plaid = ok(with(&base, json!({"precision": p, "mode": "plaid"})));
            assert_eq!(plaid["mode"], "plaid");
            // the aimed rays in one piece; the unaimed ones group by group (nine groups)
            assert!(rays.get("stream").is_none() && plaid["stream"]["chunks"] == if name == "aimed" { 1 } else { 9 }, "{plaid}");
            same_summary(&plaid, &rays, 1e-11, &format!("{name} {p}"));
            assert!(plaid["phases"]["trace"]["rays_per_s"].as_f64().unwrap() > 0.0 && plaid["phases"]["generate"]["ms"].is_number());
        }
    }
    // the wide beam loses rays at the apertures, and both paths count them alike
    let r = ok(with(&triplet(41, false), json!({"mode": "plaid"})));
    assert!(r["counts"]["vignetted"].as_u64().unwrap() > 0 && r["counts"]["ok"].as_u64().unwrap() > 0, "{r}");
}

#[test]
fn chunks_do_not_change_the_answer() {
    // rays launched from the first vertex plane are the same rays in any chunking
    let base = triplet(61, false);
    let whole = ok(with(&base, json!({"mode": "plaid"})));
    for chunk in [1, 97, 1000, 4097] {
        let r = ok(with(&base, json!({"mode": "plaid", "chunk_rays": chunk})));
        assert!(r["stream"]["chunks"].as_u64().unwrap() > 1 && r["stream"]["chunk_rays"] == chunk, "{}", r["stream"]);
        same_summary(&r, &whole, 1e-13, &format!("plaid in chunks of {chunk}"));
    }
    // the per-ray path streamed: sums instead of the list of landing points
    let one = ok(with(&base, json!({"output": "summary", "polarization": true, "check": true})));
    let many = ok(with(&base, json!({"output": "summary", "polarization": true, "check": true, "chunk_rays": 333})));
    assert!(many["stream"]["chunks"].as_u64().unwrap() > 1);
    same_summary(&many, &one, 1e-11, "summary in chunks");
    for k in ["transmission_mean", "diattenuation_mean", "retardance_rms_deg"] {
        assert_eq!(many["polarization"][k], one["polarization"][k], "{k}");
    }
    assert_eq!(many["polarization"]["rays"], one["polarization"]["rays"]);
    assert_eq!(many["check"]["rays_compared"], one["check"]["rays_compared"]);
    assert_eq!(many["check"]["max_dr_mm"], one["check"]["max_dr_mm"]);
    assert_eq!(many["check"]["fates_differ"], 0);
}

#[test]
fn aiming_by_chunk_stays_within_the_aim_tolerance() {
    let base = triplet(61, true);
    let whole = ok(with(&base, json!({"mode": "plaid"})));
    let r = ok(with(&base, json!({"mode": "plaid", "chunk_rays": 700})));
    assert_eq!(r["stream"]["aimed_by_chunk"], true);
    assert!(r["phases"]["aim"]["ms"].as_f64().unwrap() > 0.0);
    // each chunk is aimed on its own, to the aim's 1e-10 mm at the stop
    same_summary(&r, &whole, 1e-8, "aimed by chunk");
}

#[test]
fn a_memory_limit_sizes_the_chunks() {
    let base = triplet(61, false);
    let whole = ok(with(&base, json!({"mode": "plaid"})));
    let n = whole["n"].as_u64().unwrap();
    // 72 bytes a ray: 0.05 MB holds 728 rays at a time
    let r = ok(with(&base, json!({"mode": "plaid", "memory_limit_mb": 0.05})));
    let chunk = r["stream"]["chunk_rays"].as_u64().unwrap();
    assert!((256..1000).contains(&chunk) && r["stream"]["chunks"].as_u64().unwrap() >= n.div_ceil(chunk), "{}", r["stream"]);
    assert_eq!(r["stream"]["memory_budget_mb"], 0.05);
    same_summary(&r, &whole, 1e-13, "under a memory limit");
    // too little for even a small chunk: an error that says so, not a crash
    let e = call(with(&base, json!({"mode": "plaid", "memory_limit_mb": 0.001})));
    let msg = e["error"].as_str().unwrap_or_default();
    assert!(msg.contains("not enough memory") && msg.contains("memory_limit_mb"), "{e}");
    // without a limit the budget is half of what is free
    let s = &whole["stream"];
    let (free, budget) = (s["memory_available_mb"].as_f64().unwrap(), s["memory_budget_mb"].as_f64().unwrap());
    assert!(free > 0.0 && (budget - free / 2.0).abs() < 0.2, "{s}");
}

#[test]
fn rays_that_do_not_fit_go_to_a_file() {
    let base = triplet(21, false);
    let listed = ok(with(&base, json!({"output": "rays", "precision": "dd", "polarization": true})));
    let rays = listed["rays"].as_array().unwrap();
    let dir = std::env::temp_dir().join(format!("pt-plaid-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // the list would need megabytes: with 1 MB allowed, the rays are written to a file instead
    let r = ok(with(&base, json!({"output": "rays", "precision": "dd", "polarization": true, "memory_limit_mb": 1, "path": dir.to_str().unwrap()})));
    assert!(r.get("rays").is_none() && r["output"] == "file", "{r}");
    let f = &r["file"];
    assert!(f["reason"].as_str().unwrap().contains("memory_limit_mb allows 1 MB"), "{f}");
    assert_eq!(f["rays"].as_u64().unwrap() as usize, rays.len());
    assert_eq!(f["record_bytes"], 160);
    assert!(r["stream"]["chunks"].as_u64().unwrap() > 1, "{}", r["stream"]);
    let path = f["path"].as_str().unwrap().to_string();
    assert!(path.starts_with(dir.to_str().unwrap()) && path.ends_with(".ptrays"));
    assert_eq!(std::fs::metadata(&path).unwrap().len(), 64 + 160 * rays.len() as u64);
    assert_eq!(f["bytes"].as_u64().unwrap(), 64 + 160 * rays.len() as u64);
    same_summary(&r, &listed, 1e-11, "spilled");
    // the header and one record, as documented
    let bytes = std::fs::read(&path).unwrap();
    assert_eq!(&bytes[..8], b"PTRAYS1\0");
    assert_eq!(u64::from_le_bytes(bytes[16..24].try_into().unwrap()) as usize, rays.len());
    let k = 17;
    let rec = &bytes[64 + 160 * k..64 + 160 * (k + 1)];
    let f64_at = |i: usize| f64::from_le_bytes(rec[i..i + 8].try_into().unwrap());
    let u32_at = |i: usize| u32::from_le_bytes(rec[i..i + 4].try_into().unwrap());
    let want = &rays[k];
    for j in 0..3 {
        assert_eq!(f64_at(8 * j), want["r"][j].as_f64().unwrap());
        assert_eq!(f64_at(24 + 8 * j), want["k"][j].as_f64().unwrap());
        assert_eq!(f64_at(104 + 8 * j), want["r_lo"][j].as_f64().unwrap());
    }
    assert_eq!(f64_at(48), want["opl"].as_f64().unwrap());
    assert_eq!(f64_at(56), want["wl"].as_f64().unwrap());
    assert_eq!(u32_at(72) as u64, want["field_index"].as_u64().unwrap());
    assert_eq!(u32_at(64) == 0, want["status"] == "ok");
    if want["status"] == "ok" {
        assert_eq!(f64_at(80), want["transmission"].as_f64().unwrap());
        assert_eq!(f64_at(96), want["retardance_deg"].as_f64().unwrap());
    }
    // parse_rays reads it back, in parts: the rays that got through, as a ray-file source takes them
    let mut back = vec![];
    let mut offset = json!(0);
    let mut parts = 0;
    while !offset.is_null() {
        let p = ok(json!({"cmd": "parse_rays", "path": path, "offset": offset, "limit": 500}));
        assert_eq!(p["format"], "ptrays");
        assert_eq!(p["total"].as_u64().unwrap() as usize, rays.len());
        back.extend(p["rays"].as_array().unwrap().iter().cloned());
        offset = p["next_offset"].clone();
        parts += 1;
    }
    assert!(parts > 1);
    let through: Vec<&Value> = rays.iter().filter(|r| r["status"] == "ok").collect();
    assert_eq!(back.len(), through.len());
    assert!(through.len() < rays.len(), "some rays of the wide beam are vignetted");
    for (b, w) in back.iter().zip(&through) {
        for j in 0..3 {
            assert_eq!(b[j], w["r"][j]);
            assert_eq!(b[3 + j], w["k"][j]);
        }
        assert_eq!(b[6], w["transmission"]);
        assert_eq!(b[7], w["wl"]);
    }
    // a limit the memory cannot hold is refused with the way out
    let e = call(json!({"cmd": "parse_rays", "path": path, "limit": 1000000, "memory_limit_mb": 1}));
    assert!(e["error"].as_str().unwrap_or_default().contains("offset and limit"), "{e}");
    // asked for outright, to a named file; the geometric record is 80 bytes
    let named = dir.join("mine.ptrays");
    let r = ok(with(&base, json!({"output": "file", "path": named.to_str().unwrap()})));
    assert_eq!(r["file"]["path"], named.to_str().unwrap());
    assert_eq!(r["file"]["record_bytes"], 80);
    assert_eq!(std::fs::metadata(&named).unwrap().len(), 64 + 80 * rays.len() as u64);
    // a place that cannot be written: an error naming it
    let e = call(with(&base, json!({"output": "file", "path": dir.join("no/such/dir/x.ptrays").to_str().unwrap()})));
    assert!(e["error"].as_str().unwrap_or_default().contains("could not create the ray file"), "{e}");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn the_image_grid_counts_every_ray_that_got_through() {
    let base = triplet(41, false);
    let listed = ok(with(&base, json!({"output": "rays"})));
    let spec = json!({"nx": 24, "ny": 16, "center": [0.1, 9.0], "half_width": 6.0, "half_height": 6.0});
    let (x0, y0, dx, dy) = (0.1 - 6.0, 9.0 - 6.0, 12.0 / 24.0, 12.0 / 16.0);
    let mut want = vec![vec![0u64; 24]; 16];
    let (mut inside, mut outside) = (0u64, 0u64);
    for r in listed["rays"].as_array().unwrap().iter().filter(|r| r["status"] == "ok") {
        let (u, v) = ((r["r"][0].as_f64().unwrap() - x0) / dx, (r["r"][1].as_f64().unwrap() - y0) / dy);
        if u >= 0.0 && v >= 0.0 && u < 24.0 && v < 16.0 {
            want[v as usize][u as usize] += 1;
            inside += 1;
        } else {
            outside += 1;
        }
    }
    assert!(inside > 0 && outside > 0);
    for chunk in [json!(null), json!(500)] {
        let r = ok(with(&base, json!({"mode": "plaid", "image": spec, "chunk_rays": chunk})));
        let im = &r["image"];
        assert_eq!(im["counts"], json!(want), "{im}");
        assert_eq!(im["inside"], inside);
        assert_eq!(im["outside"], outside);
        assert_eq!(im["x"], json!([x0, x0 + 12.0]));
        assert_eq!(im["cell_mm"], json!([dx, dy]));
        assert_eq!(im["max"].as_u64().unwrap(), *want.iter().flatten().max().unwrap());
    }
    // without extents the grid is placed from pilot rays, and holds (nearly) every ray
    let r = ok(with(&base, json!({"mode": "plaid", "image": {"nx": 32}})));
    let im = &r["image"];
    let through = r["counts"]["ok"].as_u64().unwrap();
    assert_eq!(im["ny"], 32);
    assert_eq!(im["inside"].as_u64().unwrap() + im["outside"].as_u64().unwrap(), through);
    assert!(im["inside"].as_u64().unwrap() as f64 > 0.99 * through as f64, "{im}");
    assert_eq!(im["cell_mm"][0], im["cell_mm"][1]);
}

#[test]
fn plaid_requests_are_checked() {
    let base = triplet(5, true);
    for (extra, needle) in [
        (json!({"mode": "ludicrous"}), "unknown mode"),
        (json!({"mode": "plaid", "check": true}), "keeps no ray"),
        (json!({"mode": "plaid", "output": "rays"}), "no per-ray output"),
        (json!({"mode": "plaid", "output": "file"}), "no per-ray output"),
        (json!({"image": {"nx": 8}}), "needs mode \"plaid\""),
        (json!({"mode": "plaid", "image": {"nx": 4096, "ny": 4096}}), "the most is"),
        (json!({"mode": "plaid", "image": {"nx": 0}}), "image.nx"),
        (json!({"mode": "plaid", "image": {"half_width": -1}}), "image.half_width"),
        (json!({"mode": "plaid", "chunk_rays": 0}), "chunk_rays"),
        (json!({"mode": "plaid", "memory_limit_mb": -5}), "memory_limit_mb"),
        (json!({"mode": "plaid", "time_limit_s": 0}), "time_limit_s"),
    ] {
        let r = call(with(&base, extra));
        assert!(r["error"].as_str().unwrap_or_default().contains(needle), "expected '{needle}' in {r}");
    }
}

#[test]
fn huge_traces_start_at_once_and_stop_on_time() {
    let mut base = triplet(5, false);
    // 4 · 10¹¹ rays a group: refused by count, without generating one
    base["source"]["n"] = json!(700_000);
    let t0 = std::time::Instant::now();
    let e = call(with(&base, json!({"mode": "plaid"})));
    assert!(e["error"].as_str().unwrap_or_default().contains("the most trace_batch takes"), "{e}");
    assert!(t0.elapsed().as_secs_f64() < 5.0);
    // 10⁹ rays a group: the first chunk is traced, then the time limit ends the run with what it has
    base["source"]["n"] = json!(35_683);
    for extra in [json!({"mode": "plaid"}), json!({"output": "summary"})] {
        let t0 = std::time::Instant::now();
        let r = ok(with(&with(&base, extra), json!({"time_limit_s": 1e-9, "chunk_rays": 20000})));
        assert!(t0.elapsed().as_secs_f64() < 20.0);
        assert_eq!(r["complete"], false);
        assert_eq!(r["n"], 20000);
        assert!(r["n_requested"].as_u64().unwrap() > 8_000_000_000, "{}", r["n_requested"]);
        assert_eq!(r["counts"].as_object().unwrap().values().map(|v| v.as_u64().unwrap()).sum::<u64>(), 20000);
    }
}

#[test]
fn a_ray_list_is_reduced_by_wavelength() {
    let mut base = triplet(5, false);
    let rays: Vec<Value> = (0..600)
        .map(|i| {
            let (x, y) = (0.01 * (i % 25) as f64 - 0.12, 0.02 * (i / 25) as f64 - 0.2);
            json!({"r": [x, y, -10.0], "k": [0.0, 0.01, 1.0], "wl": if i % 3 == 0 { 0.48 } else { 0.62 }})
        })
        .collect();
    base["source"] = json!({"kind": "list", "rays": rays});
    let one = ok(with(&base, json!({"output": "summary"})));
    assert_eq!(one["spots"].as_array().unwrap().len(), 2);
    for chunk in [json!(null), json!(77)] {
        let r = ok(with(&base, json!({"mode": "plaid", "chunk_rays": chunk})));
        same_summary(&r, &one, 1e-12, "ray list");
    }
    let listed = ok(with(&base, json!({"output": "rays"})));
    let many = ok(with(&base, json!({"output": "rays", "chunk_rays": 77})));
    assert_eq!(many["rays"], listed["rays"]);
}

/// A lens with something for the polarization to do: an antireflection film, a film stack that
/// makes the off-axis rays diattenuate, and an absorbing glass.
fn coated(n: u64, aim: bool) -> Value {
    let mut b = triplet(n, aim);
    let film = |n: f64, nm: f64| json!({"Layer": {"medium": {"Iso": {"Constant": {"n": n, "k": 0.0}}}, "thickness": {"Nm": nm}}});
    b["prescription"]["rows"][0]["coating"] = json!({"name": "ar", "items": [film(1.38, 100.0)]});
    b["prescription"]["rows"][1]["coating"] = json!({"name": "stack", "items": [film(2.3, 60.0), film(1.46, 94.0), film(2.3, 60.0), film(1.46, 94.0)]});
    b["prescription"]["rows"][2]["material"] = json!({"Constant": {"n": 1.62, "k": 2e-6}});
    b
}

/// The polarization figures agree: the ray counts exactly, the rest to `tol` (transmission and
/// diattenuation absolute, retardance in degrees), over all rays and for each spot.
fn same_figures(a: &Value, b: &Value, tol: f64, what: &str) {
    assert!(b["polarization"]["rays"].as_u64().unwrap() > 0 && a["polarization"]["rays"] == b["polarization"]["rays"], "{what}: {} vs {}", a["polarization"], b["polarization"]);
    for k in ["transmission_mean", "diattenuation_mean", "retardance_rms_deg"] {
        let (x, y) = (a["polarization"][k].as_f64().unwrap(), b["polarization"][k].as_f64().unwrap());
        assert!((x - y).abs() <= tol * if k == "retardance_rms_deg" { 57.3 } else { 1.0 }, "{what} {k}: {x} vs {y}");
    }
}

/// With polarization, a plaid trace gives the figures of the per-ray path (which keeps every ray's
/// matrix), at every precision and however it is cut into chunks; the image's transmissions add up
/// to them, and each spot's figures to the whole.
#[test]
fn polarized_plaid_equals_the_per_ray_figures() {
    for (aim, name) in [(false, "first surface"), (true, "stop")] {
        let base = with(&coated(41, aim), json!({"polarization": true}));
        for p in ["f32", "df64", "f64", "qf128", "dd"] {
            let rays = ok(with(&base, json!({"precision": p, "output": "summary"})));
            let r = ok(with(&base, json!({"precision": p, "mode": "plaid", "image": {"nx": 16}})));
            same_summary(&r, &rays, 1e-11, &format!("{name} {p}"));
            same_figures(&r, &rays, 1e-12, &format!("{name} {p}"));
            let (t, d) = (r["polarization"]["transmission_mean"].as_f64().unwrap(), r["polarization"]["diattenuation_mean"].as_f64().unwrap());
            assert!(t > 0.3 && t < 0.99 && d > 1e-4 && r["polarization"]["retardance_rms_deg"].as_f64().unwrap() > 1e-3, "nothing to see: {}", r["polarization"]);
            // the map: Σ over its cells is Σ over the rays (all land inside; a cell counts in units of 2^-24)
            let n = r["polarization"]["rays"].as_f64().unwrap();
            assert_eq!(r["image"]["outside"], 0);
            let lit: f64 = r["image"]["transmitted"].as_array().unwrap().iter().flat_map(|v| v.as_array().unwrap()).map(|v| v.as_f64().unwrap()).sum();
            assert!((lit - t * n).abs() <= n * 3.1e-8, "{lit} vs {}", t * n);
            // the spots' means, weighted by their rays
            let spots = r["spots"].as_array().unwrap();
            let mean: f64 = spots.iter().map(|s| s["transmission_mean"].as_f64().unwrap() * s["rays"].as_f64().unwrap()).sum::<f64>() / n;
            assert!((mean - t).abs() < 1e-12, "{mean} vs {t}");
        }
        let whole = ok(with(&base, json!({"mode": "plaid"})));
        let cut = ok(with(&base, json!({"mode": "plaid", "chunk_rays": 700})));
        same_figures(&cut, &whole, 1e-9, name);
        // the geometry is the unpolarized trace's
        same_summary(&whole, &ok(with(&coated(41, aim), json!({"mode": "plaid"}))), 1e-13, name);
        assert!(ok(with(&coated(41, aim), json!({"mode": "plaid"}))).get("polarization").is_none());
    }
    // what the batch tracer cannot polarize is refused, as in the standard mode
    let mut b = coated(11, false);
    b["prescription"]["rows"][0]["stress"] = json!({"kind": "uniform", "nm_per_cm": 10.0, "angle_deg": 20.0});
    let e = call(with(&b, json!({"mode": "plaid", "polarization": true})));
    assert!(e["error"].as_str().unwrap_or_default().contains("full tracer"), "{e}");
}

/// On the GPU each ray's figures are computed in the kernel, in its own precision, and summed there.
#[test]
fn gpu_polarized_plaid_equals_cpu() {
    if !gpu() {
        return;
    }
    for (aim, what) in [(false, "first surface"), (true, "stop")] {
        let base = with(&coated(61, aim), json!({"polarization": true, "mode": "plaid", "image": {"nx": 16, "half_width": 30.0, "center": [0, 9]}}));
        for (p, tol) in [("f32", 3e-6_f64), ("df64", 1e-11), ("qf128", 1e-11)] {
            let cpu = ok(with(&base, json!({"precision": p, "generate": "host"})));
            for chunk in [json!(null), json!(3000)] {
                let g = ok(with(&base, json!({"precision": p, "backend": "gpu", "generate": "host", "chunk_rays": chunk})));
                let tol = if aim && !chunk.is_null() { tol.max(1e-9) } else { tol };
                eprintln!("{what} {p}: gpu {} cpu {}", g["polarization"], cpu["polarization"]);
                same_figures(&g, &cpu, tol, &format!("gpu {what} {p}"));
                let sum = |v: &Value| v["image"]["transmitted"].as_array().unwrap().iter().flat_map(|r| r.as_array().unwrap()).map(|x| x.as_f64().unwrap()).sum::<f64>();
                assert!((sum(&g) - sum(&cpu)).abs() <= 1e-6 * sum(&cpu), "gpu {what} {p}: {} vs {}", sum(&g), sum(&cpu));
            }
            let d = ok(with(&base, json!({"precision": p, "backend": "gpu"})));
            assert_eq!(d["generated"], "device");
            let (x, y) = (d["polarization"]["transmission_mean"].as_f64().unwrap(), cpu["polarization"]["transmission_mean"].as_f64().unwrap());
            assert!((x - y).abs() < 1e-5, "device rays {what} {p}: {x} vs {y}");
        }
    }
}

/// A cell's transmission is a 64-bit sum in two 32-bit words on the device: more than 256 rays of
/// full transmission in one cell carry into the high word.
#[test]
fn gpu_transmission_carries() {
    if !gpu() {
        return;
    }
    let base = with(&coated(101, false), json!({"polarization": true, "mode": "plaid", "backend": "gpu", "precision": "f32", "image": {"nx": 1, "half_width": 1000.0, "center": [0, 0]}}));
    let r = ok(base);
    let n = r["counts"]["ok"].as_f64().unwrap();
    assert!(n > 10_000.0);
    let (lit, t) = (r["image"]["transmitted"][0][0].as_f64().unwrap(), r["polarization"]["transmission_mean"].as_f64().unwrap());
    assert!((lit / n - t).abs() < 1e-6, "{} vs {t}", lit / n);
}

#[test]
fn gpu_plaid_equals_cpu_plaid() {
    if !gpu() {
        return;
    }
    let base = triplet(61, false);
    let spec = json!({"nx": 24, "ny": 16, "center": [0.1, 9.0], "half_width": 6.0, "half_height": 6.0});
    // f32: a GPU's square root and division need not round as the CPU's do (Vulkan allows a few
    // units in the last place), so the two f32 traces differ by about f32's accuracy, 3e-5 against dd
    for (p, tol) in [("f32", 1e-4), ("df64", 1e-9), ("qf128", 1e-9)] {
        let cpu = ok(with(&base, json!({"mode": "plaid", "precision": p, "image": spec})));
        for chunk in [json!(null), json!(3000)] {
            let g = ok(with(&base, json!({"mode": "plaid", "backend": "gpu", "precision": p, "image": spec, "chunk_rays": chunk})));
            // on Vulkan the kernel rounds as the CPU does and the block sums are exact double-floats
            let tol = if g["device"]["exact"] == true && p != "f32" { 1e-11 } else { tol };
            same_summary(&g, &cpu, tol, &format!("gpu {p}"));
            let (a, b) = (&g["image"], &cpu["image"]);
            let through = g["counts"]["ok"].as_u64().unwrap();
            assert_eq!(a["inside"].as_u64().unwrap() + a["outside"].as_u64().unwrap(), through);
            // a ray within rounding of a cell edge may fall on either side (the device bins in f32)
            let cells = |v: &Value| v["counts"].as_array().unwrap().iter().flat_map(|r| r.as_array().unwrap().iter().map(|c| c.as_i64().unwrap())).collect::<Vec<i64>>();
            let moved: i64 = cells(a).iter().zip(cells(b)).map(|(x, y)| (x - y).abs()).sum();
            assert!(moved as f64 <= 2e-3 * through as f64, "gpu {p}: {moved} rays in other cells");
            for k in ["pack", "upload", "kernel", "download", "reduce", "generate", "total"] {
                assert!(g["phases"][k]["ms"].is_number(), "{}", g["phases"]);
            }
        }
    }
    // dd and f64 are not GPU precisions
    let e = call(with(&base, json!({"mode": "plaid", "backend": "gpu", "precision": "f64"})));
    assert!(e["error"].as_str().unwrap_or_default().contains("GPU"), "{e}");
}

/// On the GPU the rays of an un-aimed pupil grid are made on the device: for a collimated beam
/// they are the host's rays to the last bit, for a point source to a unit of the kernel's precision.
#[test]
fn the_device_makes_the_hosts_rays() {
    let base = triplet(61, false);
    // not without a GPU, a plaid trace and a grid; names are checked
    for extra in [json!({"mode": "plaid", "generate": "device"}), json!({"backend": "gpu", "generate": "device"})] {
        let e = call(with(&base, extra));
        assert!(e["error"].as_str().unwrap_or_default().contains("generate \"device\" needs"), "{e}");
    }
    let e = call(with(&base, json!({"mode": "plaid", "generate": "gpu"})));
    assert!(e["error"].as_str().unwrap_or_default().contains("unknown generate"), "{e}");
    assert_eq!(ok(with(&base, json!({"mode": "plaid", "generate": "host"})))["generated"], "host");
    assert_eq!(ok(with(&base, json!({"mode": "plaid"})))["generated"], "host");
    if !gpu() {
        return;
    }
    let mut point = base.clone();
    point["source"] = json!({"kind": "point", "pattern": "grid", "n": 61, "aim": "first", "radius": 9.0, "points": [[0, 0, -500], [0, -80, -500], [30, -120, -400]]});
    let spec = json!({"nx": 24, "ny": 16});
    for (p, tol_point) in [("f32", 1e-3), ("df64", 1e-10), ("qf128", 1e-12)] {
        for chunk in [json!(null), json!(777)] {
            let on = |b: &Value, generate: &str| ok(with(b, json!({"mode": "plaid", "backend": "gpu", "precision": p, "image": spec, "chunk_rays": chunk, "generate": generate})));
            let (host, device) = (on(&base, "host"), on(&base, "auto"));
            assert_eq!((host["generated"].as_str(), device["generated"].as_str()), (Some("host"), Some("device")));
            same_summary(&device, &host, 0.0, &format!("device rays {p}"));
            assert_eq!(device["image"], host["image"], "device rays {p}");
            let (host, device) = (on(&point, "host"), on(&point, "device"));
            // the device normalizes each direction with its own square root and division: in f32 a ray
            // grazing an aperture may take the other side (one in 25 000 on an RTX 5070)
            let moved = if p == "f32" { 3 } else { 0 };
            near_summary(&device, &host, tol_point, moved, &format!("device rays from a point {p}"));
        }
    }
    // a fan stays with the host
    let mut fan = base.clone();
    fan["source"]["pattern"] = json!("fan_y");
    assert_eq!(ok(with(&fan, json!({"mode": "plaid", "backend": "gpu"})))["generated"], "host");
    let e = call(with(&fan, json!({"mode": "plaid", "backend": "gpu", "generate": "device"})));
    assert!(e["error"].as_str().unwrap_or_default().contains("generate \"device\" needs"), "{e}");
}

/// On the GPU the rays of a pupil grid aimed at the stop are aimed on the device too: from a
/// polynomial map the host fits to a few hundred aimed rays, stepping to the stop target in
/// the kernel's arithmetic. They are the host's rays to what the kernel resolves (f32), or to
/// the aim's own tolerance (wider kernels), whatever the chunks.
#[test]
fn the_device_aims_at_the_stop() {
    if !gpu() {
        return;
    }
    let base = triplet(61, true);
    let mut point = base.clone();
    point["source"] = json!({"kind": "point", "pattern": "grid", "n": 61, "aim": "stop", "radius": 5.0, "points": [[0, 0, -500], [0, -60, -500], [20, -100, -400]]});
    let spec = json!({"nx": 24, "ny": 16});
    for (p, tol, steps) in [("f32", 1e-3, 2), ("df64", 1e-9, 3), ("qf128", 1e-9, 3)] {
        for chunk in [json!(null), json!(777)] {
            for (b, what) in [(&base, "a collimated beam"), (&point, "a point source")] {
                let on = |generate: &str| ok(with(b, json!({"mode": "plaid", "backend": "gpu", "precision": p, "image": spec, "chunk_rays": chunk, "generate": generate})));
                let (host, device) = (on("host"), on("auto"));
                assert_eq!((host["generated"].as_str(), device["generated"].as_str()), (Some("host"), Some("device")), "{what} {p}");
                assert_eq!(device["aim"], json!({"on": "device", "steps": steps}), "{what} {p}");
                assert!(host.get("aim").is_none());
                if p == "f32" {
                    // a ray aimed at the stop's rim may pass in one and be vignetted in the other
                    let (ca, cb) = (device["counts"].as_object().unwrap(), host["counts"].as_object().unwrap());
                    for (k, v) in ca {
                        assert!((v.as_i64().unwrap() - cb[k].as_i64().unwrap()).abs() <= 3, "{what} {p} {k}: {} vs {}", v, cb[k]);
                    }
                    for (x, y) in device["spots"].as_array().unwrap().iter().zip(host["spots"].as_array().unwrap()) {
                        assert!((x["rays"].as_i64().unwrap() - y["rays"].as_i64().unwrap()).abs() <= 3, "{what} {p}");
                        for j in 0..2 {
                            assert!((x["centroid"][j].as_f64().unwrap() - y["centroid"][j].as_f64().unwrap()).abs() <= tol, "{what} {p} centroid");
                        }
                        assert!((x["rms"].as_f64().unwrap() - y["rms"].as_f64().unwrap()).abs() <= tol * y["rms"].as_f64().unwrap(), "{what} {p} rms");
                    }
                } else {
                    same_summary(&device, &host, tol, &format!("device aim of {what} {p}"));
                    assert_eq!(device["image"]["inside"], host["image"]["inside"], "{what} {p}");
                    let (a, b) = (device["image"]["counts"].as_array().unwrap(), host["image"]["counts"].as_array().unwrap());
                    let moved: i64 = a.iter().zip(b).flat_map(|(x, y)| x.as_array().unwrap().iter().zip(y.as_array().unwrap())).map(|(x, y)| (x.as_i64().unwrap() - y.as_i64().unwrap()).abs()).sum();
                    assert!(moved <= 4, "{what} {p}: {moved} rays in other cells");
                }
                assert_eq!(on("device")["spots"], device["spots"], "{what} {p}");
            }
        }
    }
}
