"""Tutorial 3: a polarization-critical path, a 45° silver fold that must keep linear polarization.

Measure the fold's retardance, design protective layers for zero retardance over 450-650 nm, put a tunable
overcoat in the system and optimise polarization directly, then tolerance the retardance.
Run:  python t03_polarization_path.py
"""
import polartrace as pt

db = lambda page: {"RiiDb": {"page": page}}
L = lambda m, nm: {"Layer": {"medium": {"Iso": m}, "thickness": {"Nm": nm}, "label": ""}}
ag, sio2, ta2o5 = db("main/Ag/Johnson"), db("main/SiO2/Malitson"), db("main/Ta2O5/Bright-amorphous")
air, bk7 = pt.catalog("AIR"), pt.catalog("N-BK7")


def retardance_r(scan):
    """arg r_p − arg r_s + 180°, wrapped to ±180° (the coating designer's retardance on reflection)."""
    return [((p - q + 180) + 180) % 360 - 180 for p, q in zip(scan["phase_rp"], scan["phase_rs"])]


def span(xs):
    return "%+.1f…%+.1f°" % (min(xs), max(xs))


with pt.Engine() as eng:
    # Step 1: measure the problem: SiO2 100 nm over Ag 200 nm on N-BK7, at 45°
    bare = {"name": "Protected Ag", "items": [L(sio2, 100), L(ag, 200)]}
    s = eng.coating_scan(coating=bare, n_in=air, n_out=bk7, scan="wavelength", steps=11, aoi_deg=45, **{"from": 0.45, "to": 0.65})
    print("Step 1  retardance on reflection, 450-650 nm: %s" % span(retardance_r(s)))

    # Step 2: add Ta2O5 under the SiO2 and tune both for zero retardance, R >= 0.98
    stack = {"name": "Ag + SiO2/Ta2O5", "items": [L(sio2, 100), L(ta2o5, 60), L(ag, 200)]}
    o = eng.coating_optimize(coating=stack, n_in=air, n_out=bk7, variables=[{"layer": 0}, {"layer": 1}],
                             targets=[{"quantity": "retardance_r", "wl": [0.45, 0.65], "aoi_deg": 45, "value": 0, "points": 11},
                                      {"quantity": "R", "wl": [0.45, 0.65], "aoi_deg": 45, "value": 0.98, "kind": "min", "weight": 0.3}],
                             max_iter=200)
    nm = [it["Layer"]["thickness"]["Nm"] for it in o["coating"]["items"][:2]]
    print("Step 2  %d iterations: SiO2 %.1f nm over Ta2O5 %.1f nm" % (o["iterations"], nm[0], nm[1]))
    s1 = eng.coating_scan(coating=stack, n_in=air, n_out=bk7, scan="wavelength", steps=11, aoi_deg=45, **{"from": 0.45, "to": 0.65})
    s2 = eng.coating_scan(coating=o["coating"], n_in=air, n_out=bk7, scan="wavelength", steps=11, aoi_deg=45, **{"from": 0.45, "to": 0.65})
    R = [(a + b) / 2 for a, b in zip(s2["rs"], s2["rp"])]
    print("Step 2  retardance was %s with 60 nm of Ta2O5, now %s; reflectance %.3f-%.3f" % (span(retardance_r(s1)), span(retardance_r(s2)), min(R), max(R)))

    # Step 3: in the system: a silver fold with a tunable two-layer overcoat, five fields, light linear at 45°
    over = {"name": "Protected silver (tunable)", "items": [L(pt.constant(2.35), 120), L(pt.constant(1.46), 60), L(pt.constant(0.13, 3.3), 150)]}
    p = pt.prescription([
        pt.row(None, -50, pt.constant(0.13, 3.3), None, mirror=True, tilt=[45, 0, 0], follow="Fold", coating=over,
               aperture={"Rectangular": {"half_x": 20, "half_y": 30}}),
        pt.row(None, 0, pt.AIR, 20)], name="Silver fold")
    base = dict(wl=0.633, wavelengths=[0.633], polarization=pt.linear(45),
                source=pt.collimated(10, fields=[(0, 0), (0, 3), (3, 0), (0, -3), (-3, 0)], pattern="cross", n=5))
    V = [{"row": 0, "param": "layer_nm", "layer": 0, "min": 0}, {"row": 0, "param": "layer_nm", "layer": 1, "min": 0}]
    r = eng.optimize(prescription=p, variables=V, operands={"spot_weight": 0, "retardance": {"value": 0, "weight": 1}},
                     ignore_apertures=True, max_iter=30, **base)
    print("Step 3  RMS retardance over the beam %.1f° -> %.2f°; crossed-polarization leak %.4f -> %.6f" % (
        r["start"]["ret_rms_deg"], r["now"]["ret_rms_deg"], r["start"]["leak_mean"], r["now"]["leak_mean"]))
    print("Step 3  overcoat: %.1f nm (n 2.35) and %.1f nm (n 1.46)" % tuple(v["value"] for v in r["variables"]))
    for v in r["variables"]:
        over["items"][v["layer"]]["Layer"]["thickness"]["Nm"] = v["value"]

    # Step 4: tolerance the polarization: 2 % layer-thickness errors, Monte Carlo on the RMS retardance
    t = eng.tolerance(prescription=p, tolerances={"coating_frac": 0.02}, criterion="retardance_rms_deg",
                      monte_carlo={"trials": 200, "seed": 4}, n=5, **base)
    mc = t["monte_carlo"]
    print("Step 4  nominal %.2f°; Monte Carlo median %.2f°, p90 %.2f°, max %.2f°" % (t["nominal"], mc["p50"], mc["p90"], mc["max"]))
