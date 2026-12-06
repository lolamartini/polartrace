# Tutorial 2: a wide-field camera lens (Cooke triplet)

**Specification.**

| Parameter | Requirement |
| --- | --- |
| Focal length | 50 mm |
| Aperture | f/4 |
| Field | ±20° (fields at 0, 14°, 20°) |
| Spectrum | visible |
| Track | ≤ 65 mm |
| Image quality | MTF at 50 lp/mm for the sensor; distortion under 1 % |
| Tolerancing | compensators, then a cost-aware allocation |

## Step 1: start and diagnose

```python
d = eng.design_start(kind="triplet", efl=50, fno=4, field_deg=20)
```

The assistant scales the classic SK16/F2 triplet with the stop at the negative element. The design starts at f = 50.23 mm, with RMS spots of 11.5 / 20.7 / 22.2 µm against Airy radii of about 2.4 µm. MTF at 50 lp/mm is only 0.01 T / 0.14 S at the edge.

Assistant → Review names the causes:

- **Petzval field curvature:** 0.174 mm transverse (61× Airy). The Petzval surface sags −1.40 mm at the field edge, against a depth of focus of ±0.019 mm.
- **Astigmatism:** 0.103 mm (36× Airy), largest at row 3.
- **Reflections:** six uncoated faces losing 29 %.

Analysis → Field curves shows the T and S foci separating with field; Analysis → Seidel shows the contribution of each surface. The field aberrations, not spherical aberration, set the image quality. The cure is (a) bending and spacing and (b) higher-index positive glasses, which lower the Petzval sum.

## Step 2: optimise the shape, then the glasses

First optimise the shape:

- **Variables:** all six curvatures, the two air spaces (min 1 mm) and the back distance.
- **Operands:** EFL 50 (weight 10) and track ≤ 65 mm (weight 10).

```python
V = [{"row": i, "param": "curvature"} for i in range(6)] + [
     {"row": 1, "param": "thickness", "min": 1}, {"row": 3, "param": "thickness", "min": 1},
     {"row": 5, "param": "thickness"}]
ops = {"spot_weight": 1, "efl": {"value": 50, "weight": 10}, "track_max": {"value": 65, "weight": 10}}
g = eng.global_optimize(prescription=p, variables=V, operands=ops, starts=12, seed=3, max_iter=40, **base)
```

This takes 5.3 s and gives RMS 11.1 / 17.0 / 17.4 µm. That is better, but the edge is still about 7× the Airy radius.

Next, add glass substitution on the three elements. The candidates are lanthanum crowns (N-LAK9, N-LAK12, N-LAK22, N-LAF2, N-SK4, N-SK16) and flints (N-F2, N-SF2, N-SF4, N-SF5, N-SF8):

```python
g = eng.global_optimize(prescription=q, variables=V, operands=ops,
        glass={"rows": [0, 2, 4], "candidates": crowns + flints, "passes": 1}, starts=6, seed=3, max_iter=40, **base)
```

The search takes 16 s. It replaces both crowns with N-LAK9 (n\_d ≈ 1.69) and keeps N-F2 for the flint; the merit falls from 238 to 82.

| Field | RMS spot | MTF at 50 lp/mm (T / S) |
| --- | --- | --- |
| 0° | 7.0 µm | 0.33 / 0.33 |
| 14° | 9.4 µm | 0.25 / 0.25 |
| 20° | 10.5 µm | 0.28 / 0.14 |

Distortion is −0.64 %, and the track is 55.7 mm. The higher-index crowns did what the Petzval diagnosis predicted. Save a version named "LAK9 crowns".

**Checking on a sensor:** Analysis → Image simulation (field mode) shows bars and a Siemens star across the field, with distortion and lateral colour included. Then send the image to the Sensor analysis with your camera's pixel pitch, QE and noise to see the contrast after sampling.

## Step 3: tolerance with the right compensators

The tolerances are ±0.3 % radius, ±0.05 mm thickness, ±0.02 mm decentre, ±0.02° tilt and ±0.0005 index, with 300 trials and seed 11. Three compensator setups were compared:

| Compensators | p50 | p90 | p98 |
| --- | --- | --- | --- |
| Focus only (default) | 10.9 µm | 13.4 µm | 15.6 µm |
| L2–L3 air space, plus the default focus | 12.5 µm | 18.6 µm | 24.6 µm |
| **L2–L3 space (10 µm shims) and image distance, re-optimised together** | **10.1 µm** | **11.5 µm** | **12.7 µm** |

