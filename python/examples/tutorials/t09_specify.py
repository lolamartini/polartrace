"""Tutorial 9: specify, stress-test and hand over a design.

The workbench's Examples -> Coated doublet as a request (image distance at the paraxial focus), its
requirements, a refocus and a comparison with the saved version, a thermal sweep over three mounts with mount
stress, the laser ghosts, and the polarization tools of section 9.6. The pin board, comments and sharing
(9.5, 9.7) live in the app.  Run:  python t09_specify.py
"""
import polartrace as pt

AR = [pt.layer(pt.catalog("MGF2"), qwot_um=0.55), pt.layer(pt.constant(2.10), nm=131), pt.layer(pt.constant(1.63), qwot_um=0.55)]
doublet = pt.prescription([
    pt.row(61.47, 6.0, pt.catalog("N-BK7"), 12.7, name="Crown front", coating=pt.coating("AR quarter-half-quarter", AR)),
    pt.row(-44.64, 2.5, pt.catalog("N-SF11"), 12.7, name="Cemented"),
    pt.row(-129.94, 114.3626, pt.AIR, 12.7, name="Flint back", coating=pt.coating("AR quarter-half-quarter", AR[::-1])),
    pt.row(None, 0.0, pt.AIR, 5.0, name="Image")], name="Coated doublet")
base = {"wl": 0.5876, "source": pt.collimated(11, fields=[(0, 0)], pattern="fan_y", n=7, aim="first")}


def check(eng, p, reqs):
    m = eng.metrics(prescription=p, requirements=reqs, wavefront=True, **base)
    return m, "%d/%d" % (m["passed"], len(m["requirements"]))


