"""Tutorial 1: an achromatic doublet, from specification to a toleranced design.

f = 100 mm, f/5, ±1°, F-d-C. Start from first principles, review, search the glasses, coat, tolerance,
allocate tolerances by cost and write the design report. Run:  python t01_achromat.py
"""
import copy
import polartrace as pt

SCHOTT = lambda name: {"RiiDb": {"page": "specs/SCHOTT-optical/" + name}}
AR = pt.coating("MgF2 AR", [pt.layer(pt.catalog("MGF2"), qwot_um=0.55)])


def apply(p, result):
    """Copy an optimiser's variables (and chosen glasses) into a prescription."""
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


def um(mm):
    return round(mm * 1000, 2)


with pt.Engine() as eng:
    # Step 1: start from first principles (thin-lens achromat, then a local optimisation)
    d = eng.design_start(kind="achromat", efl=100, fno=5, field_deg=1.0)
    p, base = d["prescription"], dict(wl=d["wl"], source=d["source"], wavelengths=d["wavelengths"])
    print("Step 1  f = %.3f mm, RMS spot %s µm" % (d["first_order"]["efl"], [round(s["rms_um"], 1) for s in d["spots"]]))

    # Step 2: review it
    for f in eng.design_review(prescription=p, **base)["findings"]:
        print("Step 2  [%s] %s" % (f["severity"], f["title"]))

    # Step 3: glass substitution plus a global search
    V = [{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"},
         {"row": 2, "param": "curvature"}, {"row": 2, "param": "thickness"}]
    ops = {"spot_weight": 1, "efl": {"value": 100, "weight": 10}}
    cands = [{"name": n, "material": SCHOTT(n)} for n in
             ["N-BK7", "N-BAK4", "N-SK2", "N-PK52A", "N-K5", "N-F2", "N-SF5", "N-SF2", "N-KZFS4", "N-SF11"]]
    g = eng.global_optimize(prescription=p, variables=V, operands=ops,
                            glass={"rows": [0, 1], "candidates": cands, "passes": 2}, starts=8, seed=1, **base)
    for c in g["glass"]:
        print("Step 3  row %d, pass %d: %s" % (c["row"] + 1, c["pass"], ", ".join("%s %.2f" % (x["name"], x["merit"]) for x in c["ranked"][:4])))
    print("Step 3  merit %.2f -> %.2f, field-average RMS %.2f µm" % (g["merit_initial"], g["merit"], g["now"]["rms_um"]))
    p = apply(p, g)

    # Step 4: coat the air-glass faces and re-analyse
    p["rows"][0]["coating"] = AR
    p["rows"][2]["coating"] = AR
    s = eng.spots(prescription=p, **base)
    print("Step 4  RMS spot %s µm, Airy radius %.2f µm" % ([um(f["rms"]) for f in s["fields"]], um(s["fields"][0]["airy"])))
    m = eng.mtf(prescription=p, field_index=len(s["fields"]) - 1, **base)
    for target in (50, 100):
        i = min(range(len(m["nu"])), key=lambda k: abs(m["nu"][k] - target))
        print("Step 4  MTF at 1° and %d lp/mm: T %.2f, S %.2f" % (target, m["tangential"][i], m["sagittal"][i]))
    gh = eng.ghosts(prescription=p, wl=base["wl"], beam_radius=10, n=5, threshold=1e-7)
    worst = max((x for x in gh["paths"] if not x["nominal"]), key=lambda x: x["power"])
    print("Step 4  worst two-bounce ghost (%s) carries %.1e; all ghosts %.1e" % (worst["sig"], worst["power"], gh["ghost_power"]))

    # Step 5: tolerance it
    tol = dict(radius_frac=0.005, thickness_mm=0.1, decenter_mm=0.05, tilt_deg=0.05, index=0.001)
    r = eng.tolerance(prescription=p, tolerances=tol, monte_carlo={"trials": 500, "seed": 7}, n=9, **base)
    print("Step 5  nominal %.2f µm, RSS +%.2f µm" % (r["nominal"], r["rss"]))
    for q in r["perturbations"][:4]:
        print("Step 5    row %d %-10s worse by %.2f µm" % (q["row"] + 1, q["kind"], q["worst"]))
    mc = r["monte_carlo"]
    print("Step 5  Monte Carlo: median %.2f, p90 %.2f, max %.2f µm" % (mc["p50"], mc["p90"], mc["max"]))

    # Step 6: allocate tolerances by cost for a +0.5 µm budget
    c = eng.tolerance_cost(prescription=p, tolerances=tol, budget=0.5, monte_carlo={"trials": 500, "seed": 7}, n=9, **base)
    print("Step 6  cost %.1f -> %.1f units, yield %.0f %%" % (c["cost_nominal"], c["cost"], 100 * c["yield"]))

    # Step 7: document
    pt.report(eng, dict(prescription=p, **base), "doublet.html")
    print("Step 7  wrote doublet.html")