The nominal is 8.8 µm. The largest sensitivities are the stop element's decentre (row 4) and the L2–L3 space.

**The lesson:** a compensator is re-optimised on its own. If it is the air space alone, the image is held fixed during that step, so the space is spent on correcting focus rather than on balancing the field. Make the image distance a compensator too, and set `compensator: "none"`, so that both are re-optimised together.

```python
C = [{"row": 3, "param": "thickness", "step": 0.01}, {"row": 5, "param": "thickness"}]
r = eng.tolerance(prescription=q, tolerances=tol, compensators=C, compensator="none",
                  monte_carlo={"trials": 300, "seed": 11}, n=7, **base)
```

The `step: 0.01` snaps the space to a kit of 10 µm shims after optimisation, as on the assembly bench (validation ASM-1).

## Step 4: allocate by cost, and check the yield

With the nominal tolerances (cost 88 units), the Monte Carlo already puts 74 % of builds within nominal + 2 µm. Here is what Tolerance → Allocate tolerances gives at three budgets:

| Budget | Cost | Monte Carlo yield |
| --- | --- | --- |
| 2.0 µm | 44 | 18 % |
| 1.0 µm | 88 | 41 % |
| 0.75 µm | 117 | 53 % |

With compensators in the loop, the response is not linear in the tolerances. The allocator's linear sensitivity model therefore misjudges what it can loosen, and here the hand-set tolerances beat it. Use the allocation as a guide to which items matter (the stop element's decentre should be tightened to about ±0.012 mm; the L1 and L2 thicknesses can open to about ±0.09 mm). Then confirm any set you release with a Monte Carlo yield.

## Going further

- **See the field curvature.** Ctrl K → `field curvature` and press *Expand* on the panel. The T and S curves bend back toward each other once N-LAK9 replaces N-SK16. Ctrl Z the glass change and watch them part again.
- **What the sensor sees.** Polarization → *Image simulation* in field mode puts bars and a Siemens star across the whole field, with distortion and lateral colour. Analysis → *Camera sensor* (Ctrl K → `sensor`) then images a Siemens star onto your camera's pixels, with noise, so you can see whether the lens or the pixels set the limit.
- **Try the polarization-camera example.** Examples → *Camera: Cooke triplet on a 3.45 µm sensor* runs the same family of lens onto a micro-polarizer sensor. It reconstructs DoLP and AoLP per super-pixel.
- **Pin and compare.** Pin the MTF of the start design and of the LAK9 version to the Board tab and look at them side by side.

## Run this tutorial from Python

The whole tutorial as one script, `python/examples/tutorials/t02_triplet.py`. Set up as in Tutorial 1 (`cargo build --release`, then `pip install ./python`) and run it from any folder. The two global searches and the cost allocation take about 40 s.

```python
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
```

Expected output:

```text
Step 1  f = 50.23 mm, RMS [11.5, 20.7, 22.2] µm, MTF50 at the edge T 0.01 / S 0.14
Step 1  [info] f = 50.229 mm, f/4.02
Step 1  [warn] RMS spot up to 9.2× the Airy radius (field 3)
Step 1  [warn] Field curvature (Petzval): 0.1744 mm transverse, 60.5× the Airy radius
Step 1  [warn] Astigmatism: 0.1033 mm transverse, 35.9× the Airy radius
Step 2  shape: merit 355.9 -> 238.1, RMS [11.1, 17.0, 17.4] µm
Step 2  glasses: row 1 N-LAK9, row 3 N-F2, row 5 N-LAK9, merit 238.1 -> 82.3
Step 2  RMS [7.0, 9.4, 10.5] µm, distortion -0.64 %, track 55.7 mm
Step 3  nominal 8.8 µm; Monte Carlo median 10.1, p90 11.5, p98 12.7 µm
Step 3    row 4 decenter_x worse by 1.03 µm
Step 3    row 4 decenter_y worse by 0.67 µm
Step 3    row 1 decenter_y worse by 0.56 µm
Step 4  budget 2.00 µm: cost 88 -> 44 units, Monte Carlo yield 18 %
Step 4  budget 1.00 µm: cost 88 -> 88 units, Monte Carlo yield 41 %
Step 4  budget 0.75 µm: cost 88 -> 117 units, Monte Carlo yield 53 %
```