with pt.Engine() as eng:
    # 9.1 Requirements: the ones "Start from the current design" writes, then the real specification
    m0 = eng.metrics(prescription=doublet, requirements=[], wavefront=True, **base)["metrics"]
    r3 = lambda x: float("%.3g" % x)
    reqs = [{"metric": "efl_mm", "op": "range", "min": r3(m0["efl_mm"] * 0.99), "max": r3(m0["efl_mm"] * 1.01)},
            {"metric": "max_rms_spot_um", "op": "<=", "value": r3(m0["max_rms_spot_um"] * 1.1)},
            {"metric": "total_track_mm", "op": "<=", "value": r3(m0["total_track_mm"] * 1.05)}]
    if m0["distortion_pct"] is not None:  # an on-axis design has no distortion to seed
        reqs.append({"metric": "distortion_pct", "op": "=", "value": 0, "tol": r3(max(0.1, abs(m0["distortion_pct"]) * 1.2))})
    print("9.1     seeded %d requirements from the current design" % len(reqs))
    reqs[1]["value"] = 40
    reqs += [{"metric": "rms_spot_refocused_um", "op": "<=", "value": 40}, {"metric": "strehl", "op": ">=", "value": 0.8}]
    m, score = check(eng, doublet, reqs)
    print("        Specs %s" % score)
    for c in m["requirements"]:
        print("        %-22s %-16s %9.4f  margin %+9.4f  %s" % (c["metric"], c["target"], c["value"], c["margin"], "pass" if c["pass"] else "FAIL"))

    # 9.2 Refocus (Optimize -> Image distance) and compare with the saved version
    saved = doublet
    opt = eng.optimize(prescription=doublet, variables=[{"row": 2, "param": "thickness"}], max_iter=30, **base)
    p = dict(doublet, rows=[dict(r) for r in doublet["rows"]])
    p["rows"][2]["thickness"] = opt["variables"][0]["value"]
    m1, score = check(eng, p, reqs)
    print("9.2     image distance %.4f -> %.4f mm; best-focus shift %.2f -> %.3f mm; worst RMS spot %.1f -> %.1f µm; Specs %s"
          % (saved["rows"][2]["thickness"], p["rows"][2]["thickness"], m0["best_focus_shift_mm"], m1["metrics"]["best_focus_shift_mm"],
             m0["max_rms_spot_um"], m1["metrics"]["max_rms_spot_um"], score))
    for k in ("max_rms_spot_um", "strehl", "wavefront_rms_waves", "total_track_mm"):
        a, b = m0[k], m1["metrics"][k]
        print("        %-22s %10.4f -> %10.4f  (%+.1f %%)" % (k, a, b, 100 * (b - a) / a))
    doublet = p

    # 9.3 Over temperature: three mounts, then mount stress on surface 1
    sweep = dict(base, prescription=doublet, from_c=-20, to_c=60, steps=8, reference_c=20, pupil_n=9)
    for name, cte in (("Aluminium", 23.6), ("Titanium", 8.6), ("Stainless steel", 17.3)):
        s = eng.thermal_sweep(sweep, mount_cte=cte * 1e-6)["summary"]
        print("9.3     %-16s focus %+.2f µm/K, %.1f µm over the range, depth of focus ±%.1f µm, athermal: %s"
              % (name, s["focus_um_per_k"], 1000 * s["max_focus_shift_mm"], 1000 * s["depth_of_focus_mm"], "yes" if s["athermal"] else "no"))
    t = eng.thermal_sweep(sweep, mount_cte=23.6e-6, mount_stress=[{"row": 0, "nm_per_cm_per_k": 0.2}])
    print("        mount stress 0.2 nm/cm per K on surface 1: peak retardance "
          + ", ".join("%.3g° at %g °C" % (q["retardance_max_deg"], q["temperature_c"]) for q in t["rows"][::3]))

    # 9.4 Laser ghosts: 1064 nm, 1 mm beam, M² 1, 10 mJ pulses, threshold 10 J/cm²
    g = eng.ghost_focus(prescription=doublet, wl=1.064, beam={"radius_mm": 1, "m2": 1, "waist_z": 0}, laser={"energy_j": 0.010, "lidt": 10})
    for q in sorted(g["ghosts"], key=lambda q: q["damage_margin"]):
        f = q["focus"]
        print("9.4     %-26s margin %8.3g×  focus %.1f mm from surface %d in %s, waist %.1f µm%s"
              % (q["label"], q["damage_margin"], f["distance_mm"], f["surface"] + 1, f["medium"], 1000 * q["min_radius_mm"], "  (inside glass)" if f["inside_glass"] else ""))

    # 9.6 Polarization tools
    lc = eng.lc_cell(preset="TN", cell={}, voltages=[0, 1, 2, 3, 4, 5], wl=0.5876)
    print("9.6     TN cell: Fréedericksz threshold %.2f V; T(V) " % lc["thresholds_v"]["twist_cell"]
          + ", ".join("%.3f" % v["transmittance"] for v in lc["vt"]))
    pm = eng.polarimeter(type="rotating_retarder", n=4, retardance_deg=132, optimize=True, starts=4)["design"]
    print("        rotating-retarder polarimeter, 4 measurements: condition number %.4f (√3 = %.4f) at %.1f°"
          % (pm["condition_number"], 3 ** 0.5, pm["retardance_deg"]))
    truth = {"retardance1_deg": 132 - 3.6, "retardance2_deg": 132 + 2.1, "offset1_deg": 1.3, "offset2_deg": -0.7, "analyzer_deg": 0.4}
    samples = [{"sample": "air"}, {"sample": {"polarizer_deg": 0}}, {"sample": {"polarizer_deg": 45}}, {"sample": {"retarder": {"retardance_deg": 90, "axis_deg": 30}}}]
    sim = eng.polarimeter(mode="simulate", type="drr", n=36, system=truth, samples=samples, noise=0.001, seed=8)
    cal = eng.polarimeter(mode="calibrate", type="drr", n=36, data=sim["data"], system={"retardance1_deg": 132, "retardance2_deg": 132})
    for q in cal["parameters"]:
        if q["name"] in truth:
            print("        calibration %-16s true %8.3f  fitted %8.3f ± %.3f" % (q["name"], truth[q["name"]], q["value"], q["sigma"]))
    fb = eng.form_birefringence(ridge=pt.catalog("N-BK7"), groove=pt.constant(1.0), fill=0.5, period_um=0.2, depth_um=1.0, model="rytov",
                                wavelengths=[0.4, 0.55, 0.7, 1.0], wl=0.5876)
    print("        N-BK7 grating, 200 nm period, fill 0.5: Δn %.4f at 587.6 nm; quarter-wave depth %.3f µm, half-wave %.3f µm"
          % (fb["delta_n_at_wl"], fb["quarter_wave_depth_um"], fb["half_wave_depth_um"]))

    # 9.7 What a notebook cell would print, and the design report with the requirements
    pt.report(eng, dict(base, prescription=doublet, requirements=reqs), "coated_doublet.html")
    print("9.7     wrote coated_doublet.html")
