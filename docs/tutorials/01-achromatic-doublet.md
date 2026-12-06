# Tutorial 1: an achromatic doublet, from specification to a toleranced design

**Specification.**

| Parameter | Requirement |
| --- | --- |
| Focal length | 100 mm |
| Aperture | f/5 (20 mm entrance pupil) |
| Field | ±1° |
| Spectrum | visible F–d–C |
| Image quality | diffraction-limited over the field |
| Coatings | AR on the air–glass faces |
| Tolerancing | a Monte Carlo yield estimate for a +0.5 µm RMS budget |

## Step 1: start from first principles

**App:** Assistant → Start a design → kind *Achromat*, f = 100, f/5, half field 1° → Create.

**Python:**

```python
d = eng.design_start(kind="achromat", efl=100, fno=5, field_deg=1.0)
p, src, wls, wl = d["prescription"], d["source"], d["wavelengths"], d["wl"]
base = dict(wl=wl, source=src, wavelengths=wls)
```

The assistant splits the power with the thin-lens achromat condition, φ\_a/V₁ + φ\_b/V₂ = 0. For N-BK7 (V = 64.17) and N-F2 (V = 36.43), that gives a crown of +23.1 D and a flint of −13.1 D. It then optimises the three curvatures and the image distance for polychromatic RMS spot, with f held, and sets the apertures from the paraxial ray heights.

Result: f = 100.006 mm, RMS 3.7 / 4.4 / 5.6 µm on axis / 0.7° / 1°, against an Airy radius of about 3.0 µm. This is close, but not diffraction-limited at the edge.

## Step 2: review it

**App:** Assistant → Review. **Python:** `eng.design_review(prescription=p, **base)`.

The review reports:

- f/4.94 and a depth of focus of ±2λN² = ±0.029 mm;
- an RMS spot up to 1.9× the Airy radius;
- third-order axial colour of 4.8× the Airy radius (largest at row 2) and coma of 3.3×, partly balanced by higher orders;
- two uncoated surfaces losing 9.6 % to reflection.

The colour term points at the glass pair, not the curvatures: the design is already at a local optimum for these glasses.

## Step 3: improve it: glass substitution plus a global search

A search over the curvatures alone returns the same 4.6 µm merit from every start. The real lever is the flint. Give the global search Schott crowns and flints from the embedded database.

**App:**

1. In Optimize, set the variables: curvature of rows 1–3 and thickness of row 3.
2. Add an EFL operand: target 100, weight 10.
3. Open Global search, choose glass rows 1 and 2, and add the candidates from Materials.
4. Set Starts to 8 and press Run.

**Python:**

```python
db = lambda n: {"RiiDb": {"page": "specs/SCHOTT-optical/" + n}}
V = [{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"},
     {"row": 2, "param": "curvature"}, {"row": 2, "param": "thickness"}]
ops = {"spot_weight": 1, "efl": {"value": 100, "weight": 10}}
cands = [{"name": n, "material": db(n)} for n in
         ["N-BK7", "N-BAK4", "N-SK2", "N-PK52A", "N-K5", "N-F2", "N-SF5", "N-SF2", "N-KZFS4", "N-SF11"]]
g = eng.global_optimize(prescription=p, variables=V, operands=ops,
        glass={"rows": [0, 1], "candidates": cands, "passes": 2}, starts=8, seed=1, **base)
```

The run takes 0.95 s. The ranked list for the flint row reads N-SF5 (merit 6.02), N-SF2 (7.31), N-F2 (21.6), N-SF11 (93.3). N-BK7 stays the best crown. The merit falls from 21.6 to 6.0, and the field-average RMS from 4.6 to 2.45 µm. The new prescription is R = 61.23 / −45.11 / −132.79 mm, centre thicknesses 3.80 / 1.00 mm, and a back distance of 97.54 mm.

## Step 4: coat and re-analyse

Apply the review's fix (**Coat those surfaces**), or add the coating in Python:

```python
AR = pt.coating("MgF2 AR", [pt.layer(pt.catalog("MGF2"), qwot_um=0.55)])
```

Then re-run the checks:

| Check | Result |
| --- | --- |
| Spots | RMS 2.49 / 2.09 / 2.73 µm against the 2.96 µm Airy radius |
| Review | "Diffraction-limited over the field" |
| MTF at 1° (Analysis → MTF) | 0.71 T / 0.77 S at 50 lp/mm and 0.45 / 0.56 at 100 lp/mm; the diffraction limit is 0.82 and 0.64; cutoff 412 lp/mm |
| Ghosts | the worst two-bounce ghost (rows 3 → 2) carries 6.2 × 10⁻⁵ of the beam; all ghosts total 1.1 × 10⁻⁴, against 2.6 × 10⁻³ uncoated |

Save a version named "N-SF5, coated".

## Step 5: tolerance it

**App:** Tolerance → set ±0.5 % radius, ±0.1 mm thickness, ±0.05 mm decentre, ±0.05° tilt, ±0.001 index → Monte Carlo 500 trials, seed 7 → Run.

**Python:**

