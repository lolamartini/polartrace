"""Tutorial 2: a wide-field camera lens (Cooke triplet), f = 50 mm, f/4, ±20°.

Start and diagnose, optimise the shape and then the glasses, tolerance with compensators (a 10 µm shim kit
on the L2-L3 space plus refocus), and allocate tolerances by cost. Run:  python t02_triplet.py  (under a minute)
"""
import copy
import polartrace as pt

SCHOTT = lambda name: {"RiiDb": {"page": "specs/SCHOTT-optical/" + name}}


def apply(p, result):
    p = copy.deepcopy(p)
    for v in result["variables"]:
        r = p["rows"][v["row"]]
        if v["param"] == "curvature":
            r["radius"] = 1 / v["value"] if v["value"] else None
        else:
            r[v["param"]] = v["value"]
    for c in result.get("glass", []):
        if c.get("kept") and c["ranked"]:
            p["rows"][c["row"]]["material"] = SCHOTT(c["ranked"][0]["name"])
    return p


def mtf50(eng, p, field, base):
    m = eng.mtf(prescription=p, field_index=field, **base)
    i = min(range(len(m["nu"])), key=lambda k: abs(m["nu"][k] - 50))
    return m["tangential"][i], m["sagittal"][i]


with pt.Engine() as eng:
    # Step 1: start and diagnose
    d = eng.design_start(kind="triplet", efl=50, fno=4, field_deg=20)
    p, base = d["prescription"], dict(wl=d["wl"], source=d["source"], wavelengths=d["wavelengths"])
    print("Step 1  f = %.2f mm, RMS %s µm, MTF50 at the edge T %.2f / S %.2f" % (
        d["first_order"]["efl"], [round(s["rms_um"], 1) for s in d["spots"]], *mtf50(eng, p, 2, base)))
    for f in eng.design_review(prescription=p, **base)["findings"][:4]:
        print("Step 1  [%s] %s" % (f["severity"], f["title"]))

    # Step 2a: optimise the shape (six curvatures, two air spaces, the image distance), track at most 65 mm
    V = [{"row": i, "param": "curvature"} for i in range(6)] + [
        {"row": 1, "param": "thickness", "min": 1}, {"row": 3, "param": "thickness", "min": 1},
        {"row": 5, "param": "thickness"}]
    ops = {"spot_weight": 1, "efl": {"value": 50, "weight": 10}, "track_max": {"value": 65, "weight": 10}}
    g = eng.global_optimize(prescription=p, variables=V, operands=ops, starts=12, seed=3, max_iter=40, **base)
    q = apply(p, g)
    print("Step 2  shape: merit %.1f -> %.1f, RMS %s µm" % (g["merit_initial"], g["merit"],
          [round(f["rms"] * 1000, 1) for f in eng.spots(prescription=q, **base)["fields"]]))

    # Step 2b: then the glasses: lanthanum crowns and flints on the three elements
    crowns = [{"name": n, "material": SCHOTT(n)} for n in ["N-SK16", "N-LAK9", "N-LAK22", "N-SK4", "N-LAF2", "N-LAK12"]]
    flints = [{"name": n, "material": SCHOTT(n)} for n in ["N-F2", "N-SF2", "N-SF5", "N-SF4", "N-SF8"]]
    g = eng.global_optimize(prescription=q, variables=V, operands=ops,
                            glass={"rows": [0, 2, 4], "candidates": crowns + flints, "passes": 1}, starts=6, seed=3, max_iter=40, **base)
    q = apply(q, g)
    print("Step 2  glasses: %s, merit %.1f -> %.1f" % (", ".join("row %d %s" % (c["row"] + 1, c["ranked"][0]["name"]) for c in g["glass"]), g["merit_initial"], g["merit"]))
    s = eng.spots(prescription=q, **base)
    print("Step 2  RMS %s µm, distortion %.2f %%, track %.1f mm" % ([round(f["rms"] * 1000, 1) for f in s["fields"]],
          eng.seidel(prescription=q, **base)["distortion_percent"], g["now"]["track"]))

    # Step 3: tolerance with the right compensators
    tol = dict(radius_frac=0.003, thickness_mm=0.05, decenter_mm=0.02, tilt_deg=0.02, index=0.0005)
    C = [{"row": 3, "param": "thickness", "step": 0.01}, {"row": 5, "param": "thickness"}]
    r = eng.tolerance(prescription=q, tolerances=tol, compensators=C, compensator="none",
                      monte_carlo={"trials": 300, "seed": 11}, n=7, **base)
    mc = r["monte_carlo"]
    print("Step 3  nominal %.1f µm; Monte Carlo median %.1f, p90 %.1f, p98 %.1f µm" % (r["nominal"], mc["p50"], mc["p90"], mc["p98"]))
    for x in r["perturbations"][:3]:
        print("Step 3    row %d %-10s worse by %.2f µm" % (x["row"] + 1, x["kind"], x["worst"]))

    # Step 4: allocate by cost at three budgets, and check the yield
    for budget in (2.0, 1.0, 0.75):
        c = eng.tolerance_cost(prescription=q, tolerances=tol, budget=budget, monte_carlo={"trials": 300, "seed": 11}, n=7,
                               compensators=C, compensator="none", **base)
        print("Step 4  budget %.2f µm: cost %.0f -> %.0f units, Monte Carlo yield %.0f %%" % (budget, c["cost_nominal"], c["cost"], 100 * c["yield"]))
