# Tutorial 3: a polarization-critical path

**Situation:** a 45° silver fold mirror sits in a beam that must keep linear polarization: an interferometer arm, a polarimeter, or a laser line feeding a polarization-sensitive detector. A metal mirror at 45° has different s and p phases. The retardance converts linear light at 45° into elliptical light, and the transmitted polarization then depends on wavelength and on position in the pupil.

## Step 1: measure the problem

**App:** Coatings → build the stack "SiO₂ 100 nm / Ag 200 nm" on N-BK7. Take the materials from Materials → database: `main/SiO2/Malitson`, `main/Ag/Johnson` and `main/Ta2O5/Bright-amorphous`. Then scan the wavelength from 450 to 650 nm at 45°.

In the full system, Polarization → Pupil maps shows the retardance and diattenuation across the pupil (geometric rotation removed, [technical reference §5.3](../technical-reference.md#53-diattenuation-retardance-and-transmission-of-a-jones-matrix)). Polarization → Across the field shows how they change with field. The Jones pupil and Pauli–Zernike fit (Analysis) separate the uniform part (c₁, c₂) from the field-dependent tilt and astigmatism terms.

## Step 2: design the protective layers for zero retardance

Add a thin high-index layer under the SiO₂ and let the optimiser tune both dielectric thicknesses. The targets are retardance on reflection = 0 over 450–650 nm (11 points) and R ≥ 0.98 (weight 0.3):

```python
L = lambda m, nm: {"Layer": {"medium": {"Iso": m}, "thickness": {"Nm": nm}, "label": ""}}
stack = {"name": "Ag + SiO2/Ta2O5", "items": [L(sio2, 100), L(ta2o5, 60), L(ag, 200)]}
o = eng.coating_optimize(coating=stack, n_in=pt.catalog("AIR"), n_out=pt.catalog("N-BK7"),
      variables=[{"layer": 0}, {"layer": 1}],
      targets=[{"quantity": "retardance_r", "wl": [0.45, 0.65], "aoi_deg": 45, "value": 0, "points": 11},
               {"quantity": "R", "wl": [0.45, 0.65], "aoi_deg": 45, "value": 0.98, "kind": "min", "weight": 0.3}],
      max_iter=200)
```

The optimiser converges in 15 iterations to SiO₂ 91.7 nm over Ta₂O₅ 21.7 nm. The retardance over the band was −3.5…+25.0° and is now −6.1…+5.1°, crossing zero near 470 and 620 nm. Reflectance is 0.965–0.974. Reflectance trades against retardance: the R ≥ 0.98 target is never quite met, and raising its weight buys reflectance at the cost of retardance.

For a single laser line, use one wavelength instead. Validation CDS-3 tunes a silver fold to zero retardance at 633 nm exactly.

## Step 3: put it in the system and optimise polarization directly

The Optimize tab can target polarization alongside the spot:

- `retardance` (RMS over the rays, geometric rotation removed);
- `diattenuation`;
- `leak`: the fraction of light in the crossed polarization after the ideal non-polarizing transport;
- `transmission_min`;
- `state_error` (0.32): the angle on the Poincaré sphere between each ray's output state and a target state.

Layer thicknesses can be variables (`layer_nm`, tied across several mirrors with `tied`), so the coatings and the lens shape are optimised in one run. The example *Fold mirror: tune the overcoat to cancel retardance* (Examples menu) shows this: about 30° of retardance falls to 0.3° RMS over the beam.

## Step 4: tolerance the polarization

Set the tolerance criterion to `retardance_rms_deg` or `leak_mean`. Add `coating_frac` (for example 2 % layer-thickness error) and `stress_nm_per_cm` (glass stress birefringence, for example 5 nm/cm), then run the Monte Carlo. The bundled example `python/examples/tolerance_mc.py` does this for a coated achromat. The table ranks which surfaces' coatings and which glass stresses matter.

## Step 5: check what the detector sees

Polarization → Mueller PSF and Analysis → Image simulation with an analyser (linear at θ or circular) show the polarized image. For a polarization camera, send the Stokes maps to the Sensor analysis with the micro-polarizer extinction ratio. It reconstructs DoLP and AoLP per super-pixel and compares them with the input.

## Going further

Tutorial 7 picks up where this one stops. Instead of tuning a coating until the retardance is small, it solves directly for waveplates that remove it, or restore a chosen state, and checks the residual over the pupil. Before moving on:

- **Watch a ray's state change.** Ctrl K → `poincaré` shows the chief ray's state after every surface on the sphere. Each fold appears as an arc.
- **Map across the field.** Polarization → *Across the field* turns the fold's retardance into a map against field angle, which tells you whether one compensator can serve the whole field.
- **Fit the coating to a measurement.** Polarization → *Fit the design to measurements*, with the overcoat layer ticked, recovers its real thickness from measured Mueller matrices (Tutorial 9).

## Run this tutorial from Python

The whole tutorial as one script, `python/examples/tutorials/t03_polarization_path.py` (set up as in Tutorial 1). The silver, silica and tantala indices come from the built-in refractiveindex.info database, so no files are needed. It runs in under a second.

```python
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
```

Expected output:

```text
Step 1  retardance on reflection, 450-650 nm: -8.5…+16.2°
Step 2  15 iterations: SiO2 91.7 nm over Ta2O5 21.7 nm
Step 2  retardance was -3.5…+24.9° with 60 nm of Ta2O5, now -6.2…+5.1°; reflectance 0.966-0.974
Step 3  RMS retardance over the beam 30.3° -> 0.32°; crossed-polarization leak 0.0681 -> 0.000040
Step 3  overcoat: 104.7 nm (n 2.35) and 7.0 nm (n 1.46)
Step 4  nominal 0.32°; Monte Carlo median 0.77°, p90 1.29°, max 1.46°
```