```python
tol = dict(radius_frac=0.005, thickness_mm=0.1, decenter_mm=0.05, tilt_deg=0.05, index=0.001)
r = eng.tolerance(prescription=p, tolerances=tol, monte_carlo={"trials": 500, "seed": 7}, n=9, **base)
```

Nominal (at best focus): 2.30 µm. The largest sensitivities are:

| Row | Perturbation | Worse by |
| --- | --- | --- |
| 3 | tilt about x | 0.33 µm |
| 3 | tilt about y | 0.26 µm |
| 2 (cemented) | decentre | 0.20 µm |
| 2 | radius | 0.12 µm |

The RSS estimate is +0.56 µm. The Monte Carlo gives median 2.63, p90 3.23, p98 3.71 and maximum 4.18 µm. The back face's tilt is the driver: specify the wedge of the flint, not just the decentre.

## Step 6: allocate tolerances by cost

**App:** Tolerance → Allocate tolerances, budget +0.5 µm. **Python:** `eng.tolerance_cost(..., budget=0.5)`.

| Item | Before | After |
| --- | --- | --- |
| Back-face tilt | ±0.050° | ±0.028° (x), ±0.032° (y) |
| Cemented-face decentre | ±0.050 mm | ±0.039–±0.043 mm |
| Cost (units) | 23.0 | 14.8 |

The insensitive items are opened up to pay for this. The verification Monte Carlo puts 53 % of builds within 2.80 µm.

If you need a higher yield, lower the budget and re-run; always judge by the Monte Carlo yield, not the RSS ([technical reference, section 14](../technical-reference.md#14-tolerancing)).

## Step 7: document

File → Design report gives an HTML report with the prescription, analyses and tolerance table. In Python, use `pt.report(eng, {"prescription": p, **base}, "doublet.html")`. Then use File → Element drawings and Export CAD (STEP) for the mechanical team.

## Going further

- **Feel the sensitivities by hand.** Click the flint's back radius on the Lens tab and press ↑ a few times (the last digit moves by 0.01 mm). Watch the EFL in the status bar and the spots move, then Ctrl Z back. The surface the tolerance table ranks highest moves the spots most.
- **Depth of focus.** Ctrl K → `through-focus` opens Through-focus MTF. The ±0.029 mm the review quoted is where the 50 lp/mm curve starts to fall.
- **Compare a singlet.** Save a version, then Assistant → Start a design → *Best-form singlet* with the same specification. Specs → Compare designs lists every difference. Restore the doublet when done.
- **Polarization check.** The AR coatings make this lens nearly polarization-free. Polarization → *Pupil maps* → Retardance shows how small the residual is at the pupil edge, which matters if the lens later feeds a polarimeter (Tutorial 7).
- **Set the specification as requirements.** Specs → Add a requirement turns the table above into live checks on the status bar (Tutorial 9).

## Run this tutorial from Python

The script below does every step of this tutorial through the Python API and prints the numbers quoted above. It is in the repository as `python/examples/tutorials/t01_achromat.py`. Build the engine once (`cargo build --release`), install the package (`pip install ./python`, or put `python/` on `PYTHONPATH`), then run it from any folder: it writes `doublet.html` there. It takes about 2 s.

```python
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
```

Expected output:

```text
Step 1  f = 100.006 mm, RMS spot [3.7, 4.4, 5.6] µm
Step 2  [info] f = 100.006 mm, f/4.94
Step 2  [info] RMS spot up to 1.9× the Airy radius (field 3)
Step 2  [info] Axial colour: 0.0169 mm transverse, 4.8× the Airy radius
Step 2  [info] Coma: 0.0118 mm transverse, 3.3× the Airy radius
Step 2  [warn] 2 uncoated surfaces reflect more than 1 %
Step 3  row 1, pass 0: N-BK7 21.57, N-BAK4 33.31, N-K5 64.02, N-PK52A 73.17
Step 3  row 2, pass 0: N-SF5 6.02, N-SF2 7.31, N-F2 21.57, N-SF11 93.31
Step 3  row 1, pass 1: N-BK7 6.02, N-SK2 15.44, N-BAK4 17.73, N-K5 22.73
Step 3  row 2, pass 1: N-SF2 7.31, N-F2 21.57, N-SF11 93.31, N-PK52A 223.35
Step 3  merit 21.57 -> 6.02, field-average RMS 2.45 µm
Step 4  RMS spot [2.49, 2.09, 2.73] µm, Airy radius 2.96 µm
Step 4  MTF at 1° and 50 lp/mm: T 0.71, S 0.77
Step 4  MTF at 1° and 100 lp/mm: T 0.45, S 0.55
Step 4  worst two-bounce ghost (0T 1T 2R 1T 0R 1T 2T) carries 6.2e-05; all ghosts 1.1e-04
Step 5  nominal 2.30 µm, RSS +0.56 µm
Step 5    row 3 tilt_x     worse by 0.33 µm
Step 5    row 3 tilt_y     worse by 0.26 µm
Step 5    row 2 decenter_y worse by 0.19 µm
Step 5    row 2 decenter_x worse by 0.17 µm
Step 5  Monte Carlo: median 2.63, p90 3.23, max 4.18 µm
Step 6  cost 23.0 -> 14.8 units, yield 53 %
Step 7  wrote doublet.html
```
