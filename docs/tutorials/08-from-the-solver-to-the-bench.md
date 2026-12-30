# Tutorial 8: from the solver to the bench — tolerancing, measured Mueller data, and sharing

Tutorial 7 found waveplate settings that are exact on paper. This one asks whether they survive assembly, then closes the loop with a polarimeter: you read the instrument's export (Axometrics AxoScan or anything with M11…M44 columns), check that the data are physical, fit a model to them, and hand the result to a colleague as a link.

| Step | Where | Request behind it |
| --- | --- | --- |
| 1–3 | Polarization → Polarization synthesis, *Tolerance the selected solution* | `pol_synth`, mode `tolerance` |
| 4–7 | Polarization → Measured Mueller data: import and fit | `mueller_data`, modes `parse`, `fit`, `simulate` |
| 8 | File → Share this design… / Open a shared design… | (in the page) |

## Step 1: tolerance a waveplate pair

Open the retarder solver (Ctrl K, "retarder solver") and ask for H → 30/10 (azimuth 30°, ellipticity 10°). Click the row *QWP @ 100.00° → HWP @ 20.00°*. The table panel now starts with **Tolerance the selected solution**. Leave the defaults (axis error σ = 0.5°, retardance error σ = 1 %, normal errors, 2000 trials, pass if the output is within 1° of the target) and press **Run**.

Result: yield **17.8 %**, RMS error **2.48°**, 95 % of trials within **4.47°**. The first-order estimate (2.49°) agrees with the Monte Carlo, so the errors are still small enough for linear theory. The red cloud on the sphere is the outputs of the first 400 trials.

## Step 2: read the budget, then spend tolerance where it pays

The budget table ranks the error sources by their share of the variance: **HWP axis 57 %**, QWP axis 30 %, HWP retardance 11 %, QWP retardance 2 %. The half-wave plate's axis moves the output 3.76° per degree (its sensitivity), against 2.74° for the quarter-wave plate. In a script, tighten only that one:

```json
{"cmd": "pol_synth", "mode": "tolerance",
 "sequence": [{"type": "linear", "retardance_deg": 90, "axis_deg": 100},
              {"type": "linear", "retardance_deg": 180, "axis_deg": 20}],
 "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10},
 "axis_tol_deg": 0.5, "retardance_tol_pct": 1,
 "tolerances": [null, {"axis_deg": 0.2}], "spec_deg": 1}
```

The yield doubles to **35.0 %** (RMS 1.81°): a better mount on one plate is worth more than better plates.

## Step 3: re-align on the bench instead

Set **Re-align on the bench** to *Turn the last element* and run again. Every trial now re-clocks the half-wave plate to the best setting after the errors, as you would with a rotation mount and a polarimeter: yield **58.6 %**, RMS **1.19°**, 95 % within **2.32°**. The largest correction was 2.1°. Compare the other order, HWP → QWP: 17.1 % as assembled and 48.4 % with its last plate re-clocked. QWP → HWP is the better build when you can turn the second plate.

With zero-order plates and a band set in the problem, the error of every trial is the worst over the band; for an achromat (mode `achromat`) this is always the case.

## Step 4: read a polarimeter export

Switch the view to **Measured Mueller data: import and fit**. The **Data** list holds three built-in examples; **Open…** reads your file and **Paste…** takes text. Nothing leaves the computer. The importer reads columns by name, so an AxoScan text export, a lab spreadsheet, or another instrument's file all work:

- a header row with M11 … M44 (or m00 … m33; `MM11`, `M12/M11`, and units in brackets are fine);
- wavelength (nm, or µm when the header says so), tilt or angle of incidence, plane of incidence or tilt axis, sample rotation, x, y, and transmittance columns, all found by name;
- `key: value` lines above the header become metadata (a `Tilt axis (deg): 0` line sets the plane of incidence for every row);
- without a header, 4 × 4 blocks of numbers or lines of 16 numbers, with `Wavelength: 633 nm`-style lines setting their variables.

The defaults are tab, comma, semicolon, or space delimiters, UTF-8 or UTF-16 text. A negative tilt means the opposite plane. Matrices are normalized by M11 (an unnormalized M11 or a transmittance column is kept as m00). Axometrics does not publish its export layout, so check the column report under the table the first time. If your instrument uses the opposite handedness for S₃, choose **Circular sign: Flip**. If its x axis is not this engine's, enter the angle in **Instrument x axis from ours**.

A file with x and y columns is an image: open it in **Mueller imaging map (measured)** for maps and a Zernike fit (Tutorial 9).

## Step 5: check the data before trusting them

Choose the example *Three 4 × 4 matrices*. Every matrix is decomposed (Lu–Chipman: retardance, fast and slow axis, diattenuation, depolarization) and checked against Cloude's criterion: a physical Mueller matrix has a coherency matrix with no negative eigenvalue. The tiles read **Physical 2 / 3**, worst negativity **0.0095**. The second matrix (a calibration gain error: diagonal 1.036) is flagged in red. Click it to see the measured matrix beside the **nearest physical matrix** (negative eigenvalue removed). A depolarization index above 1, as here (1.036), is the same symptom. Recalibrate before fitting anything to such data; Polarization → *Polarimeter design and calibration* shows how a calibration recovers instrument errors.

## Step 6: fit a retardation film to a tilt scan

