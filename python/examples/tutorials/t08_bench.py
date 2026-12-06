"""Tutorial 8: from the solver to the bench: tolerance a waveplate pair, then read, check and fit measured Mueller data.

Steps 1-3 tolerance the Q -> H solution of Tutorial 7 (H -> azimuth 30 deg, ellipticity 10 deg), tighten one
mount, and re-clock the last plate on the bench. Steps 4-7 write the three example data sets of the
workbench to files (simulated polarimeter exports), read them back, check them for physical realizability
and fit a retardation film and a waveplate to them.  Run:  python t08_bench.py
"""
import polartrace as pt

RAW = """# Raw Mueller matrices, one block per measurement
# (the second has a calibration gain error and is not physical)
Wavelength: 633 nm
1.0000 0.0021 -0.0013 0.0008
0.0019 0.5012 0.8649 -0.0102
-0.0011 0.8653 -0.5009 0.0117
0.0006 0.0098 -0.0121 -0.9995

Wavelength: 633 nm
1.0000 0.0010 0.0004 -0.0006
0.0012 1.0370 0.0021 0.0009
0.0003 -0.0018 1.0352 0.0026
-0.0004 0.0011 -0.0024 1.0361

Wavelength: 633 nm
1.0000 0.6530 0.0012 0.0004
0.6528 0.9991 0.0008 -0.0011
0.0010 0.0007 0.7562 0.0021
-0.0002 0.0013 -0.0019 0.7570
"""


def plate(ret, axis):
    return {"type": "linear", "retardance_deg": ret, "axis_deg": axis}


def tol_line(label, r):
    e = r["error_deg"]
    extra = ""
    if r.get("adjust"):
        extra = "  largest correction %.1f°" % r["adjust"][0]["max_move_deg"]
    print("%-34s yield %5.1f %%  RMS %.2f°  95 %% within %.2f°%s" % (label, 100 * r["yield"], e["rms"], e["p95"], extra))


def params(fit):
    return ", ".join("%s = %.3f ± %.3f %s" % (p["name"], p["value"], p["sigma"], p["unit"]) for p in fit["parameters"] if p["fitted"])


