# Tutorial 9: specify, stress-test, and hand over a design

This tutorial takes the coated doublet from a specification to a reviewed design: requirements checked on every edit, the design over temperature and under a laser, a comparison with an earlier version, a pin board of views from several designs, a notebook that records the study, and the specialized polarization tools. It takes about 45 minutes.

## 9.1 Write the requirements first

1. Open **Examples → Coated doublet**, then the **Specs** tab (Improve group).
2. Click **Start from the current design**. Polartrace adds three requirements from today's values: EFL within ±1 %, worst RMS spot within +10 %, and total track within +5 % (a design with off-axis fields also gets distortion as an equality with a tolerance).
3. Tighten them to the real specification. Set the worst RMS spot to ≤ 40 µm and add **RMS spot at best focus ≤ 40 µm** and **Strehl ≥ 0.8** with **Add a requirement**.
4. The margin chart shows passing requirements in green to the right of zero and failing ones in red to the left. The status bar now shows **Specs 3/5** (red dot); hover it for every value and target, click it to come back here.

The requirements are stored in the design: they are in the saved file, in a share link, and in the design report (**File → Design report → Requirements and margins**).

## 9.2 Fix the focus and watch the specs

1. Save the starting point: **Specs → Compare designs → Save the current design as a version**.
2. In **Optimize**, tick **Image distance** only, run, and come back to **Specs**. The best-focus shift (1.29 mm) disappears, the worst RMS spot falls from 93 µm to about 35 µm, and the status bar turns green for the spot requirement.
3. **Compare designs** now shows every metric's change from the saved version as a bar chart (Δ %), the requirements met before → after, and the one prescription value that changed (the thickness of row 3).

## 9.3 Check the design over temperature

1. Open **Thermal & laser → Thermal sweep**. The default runs −20 … 60 °C in an aluminum mount.
2. The chart shows how far best focus moves from where it is at 20 °C, with the depth of focus ±λ/(2NA²) dashed. For the doublet it moves about −1.3 µm/K, 58 µm over the range, beyond the ±35 µm depth of focus: the tile says **Passively athermal: no**.
3. Switch the mount to **Titanium** and then **Stainless steel**. The focus drift is f(α\_lens − α\_mount) to first order, so the mount whose expansion matches the lens's thermal coefficient holds focus; read the drift for each.
4. Pick **Mount stress on: Surface 1** with 0.2 nm/cm per K and switch the view to **Peak retardance**: the retardance grows with |ΔT| from zero at the reference. Use a measured or FEA value for the coefficient on a real cell.

## 9.4 Check the laser ghosts

