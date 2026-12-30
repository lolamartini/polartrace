# Tutorial 5: stray light and illumination

## Part A: ghosts in an imaging lens

**App:** Ghosts → run on the design, with the beam filling the pupil. **Python:**

```python
g = eng.ghosts(prescription=p, wl=0.5876, beam_radius=10, n=5, threshold=1e-6)
for x in g["paths"]: print(x["sig"], x["power"], x["rms"])
```

Each path is listed by its signature: the sequence of surface events, T for transmit and R for reflect. It comes with its power on the detector and its RMS footprint. For the coated Tutorial 1 doublet:

| Path | Power | Footprint RMS | Note |
| --- | --- | --- | --- |
| `0T 1T 2T` | 0.980 | — | the image |
| `0T 1T 2R 1T 0R 1T 2T` | 6.2 × 10⁻⁵ | 61 mm | worst ghost |
| `0T 1R 0R 1T 2T` | 2.6 × 10⁻⁵ | 91 mm |  |

All ghosts total 1.1 × 10⁻⁴. Without coatings the total is 2.6 × 10⁻³, and the image gets 0.895 instead of 0.980.

The footprint matters as much as the power: a ghost with a large footprint is a faint veil, while one that comes to a near focus on the detector is a visible spot. For a ghost with a small footprint, reduce that path's reflectance (better AR on those two faces) or change the curvature that focuses it. The splitter handles crystals (one branch per mode), gratings (one per order) and polarization (each branch carries its own Jones matrix). Validation SPL-1…6 checks it.

**With a laser:** Thermal & laser → *Laser ghost focus* carries a Gaussian beam through every two-surface ghost and reports where each comes to a waist, how much it concentrates the fluence, and the damage margin (Tutorial 9).

## Part B: scattered light and the full power budget

The Monte Carlo tracer (`nsc_trace`) walks rays from real sources through the whole scene:

- the lens rows;
- mechanical rows marked `nonsequential` (barrels, baffles, prism side faces);
- surfaces with a `scatter` model: Lambertian for a painted barrel, Gaussian for a ground face, Harvey (slope s, roll-off l) for a polished but dusty optic, with TIS the scattered fraction.

