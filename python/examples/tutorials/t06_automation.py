"""Tutorial 6: automation: a design file, a batch study in one round trip, checks for a test suite, a report.

The workbench's File → Export for Python/CLI writes a design as a JSON request; this script writes the same
file itself (the Tutorial 1 doublet) so it runs anywhere. It then tries every SCHOTT N-SF flint in the
doublet with a short optimisation each, sent as one batch, checks the winner against requirements and
writes the HTML report.  Run:  python t06_automation.py
"""
import json
import polartrace as pt

SCHOTT = lambda name: {"RiiDb": {"page": "specs/SCHOTT-optical/" + name}}

# What File → Export for Python/CLI writes: the prescription with the source and wavelengths
design = {"format": "polartrace-request", "design": "Tutorial 1 doublet", "wl": 0.5875618, "wavelengths": [0.4861327, 0.5875618, 0.6562725],
          "source": pt.collimated(10.0, fields=[(0, 0), (0, 0.7), (0, 1.0)], n=7),
          "prescription": pt.prescription([pt.row(61.23, 3.80, SCHOTT("N-BK7"), 10.7), pt.row(-45.11, 1.00, SCHOTT("N-SF5"), 10.7),
                                           pt.row(-132.79, 97.54, pt.AIR, 10.7), pt.row(None, 0.0, pt.AIR)], name="Tutorial 1 doublet")}
json.dump(design, open("doublet.json", "w"), indent=1)

req = pt.load_request("doublet.json")  # the fields a request needs: prescription, wl, wavelengths, source
V = [{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"}, {"row": 2, "param": "curvature"}, {"row": 2, "param": "thickness"}]
ops = {"spot_weight": 1, "efl": {"value": 100, "weight": 10}}

with pt.Engine() as eng:
    print("Engine  %s" % eng.call({"cmd": "version"})["engine"])

    # A batch study: one optimisation per flint, all sent in one round trip
    flints = [x for x in eng.rii_catalog(shelf="specs", query="SCHOTT N-SF", limit=200)["pages"]
              if x["has_n"] and x["page"].startswith("specs/SCHOTT-optical/N-SF")]
    jobs = []
    for f in flints:
        q = dict(req, cmd="optimize", variables=V, operands=ops, max_iter=30)
        q["prescription"] = dict(req["prescription"], rows=[dict(r) for r in req["prescription"]["rows"]])
        q["prescription"]["rows"][1]["material"] = {"RiiDb": {"page": f["page"]}}
        jobs.append(q)
    results = sorted(zip(flints, eng.call_many(jobs)), key=lambda fr: fr[1]["now"]["rms_um"])
    print("Batch   %d flints optimised; best five:" % len(results))
    for f, r in results[:5]:
        print("          %-10s RMS %5.2f µm  EFL %.3f mm" % (f["name"], r["now"]["rms_um"], r["now"]["efl"]))

    # Checks for a test suite: the Specs tab's metrics and requirements
    best_f, best = results[0]
    p = dict(req["prescription"], rows=[dict(r) for r in req["prescription"]["rows"]])
    p["rows"][1]["material"] = {"RiiDb": {"page": best_f["page"]}}
    for v in best["variables"]:
        r = p["rows"][v["row"]]
        if v["param"] == "curvature":
            r["radius"] = 1 / v["value"]
        else:
            r[v["param"]] = v["value"]
    base = {k: req[k] for k in ("wl", "wavelengths", "source")}
    m = eng.metrics(prescription=p, requirements=[{"metric": "efl_mm", "min": 99.5, "max": 100.5},
                                                   {"metric": "rms_spot_um", "op": "<", "value": 3.0},
                                                   {"metric": "max_rms_spot_um", "op": "<", "value": 5.0},
                                                   {"metric": "f_number", "op": "<=", "value": 5.1}], **base)
    for c in m["requirements"]:
        print("Check   %-16s %-14s %9.4f  margin %+.4f  %s" % (c["metric"], c["target"], c["value"], c["margin"], "pass" if c["pass"] else "FAIL"))
    assert m["failed"] == 0, "a requirement failed"

    # The same HTML design report as the app's File → Design report
    pt.report(eng, dict(prescription=p, **base), "doublet_" + best_f["name"] + ".html")
    print("Report  wrote doublet_%s.html" % best_f["name"])