Choose *Retardation film, tilt scan* (25 points, −60° to 60° about x, 550 nm). The model is **Retardation film**: a biaxial film with in-plane retardance R₀ = (nₓ − n\_y)d, thickness retardance R\_th = ((nₓ + n\_y)/2 − n\_z)d and a slow axis. It is computed with the extended Jones method: the film's two eigenwaves, matched at both faces including their Fresnel losses. Enter the film's mean index (1.52) and thickness (80 µm); they matter only weakly.

Result: **R₀ = 137.506 ± 0.025 nm, R\_th = 94.88 ± 0.13 nm, slow axis 11.994 ± 0.004°**, residual RMS 0.00135 over 375 normalized elements, the size of the simulated noise (0.0015). The true values were 137.5 nm, 95 nm, and 12°. Switch the plot to *Linear retardance (nm)*: the parabola from 137.5 nm at normal incidence to 175 nm at ±60° is what R\_th does. Untick **R\_th** (forcing a C-plate-free film) and the residual jumps 30-fold to 0.040, with R₀ wandering to the wrong order: the tilt scan really measures R\_th.

The uncertainties are 1σ from the fit's covariance (residual variance × (JᵀJ)⁻¹). They assume uncorrelated noise; with systematic errors, compare fits to the retarder block only (**Fit to**) and to all elements.

## Step 7: fit a waveplate to a spectral scan

Choose *Quarter-wave plate, spectral scan* (400–800 nm). The model switches to **Retarders and rotators** with one free retarder, zero-order dispersion (δ ∝ 1/λ) and retardances quoted at λ₀ = 550 nm. Result: retardance **101.971 ± 0.006° at 550 nm** (88.60° at 633 nm: the plate is about 1.4° short of quarter-wave there), fast axis **2.501 ± 0.002°**. Any element list from the solver works here (`QWP HWP`, `LCVR0 rotator`, …), so you can fit a measured stack to the design you built in Tutorial 7.

## Step 8: share it

**File → Share this design…** opens a dialog with a link and a code (`PT1:…`). The whole design travels inside them, compressed (a few k characters for a typical lens), and the link reopens on the view you were looking at. Nothing is uploaded. Paste the code anywhere in another copy of the workbench (outside a text box), or use **File → Open a shared design…**, to load it. Undo brings back the design you had. When the workbench runs embedded in another page, as on the website, send the code rather than the link.

## Going further

- `simulate` produces a model's Mueller matrices at any points, with optional noise, as JSON or as AxoScan-style CSV. Use it to test how much a planned measurement can resolve before you book the instrument.
- From Python: `with pt.Engine() as eng: eng.mueller_data(mode="fit", text=open("scan.csv").read(), model={"type": "film"})`.
- Validation cases SYN-11 to SYN-13 and MEA-1 to MEA-7 (Verify tab) check the tolerancing against closed forms, the film model against exact o/e propagation and Fresnel's formulas, and the fits against known truth.

## Run this tutorial from Python

Steps 1–7 as one script: `python/examples/tutorials/t08_bench.py` (set up as in Tutorial 1). It writes the workbench's three example data sets as files, the way an instrument would export them (`film_tilt_scan.csv`, `qwp_spectral.csv`, `three_matrices.txt`), and reads them back; point the `open(...)` calls at your own exports instead. Sharing (Step 8) lives in the app. It runs in about a second.

```python
"""Tutorial 8: from the solver to the bench: tolerance a waveplate pair, then read, check, and fit measured Mueller data.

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
```

Expected output:

```text
Step 1  QWP 100° -> HWP 20°        yield  17.8 %  RMS 2.48°  95 % within 4.47°
        first-order estimate 2.49°
        HWP axis        share 56.8 %  sensitivity 3.76°/deg
        QWP axis        share 30.3 %  sensitivity 2.74°/deg
        HWP retardance  share 11.5 %  sensitivity 0.84°/%
        QWP retardance  share  1.5 %  sensitivity 0.31°/%
Step 2  HWP axis σ 0.2°            yield  35.0 %  RMS 1.81°  95 % within 3.36°
Step 3  re-align the HWP           yield  58.6 %  RMS 1.19°  95 % within 2.32°  largest correction 2.1°
        other order: HWP @ 10.00° -> QWP @ 30.00°
        HWP -> QWP as assembled    yield  17.1 %  RMS 2.54°  95 % within 4.55°
        HWP -> QWP, QWP re-aligned yield  48.4 %  RMS 1.49°  95 % within 2.86°  largest correction 2.8°
Step 4  film_tilt_scan.csv columns: Wavelength (nm) -> wavelength_nm, Tilt (deg) -> aoi_deg, M11 -> M11, …
Step 5  physical 2 / 3, worst negativity 0.0095
        matrix 1: physical     retardance  179.1°  diattenuation 0.003  depolarization index 1.000
        matrix 2: NOT physical retardance    0.2°  diattenuation 0.001  depolarization index 1.036
        matrix 3: physical     retardance    0.2°  diattenuation 0.653  depolarization index 0.999
Step 6  R0_nm = 137.506 ± 0.025 nm, Rth_nm = 94.876 ± 0.133 nm, slow_axis_deg = 11.994 ± 0.004 deg
        residual RMS 0.00135 over 375 elements
        linear retardance 137.5 nm at normal incidence, 174.7 nm at 60°
        without Rth: residual RMS 0.040 (29×), R0_nm = 698.6
Step 7  retardance_deg = 101.971 ± 0.006 deg, axis_deg = 2.501 ± 0.002 deg
        retardance at 633 nm 88.60°
```