1. Choose **Laser ghost focus**. Enter the laser: 1064 nm, beam radius 1 mm, M² 1, 10 mJ pulses, a damage threshold of 10 J/cm².
2. Each bar is a two-surface ghost, its damage margin (threshold ÷ the ghost's peak fluence) on a log scale; the red line is 1×. A dot marks a ghost that focuses inside glass, the case that damages the bulk.
3. In the doublet, the ghost between the flint's back face and the crown's front face focuses in air 7.6 mm from the last surface with a margin of 0.03×: the reflections are weak, but the focus is 5 µm across. The fix is an AR coating on those faces, a different bending, or keeping hardware away from that point. Click a row for its waist, place, and fluence.

## 9.5 Pin views from several designs and compare them

1. With the doublet's spots on screen, press **Pin** in the panel header. The picture, its numbers, and the design go to the **Board** tab (Tools group); the header shows how many are pinned.
2. Load **Examples → Cooke triplet** and pin its spots, then its MTF from Analysis. Pin the thermal-sweep chart of each design too.
3. Open **Board**. Each tile shows the picture, the design and view it came from, when it was pinned, and the key numbers. Drag tiles to reorder them, make one wide, add a note under it, or filter by design or view.
4. Tick **Compare** on two tiles to see them side by side at full size, with their numbers in one table.
5. **Open this design** on a tile brings that design back into the workbench (the current one is kept as a version). **Export board** writes all tiles as one HTML page for a design review. The board is kept in this browser, apart from any design.

## 9.6 Polarization tools

Open the **Polarization** tab and its view menu:

- **Liquid-crystal cell**: choose a cell type, read the threshold and the transmittance against voltage, click a row of the table for the director profile, and pick **Viewing cone** for contrast against angle (polar map, log₁₀).
- **Polarimeter design and calibration**: the condition number against retardance for the chosen instrument (√3 at about 132° for four measurements); for a dual rotating retarder, **Calibration demo** simulates small errors and recovers them with 1σ against the truth.
- **Form birefringence and metasurfaces**: effective indices of a sub-wavelength grating against wavelength (Rytov, with zeroth-order EMT dashed), the retardance of the etched layer, and the depth for a quarter- or half-wave element.
- **Mueller imaging map (measured)**: open an imaging-polarimeter export with x and y columns, or use the stressed-window example: retardance, axes, diattenuation, and depolarization as maps, with fast-axis lines and a Zernike fit of the retardance vector.
- **Fit the design to measurements**: tick prescription values (coating layers, thicknesses, tilts, crystal angles), use the Measured Mueller data view's file or simulated measurements, and fit; **Apply the fitted values** keeps the previous design in the version history. Try it on **Examples → Fold mirror: tune the overcoat to cancel retardance** with the overcoat layer ticked: a lens near normal incidence says little about its coatings, a fold mirror says a lot.

In **Optimize**, tick **Output polarization state**, pick a target (for example right circular) and free a tilt, a decenter, or a crystal's angle in the new columns of the variables table; the State error tile shows the mean angle on the Poincaré sphere.

## 9.7 Record the study and hand it over

1. In **Script**, switch to **Notebook**. Text and code cells run top to bottom in one worker, so later cells see earlier variables; each cell's output sits under it. Tick **Live** to re-run the notebook after every design edit.
2. Add a cell that prints the metrics you care about, for example `table([pt.call(pt.req("metrics", {requirements: []})).metrics])`, and **Export HTML** for a standalone page with the code and the results.
3. Click the speech-bubble button in the header to leave **comments** on the design, a surface, or a view; they are counted on the button, resolved or reopened in place, saved with the design and printed in the report's Comments section.
4. **File → Share this design** sends the design with its requirements, comments, and notebook in one link (the version history and the pin board stay in your browser).

## Run this tutorial from Python

Sections 9.1–9.4, 9.6 and the report of 9.7 as one script: `python/examples/tutorials/t09_specify.py` (set up as in Tutorial 1). It builds the Coated doublet example exactly as the workbench sends it to the engine (image distance at the paraxial focus, 114.3626 mm). The pin board, comments, and share links live in the app. It runs in under a second and writes `coated_doublet.html`.

```python
"""Tutorial 9: specify, stress-test, and hand over a design.

The workbench's Examples -> Coated doublet as a request (image distance at the paraxial focus), its
requirements, a refocus, and a comparison with the saved version, a thermal sweep over three mounts with mount
stress, the laser ghosts, and the polarization tools of section 9.6. The pin board, comments, and sharing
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
    for name, cte in (("Aluminum", 23.6), ("Titanium", 8.6), ("Stainless steel", 17.3)):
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
```

Expected output:

```text
9.1     seeded 3 requirements from the current design
        Specs 3/5
        efl_mm                 118 … 120         118.7451  margin   +0.7451  pass
        max_rms_spot_um        <= 40              92.9482  margin  -52.9482  FAIL
        total_track_mm         <= 129            122.8626  margin   +6.1374  pass
        rms_spot_refocused_um  <= 40              35.1177  margin   +4.8823  pass
        strehl                 >= 0.8              0.0229  margin   -0.7771  FAIL
9.2     image distance 114.3626 -> 115.6567 mm; best-focus shift 1.29 -> -0.000 mm; worst RMS spot 92.9 -> 35.1 µm; Specs 4/5
        max_rms_spot_um           92.9482 ->    35.1177  (-62.2 %)
        strehl                     0.0229 ->     0.1227  (+436.8 %)
        wavefront_rms_waves        2.1854 ->     0.9743  (-55.4 %)
        total_track_mm           122.8626 ->   124.1567  (+1.1 %)
9.3     Aluminum        focus -1.31 µm/K, 57.9 µm over the range, depth of focus ±35.1 µm, athermal: no
9.3     Titanium         focus -0.82 µm/K, 38.6 µm over the range, depth of focus ±35.1 µm, athermal: no
9.3     Stainless steel  focus -1.10 µm/K, 49.8 µm over the range, depth of focus ±35.1 µm, athermal: no
        mount stress 0.2 nm/cm per K on surface 1: peak retardance 1.35° at -20 °C, 0.365° at 10 °C, 0.684° at 40 °C
9.4     Flint back ↔ Crown front   margin   0.0288×  focus 7.6 mm from surface 3 in air, waist 5.3 µm
9.4     Cemented ↔ Crown front     margin    0.249×  focus 0.9 mm from surface 3 in air, waist 3.2 µm
9.4     Flint back ↔ Cemented      margin 1.71e+04×  focus 0.0 mm from surface 2 in N-SF11, waist 921.9 µm  (inside glass)
9.6     TN cell: Fréedericksz threshold 1.18 V; T(V) 0.999, 0.999, 0.177, 0.002, 0.000, 0.000
        rotating-retarder polarimeter, 4 measurements: condition number 1.7321 (√3 = 1.7321) at 131.8°
        calibration retardance1_deg  true  128.400  fitted  128.400 ± 0.040
        calibration retardance2_deg  true  134.100  fitted  134.110 ± 0.041
        calibration offset1_deg      true    1.300  fitted    1.294 ± 0.007
        calibration offset2_deg      true   -0.700  fitted   -0.666 ± 0.033
        calibration analyzer_deg     true    0.400  fitted    0.466 ± 0.062
        N-BK7 grating, 200 nm period, fill 0.5: Δn 0.1043 at 587.6 nm; quarter-wave depth 1.408 µm, half-wave 2.816 µm
9.7     wrote coated_doublet.html
```

The refocus fixes the spot requirement (4/5); the Strehl ratio, 0.12 after refocusing, still fails against 0.8: this f/5.4 doublet is not diffraction-limited at 587.6 nm, which is what the requirement is there to catch. The 9.4 output also lists a second ghost under 1× (cemented face ↔ crown front, 0.25×), which the Laser ghost focus chart shows too.
