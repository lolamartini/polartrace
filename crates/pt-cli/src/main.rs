//! `pt` — command-line front end for the polarization ray tracer.
mod report;

use pt_core::analysis;
use pt_core::material::Material;
use pt_core::math::*;
use pt_core::ray::Ray;
use pt_core::system::*;
use pt_core::thinfilm::coating::*;
use pt_core::validation;
use std::time::Instant;

const USAGE: &str = "pt — polarization ray tracer

USAGE:
  pt validate [--out report.html] [--json cases.json]   run the physics validation suite
  pt trace <system.json> --ray x,y,z,kx,ky,kz [--wl um]  trace one ray, print the full record as JSON
  pt coating <coating.json> [--wl um] [--aoi deg] [--n-in n] [--n-out n]
                                                         r/t Jones matrices and R/T of a coating
  pt report <request.json> [--out report.html] [--title T]
                                                         printable HTML design report (layout, spots, MTF, …)
  pt api                                                 JSON requests on stdin, responses on stdout (the UI's API)
  pt bench                                               ray-tracing throughput on this machine
  pt export-examples [dir]                               write example system / coating JSON files
";

/// Stop with a one-line message (exit status 2) instead of a panic's backtrace.
fn fail(msg: impl std::fmt::Display) -> ! {
    eprintln!("pt: {msg}");
    std::process::exit(2)
}

/// `.or_fail("what")` on a Result or Option: the value, or a clean exit naming what went wrong.
trait OrFail<T> {
    fn or_fail(self, what: &str) -> T;
}
impl<T, E: std::fmt::Display> OrFail<T> for Result<T, E> {
    fn or_fail(self, what: &str) -> T {
        self.unwrap_or_else(|e| fail(format!("{what}: {e}")))
    }
}
impl<T> OrFail<T> for Option<T> {
    fn or_fail(self, what: &str) -> T {
        self.unwrap_or_else(|| fail(format!("missing {what}\n\n{USAGE}")))
    }
}

/// A number given on the command line.
fn num_arg(args: &[String], key: &str, default: f64) -> f64 {
    arg(args, key).map(|s| s.trim().parse::<f64>().or_fail(&format!("{key} {s}"))).unwrap_or(default)
}

fn arg(args: &[String], key: &str) -> Option<String> {
    args.iter().position(|a| a == key).and_then(|i| args.get(i + 1).cloned())
}

fn bench() -> Vec<report::Bench> {
    let ar = Coating::new("4-layer AR")
        .layer(Medium::index(1.38), Thickness::Qwot { at_um: 0.55 })
        .layer(Medium::index(2.1), Thickness::Qwot { at_um: 0.55 })
        .layer(Medium::index(1.62), Thickness::Qwot { at_um: 0.55 })
        .layer(Medium::index(1.38), Thickness::Qwot { at_um: 0.55 });
    let doublet = from_prescription("doublet", Material::air(), &[
        Row::new(61.47, 6.0, Material::named("N-BK7"), 12.7).coating(ar.clone()),
        Row::new(-44.64, 2.5, Material::named("N-SF11"), 12.7),
        Row::new(-129.94, 95.0, Material::air(), 12.7).coating(ar),
        Row::new(f64::INFINITY, 0.0, Material::air(), f64::INFINITY),
    ]);
    let rays = analysis::collimated_grid(11.0, 500, -5.0, V3::z(), 0.55);
    let prep = doublet.prepare(0.55);
    let t = Instant::now();
    let paths = prep.trace_all(&rays);
    let dt = t.elapsed().as_secs_f64();
    let ok = paths.iter().filter(|p| p.ok()).count();
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    let rate = rays.len() as f64 * 4.0 / dt;

    let rp = validation::reflective_polarizer().resolve(0.55);
    let n = c(1.57, 0.0);
    let k = V3::new(0.3, 0.2, 1.0).normalize();
    let t = Instant::now();
    let reps = 200;
    for _ in 0..reps {
        std::hint::black_box(rp.eval(n, n, &k, None).unwrap());
    }
    let per = t.elapsed().as_secs_f64() / reps as f64;
    vec![
        report::Bench {
            label: "Ray–surface interactions / s".into(),
            value: format!("{:.2} M", rate / 1e6),
            detail: format!("coated doublet, {} rays ({} unvignetted), full PRT/Jones/Mueller record, {} threads", rays.len(), ok, threads),
        },
        report::Bench {
            label: "400-layer anisotropic stack".into(),
            value: format!("{:.0} µs", per * 1e6),
            detail: "per ray, oblique incidence, Mansuripur solver, one thread".into(),
        },
    ]
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(|s| s.as_str()) {
        Some("validate") => {
            let mut rep = validation::run();
            pt_api::validation::extend(&mut rep);
            for cse in &rep.cases {
                println!("{:8} {} {}", cse.id, if cse.pass { "ok  " } else { "FAIL" }, cse.title);
            }
            let passed = rep.cases.iter().filter(|c| c.pass).count();
            println!("{passed}/{} cases pass", rep.cases.len());
            if let Some(p) = arg(&args, "--json") {
                std::fs::write(&p, serde_json::to_string_pretty(&rep).unwrap()).or_fail(&format!("write {p}"));
            }
            if let Some(p) = arg(&args, "--out") {
                let extra = std::fs::read_to_string("docs/report_appendix.html").unwrap_or_default();
                std::fs::write(&p, report::render(&rep, &bench(), &extra)).or_fail(&format!("write {p}"));
                println!("report written to {p}");
            }
            if !rep.all_pass() {
                std::process::exit(1);
            }
        }
        Some("trace") => {
            let path = args.get(1).filter(|a| !a.starts_with("--")).or_fail("system file");
            let mut sys: System = serde_json::from_str(&std::fs::read_to_string(path).or_fail(&format!("read {path}"))).or_fail(&format!("parse {path}"));
            sys.load_meshes().or_fail("load meshes");
            let v: Vec<f64> = arg(&args, "--ray").or_fail("--ray x,y,z,kx,ky,kz").split(',').map(|x| x.trim().parse().or_fail(&format!("--ray value '{}'", x.trim()))).collect();
            if v.len() != 6 {
                fail(format!("--ray needs six numbers x,y,z,kx,ky,kz (got {})", v.len()));
            }
            let wl = num_arg(&args, "--wl", 0.55);
            let ray = Ray::new(V3::new(v[0], v[1], v[2]), V3::new(v[3], v[4], v[5]), wl);
            println!("{}", serde_json::to_string_pretty(&sys.trace(&ray)).unwrap());
        }
        Some("coating") => {
            let path = args.get(1).filter(|a| !a.starts_with("--")).or_fail("coating file");
            let coat: Coating = serde_json::from_str(&std::fs::read_to_string(path).or_fail(&format!("read {path}"))).or_fail(&format!("parse {path}"));
            let f = |k: &str, d: f64| num_arg(&args, k, d);
            let (wl, aoi, n_in, n_out) = (f("--wl", 0.55), f("--aoi", 0.0), f("--n-in", 1.0), f("--n-out", 1.52));
            let a = aoi.to_radians();
            let res = coat.eval(c(n_in, 0.0), c(n_out, 0.0), wl, &V3::new(a.sin(), 0.0, a.cos()), None).or_fail("coating solve");
            println!("{} — {} layers, {:.1} nm total", coat.name, coat.layer_count(), coat.total_thickness_nm());
            println!("λ = {wl} µm, AOI = {aoi}°, n_in = {n_in}, n_out = {n_out}");
            println!("r (rows s,p out; cols s,p in) = {:.6}", res.r);
            println!("t = {:.6}", res.t);
            println!("Rs = {:.6}  Rp = {:.6}  Ts = {:.6}  Tp = {:.6}", res.rs(), res.rp(), res.ts(), res.tp());
        }
        Some("export-examples") => {
            let dir = args.get(1).map(|s| s.as_str()).unwrap_or("examples");
            std::fs::create_dir_all(dir).or_fail(&format!("create {dir}"));
            let ar = Coating::new("V-coat style 2-layer AR")
                .labeled("high index", Medium::Iso(Material::constant(2.1)), Thickness::Nm(18.0))
                .labeled("MgF2", Medium::Iso(Material::named("MgF2")), Thickness::Qwot { at_um: 0.60 });
            let sys = from_prescription("AR-coated N-BK7 singlet", Material::air(), &[
                Row::new(51.5, 4.0, Material::named("N-BK7"), 12.0).coating(ar.clone()).named("front"),
                Row::new(-51.5, 48.0, Material::air(), 12.0).coating(ar.clone()).named("back"),
                Row::new(f64::INFINITY, 0.0, Material::air(), f64::INFINITY).named("image"),
            ]);
            let w = |n: &str, v: String| std::fs::write(format!("{dir}/{n}"), v).or_fail(&format!("write {dir}/{n}"));
            w("singlet.json", serde_json::to_string_pretty(&sys).unwrap());
            w("ar_coating.json", serde_json::to_string_pretty(&ar).unwrap());
            w("reflective_polarizer.json", serde_json::to_string_pretty(&validation::reflective_polarizer()).unwrap());
            println!("wrote example files to {dir}/");
        }
        Some("report") => {
            // pt report request.json [--out report.html] [--title T]: a request exported from the workbench or Python
            let path = args.get(1).filter(|a| !a.starts_with("--")).or_fail("request file (JSON with prescription, wl, source…)");
            let mut req: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).or_fail(&format!("read {path}"))).or_fail(&format!("parse {path}"));
            if !req.is_object() {
                fail(format!("{path}: a request is a JSON object (prescription, wl, source, …)"));
            }
            // a workbench design file carries its engine request
            if req["format"] == "polartrace-design" {
                let name = req["design"]["name"].clone();
                req = req["request"].clone();
                if !req.is_object() {
                    fail(format!("{path}: this design was saved by an older workbench; open it there and save it again, or use File → Export"));
                }
                if req.get("design").is_none() {
                    req["design"] = name;
                }
            }
            req["cmd"] = serde_json::json!("report");
            if let Some(t) = arg(&args, "--title").or_else(|| req["design"].as_str().filter(|s| !s.is_empty()).map(|s| s.to_string())) {
                if req.get("title").is_none() || arg(&args, "--title").is_some() {
                    req["title"] = serde_json::json!(t);
                }
            }
            let out: serde_json::Value = serde_json::from_str(&pt_api::call(&req.to_string())).or_fail("engine output");
            if let Some(e) = out["error"].as_str() {
                eprintln!("error: {e}");
                std::process::exit(1);
            }
            let dest = arg(&args, "--out").unwrap_or_else(|| "report.html".into());
            std::fs::write(&dest, out["html"].as_str().unwrap_or("")).or_fail(&format!("write {dest}"));
            for (k, v) in out["errors"].as_object().into_iter().flatten() {
                eprintln!("section {k} not available: {}", v.as_str().unwrap_or(""));
            }
            println!("report written to {dest}");
        }
        Some("api") => {
            // One JSON request per line on stdin → one JSON response per line.
            use std::io::BufRead;
            for line in std::io::stdin().lock().lines() {
                let line = line.or_fail("read stdin");
                if !line.trim().is_empty() {
                    println!("{}", pt_api::call(&line));
                }
            }
        }
        Some("bench") => {
            for b in bench() {
                println!("{}: {} ({})", b.label, b.value, b.detail);
            }
        }
        _ => print!("{USAGE}"),
    }
}