Detectors separate direct, ghost, and scattered light, so a single run gives the veiling-glare ratio. Use more rays until the bins you care about have at least about 100 hits; the noise falls as 1/√n ([technical reference §11.1](../technical-reference.md#111-scene-and-ray-splitting)).

```python
r = eng.nsc_trace(prescription=p, wl=0.55, seed=7,
      sources=[{"kind": "point", "position": [0, 0, -40], "direction": [0, 0, 1], "cone_deg": 8,
                "rays": 200000, "power": 1.0}],
      detectors=[{"row": 3, "nx": 64}], far_field={"nx": 32, "max_deg": 30}, parallel="auto")
```

With `parallel: "auto"`, the engine times the first ray batch and uses every core when that pays. The web app also splits large runs across workers. The result is identical for a given seed either way.

## Part C: an LED spotlight by inverse design

**Specification:** a point-like LED emitting into ±35°, producing a uniform 80 mm-radius disk at 300 mm, in N-BK7.

```python
il = eng.illum_design(kind="lens", material=pt.catalog("N-BK7"), max_angle_deg=35, inner_radius_mm=4,
        vertex_mm=8, target={"distance_mm": 300, "radius_mm": 80, "profile": "uniform"},
        steps=400, terms=6, verify_rays=20000, seed=3)
```

The energy mapping and RK4 integration ([technical reference §11.5](../technical-reference.md#115-inverse-illumination-design)) give the outer profile. Fitted as a paraboloid plus six even aspheric terms, it has an RMS fit error of 2.8 × 10⁻⁵ mm, so the lens is an ordinary row and can be toleranced like any other.

The 20 000-ray Monte Carlo verification finds:

- 91 % of the source flux reaches the target plane;
- 90.6 % lands inside the 80 mm disk;
- the irradiance is flat to a 5.3 % coefficient of variation across the disk, falling to zero just beyond 80 mm.

**Using a measured source:** use `source: {"luminaire": ...}` with an IES or EULUMDAT file. The far field can be written back as an LM-63 candela table for the lighting designer. Photometry (lux, candela, color of the detected light) uses 683 lm/W × ȳ(λ).

## Going further

- **Find a ghost's culprit.** In the Ghosts tab, click a path in the list. The layout highlights it, and the detector panel shows where it lands. Press *Expand* on the detector to judge whether it focuses.
- **Polarized stray light.** *MacNeille polarizing beamsplitter cube* and *Binary phase grating* are good examples to compare: the first splits every branch by polarization, the second by diffraction order.
- **Illumination in the palette.** Ctrl K → `LED` loads the inverse-designed spotlight directly, already traced.

## Run this tutorial from Python

The whole tutorial as one script, `python/examples/tutorials/t05_stray_light.py` (set up as in Tutorial 1). The 200 000-ray Monte Carlo trace and the inverse design together take about 2 s.

```python
"""Tutorial 5: stray light and illumination.

Part A lists the ghost paths of the coated Tutorial 1 doublet; Part B runs the Monte Carlo tracer on the same
doublet with a dusty, scattering back face and reads the power budget; Part C designs an LED spotlight lens
backwards from the light pattern it must make.  Run:  python t05_stray_light.py
"""
import polartrace as pt

SCHOTT = lambda name: {"RiiDb": {"page": "specs/SCHOTT-optical/" + name}}
AR = pt.coating("MgF2 AR", [pt.layer(pt.catalog("MGF2"), qwot_um=0.55)])


def doublet(coated=True, dusty=False):
    """The Tutorial 1 result: N-BK7 / N-SF5, f = 100 mm, f/5."""
    c = AR if coated else pt.NO_COATING
    back = dict(coating=c)
    if dusty:  # 0.5 % Lambertian scatter on transmission, half of it depolarized
        back["scatter"] = {"model": "lambertian", "tis": 0.005, "side": "transmit", "depolarization": 0.5, "rings": 4, "azimuths": 12}
    return pt.prescription([
        pt.row(61.23, 3.80, SCHOTT("N-BK7"), 10.7, coating=c),
        pt.row(-45.11, 1.00, SCHOTT("N-SF5"), 10.7),
        pt.row(-132.79, 97.54, pt.AIR, 10.7, **back),
        pt.row(None, 0.0, pt.AIR)], name="Tutorial 1 doublet")  # an unlimited detector counts every ghost


with pt.Engine() as eng:
    # Part A: ghosts, listed by signature (T transmit, R reflect), power on the detector, and footprint
    for coated in (True, False):
        g = eng.ghosts(prescription=doublet(coated), wl=0.5876, beam_radius=10, n=5, threshold=1e-6)
        img = next(x for x in g["paths"] if x["nominal"])
        print("Part A  %s: image %.3f, all ghosts %.1e" % ("coated" if coated else "uncoated", img["power"], g["ghost_power"]))
        if coated:
            for x in sorted((x for x in g["paths"] if not x["nominal"]), key=lambda x: -x["power"])[:3]:
                print("Part A    %-24s %.1e   footprint RMS %.0f mm" % (x["sig"], x["power"], x["rms"]))

    # Part B: the full power budget from a point source, with the back face scattering
    r = eng.nsc_trace(prescription=doublet(dusty=True), wl=0.55, seed=7,
                      sources=[{"kind": "point", "position": [0, 0, -40], "direction": [0, 0, 1], "cone_deg": 8, "rays": 200000, "power": 1.0}],
                      detectors=[{"row": 3, "nx": 64}], far_field={"nx": 32, "max_deg": 30}, parallel="auto")
    d = r["detectors"][0]
    print("Part B  %d rays: on the detector %.4f (direct %.4f, ghost %.2e, scattered %.2e)" % (
        r["rays"], d["direct"] + d["ghost"] + d["scattered"], d["direct"], d["ghost"], d["scattered"]))
    print("Part B  veiling-glare ratio (ghost + scattered) / direct = %.2e" % ((d["ghost"] + d["scattered"]) / d["direct"]))

    # Part C: an LED spotlight by inverse design: ±35° into a uniform 80 mm disk at 300 mm, in N-BK7
    il = eng.illum_design(kind="lens", material=pt.catalog("N-BK7"), max_angle_deg=35, inner_radius_mm=4, vertex_mm=8,
                          target={"distance_mm": 300, "radius_mm": 80, "profile": "uniform"}, steps=400, terms=6, verify_rays=20000, seed=3)
    v = il["verify"]
    print("Part C  profile fit RMS %.1e mm; %.1f %% of the flux reaches the target plane, %.1f %% inside the disk; CV %.1f %%" % (
        il["fit_rms_mm"], 100 * v["detected"], 100 * v["inside_target"], 100 * v["uniformity_cv"]))
```

Expected output:

```text
Part A  coated: image 0.980, all ghosts 1.1e-04
Part A    0T 1T 2R 1T 0R 1T 2T     6.2e-05   footprint RMS 61 mm
Part A    0T 1R 0R 1T 2T           2.6e-05   footprint RMS 91 mm
Part A    0T 1T 2R 1R 2T           1.1e-05   footprint RMS 35 mm
Part A  uncoated: image 0.895, all ghosts 2.6e-03
Part B  200000 rays: on the detector 0.9814 (direct 0.9763, ghost 1.10e-04, scattered 5.00e-03)
Part B  veiling-glare ratio (ghost + scattered) / direct = 5.23e-03
Part C  profile fit RMS 2.8e-05 mm; 91.2 % of the flux reaches the target plane, 90.6 % inside the disk; CV 5.3 %
```