with pt.Engine() as eng:
    # Step 1: tolerance the waveplate pair (axis σ 0.5°, retardance σ 1 %, 2000 trials, spec 1°)
    task = {"mode": "tolerance", "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10},
            "axis_tol_deg": 0.5, "retardance_tol_pct": 1, "distribution": "normal", "trials": 2000, "spec_deg": 1, "seed": 1}
    qh = [plate(90, 100), plate(180, 20)]
    r = eng.pol_synth(dict(task, sequence=qh))
    tol_line("Step 1  QWP 100° -> HWP 20°", r)
    print("        first-order estimate %.2f°" % r["linear_rms_deg"])

    # Step 2: the budget, then a better mount on the half-wave plate only
    for b in r["budget"]:
        print("        %s %-11s share %4.1f %%  sensitivity %.2f°/%s" % (["QWP", "HWP"][b["element"]], b["parameter"], 100 * b["share"], b["sensitivity"], b["unit"]))
    tol_line("Step 2  HWP axis σ 0.2°", eng.pol_synth(dict(task, sequence=qh, tolerances=[None, {"axis_deg": 0.2}])))

    # Step 3: re-clock the last plate after the errors, as on the bench; then the other order
    tol_line("Step 3  re-align the HWP", eng.pol_synth(dict(task, sequence=qh, adjust=[1])))
    sol = eng.pol_synth({"mode": "connect", "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10},
                         "templates": [["HWP", "QWP"]]})["templates"][0]["solutions"][0]
    hq = [plate(e["retardance_deg"], e["axis_deg"]) for e in sol["elements"]]
    print("        other order: HWP @ %.2f° -> QWP @ %.2f°" % (hq[0]["axis_deg"], hq[1]["axis_deg"]))
    tol_line("        HWP -> QWP as assembled", eng.pol_synth(dict(task, sequence=hq)))
    tol_line("        HWP -> QWP, QWP re-aligned", eng.pol_synth(dict(task, sequence=hq, adjust=[1])))

    # Step 4: the example data sets, written as files the way an instrument would export them
    film = {"type": "film", "mean_index": 1.52, "thickness_um": 80}
    tilts = [{"wavelength_nm": 550, "aoi_deg": -60 + 5 * k, "plane_deg": 90} for k in range(25)]
    spectrum = [{"wavelength_nm": 400 + 10 * k} for k in range(41)]
    qwp = {"type": "sequence", "sequence": [{"type": "linear", "retardance_deg": "free", "axis_deg": "free"}], "wl_nm": 633}
    open("film_tilt_scan.csv", "w").write(eng.mueller_data(mode="simulate", model=film, parameters=[137.5, 95, 12], points=tilts,
                                                           noise=0.0015, seed=21, format="csv", title="Retardation film, tilt scan")["text"])
    open("qwp_spectral.csv", "w").write(eng.mueller_data(mode="simulate", model=qwp, parameters=[88.6, 2.5], points=spectrum,
                                                         noise=0.001, seed=5, format="csv", title="Quarter-wave plate, spectral scan")["text"])
    open("three_matrices.txt", "w").write(RAW)
    cols = eng.mueller_data(mode="parse", text=open("film_tilt_scan.csv").read())["import"]["columns"]
    print("Step 4  film_tilt_scan.csv columns: " + ", ".join("%s -> %s" % (c["column"], c["as"]) for c in cols[:3]) + ", …")

    # Step 5: check the matrices before trusting them (Cloude's criterion, Lu-Chipman decomposition)
    p = eng.mueller_data(mode="parse", text=open("three_matrices.txt").read())
    print("Step 5  physical %d / %d, worst negativity %.4f" % (p["physical"], p["n_points"], p["worst_negativity"]))
    for k, q in enumerate(p["points"]):
        a = q["analysis"]
        print("        matrix %d: %-12s retardance %6.1f°  diattenuation %.3f  depolarization index %.3f"
              % (k + 1, "physical" if a["physical"] else "NOT physical", a["retardance_deg"], a["diattenuation"], a["depolarization_index"]))

    # Step 6: fit a retardation film (R0, Rth, slow axis) to the tilt scan, then without Rth
    scan = open("film_tilt_scan.csv").read()
    f = eng.mueller_data(mode="fit", text=scan, model=dict(film, free=["R0_nm", "Rth_nm", "slow_axis_deg"]), elements="all")
    print("Step 6  %s" % params(f))
    print("        residual RMS %.5f over %d elements" % (f["rms_residual"], f["n_residuals"]))
    c = f["curve"]
    ret = {x: a["linear_retardance_nm"] for x, a in zip(c["x"], c["analysis"])}
    print("        linear retardance %.1f nm at normal incidence, %.1f nm at 60°" % (ret[0.0], ret[60.0]))
    f0 = eng.mueller_data(mode="fit", text=scan, model=dict(film, free=["R0_nm", "slow_axis_deg"]), elements="all")
    print("        without Rth: residual RMS %.3f (%.0f×), R0_nm = %.1f" % (f0["rms_residual"], f0["rms_residual"] / f["rms_residual"], f0["parameters"][0]["value"]))

    # Step 7: fit one free retarder with zero-order dispersion, quoted at 550 nm, to the spectral scan
    w = eng.mueller_data(mode="fit", text=open("qwp_spectral.csv").read(), elements="all",
                         model={"type": "sequence", "sequence": [{"type": "linear", "retardance_deg": "free", "axis_deg": "free"}],
                                "dispersion": "zero_order", "wl_nm": 550})
    print("Step 7  %s" % params(w))
    print("        retardance at 633 nm %.2f°" % (w["parameters"][0]["value"] * 550 / 633))
