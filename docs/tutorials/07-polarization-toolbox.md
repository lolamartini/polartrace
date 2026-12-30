# Tutorial 7: the polarization toolbox, start to finish

Polartrace has a solver for the inverse problems of polarization design: *which* waveplates, variable retarders (LCVRs) and rotators, at *which* angles, give the state or the retarder you need. This tutorial uses every part of it on real problems.

| Task | What it answers | Where |
| --- | --- | --- |
| Connect two states | Plate settings that take one polarization state to another | Polarization → *Polarization synthesis*, Task *Connect* |
| Decompose a retarder | A given retarder written as practical sequences (Q-H-Q, LCVR Euler angles, retarder + rotator), or its inverse as a compensator | Task *Decompose* |
| Design an achromatic retarder | Azimuths of N plates that act as one retarder across a band | Task *Design an achromatic retarder* |
| Compensate this design | Plates that cancel the design's chief-ray retardance, or restore one state; the residual over the pupil | Task *Compensate this design* |
| Geometric phase | Solid angle and Pancharatnam phase of a loop of states | Task *Geometric phase* |

Each solution comes with:

- its settings, error, and Jones and Mueller matrices;
- its path on the sphere;
- its sensitivity to plate rotation and to retardance error;
- with a band, its error across the band;
- for state-to-state problems, its geometric phase.

The same command is `pol_synth` in scripts and in Python.

## Step 1: open the solver and read its layout

Press Ctrl K, type `synth`, and press Enter, or choose Polarization → view *Polarization synthesis: retarder solver*. The view has four parts:

- **Problem (right):** the task, the states or target, the band, and the element sequences, one per line, for example `QWP HWP QWP` or `LCVR0 LCVR45`. Blank means the defaults listed in the box.
- **Sphere (left):** the selected solution. Each element's arc is drawn in its own color, with a square at its fast axis (rotators use S₃). Rings mark the start, dots the end, and a diamond the target. Drag to rotate.
- **Tiles:** the target, the error, the geometric phase, the sensitivity, and the band error of the selected solution.
- **Table:** every sequence with all of its settings. Unreachable sequences show their closest setting. Click a row to draw it.

States can be typed as names (H, V, D, A, R, L), as `s₁ s₂ s₃`, or as `ψ°/χ°` (azimuth/ellipticity). R is S₃ = +1, which is (1, −i)/√2 in this engine's convention.

## Step 2: connect two states

To turn horizontal light into an ellipse at azimuth 30° and ellipticity 10°, set From to `H`, To to `30/10`, and Band to `500–600`.

```python
r = eng.pol_synth({"mode": "connect", "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10},
                   "templates": [["QWP", "HWP"]], "band": [0.5, 0.6], "wl": 0.55})
```

The solver finds four QWP → HWP settings. The best is QWP at 100° then HWP at 20°. The quarter-wave plate's azimuth sets the ellipticity, and the half-wave plate turns the ellipse to 30°. Across the band it wanders by 6.5° on the sphere; the other three settings reach 10–12°.

## Step 3: choose between solutions, not just find one

For H → right circular across 500–600 nm, the default sequences give:

| Sequence | Setting | Axis sensitivity (°/°) | Band error | Geometric phase |
| --- | --- | --- | --- | --- |
| QWP | 45° | 2.00 | 9.0° | 0° |
| LCVR@45° | 270° of retardance | 2.00 | 9.0° | 0° |
| QWP → HWP | one of a family | 2.00 | 9.3° | depends on the HWP |
| **HWP → QWP** | best of its settings | 4.47 | **1.2°** | −17.9° |
| HWP alone, rotator alone, LCVR@0° | not reachable | — | — | closest error 90° |

The single QWP is the obvious answer, but HWP → QWP is seven times more achromatic: the half-wave plate's chromatic error partly cancels the quarter-wave plate's. It is also 2.2 times more sensitive to how accurately the plates are clocked.

The table gives you both numbers, so the choice can follow your spec. LCVR@0° is unreachable because H is its eigenstate: a retarder never moves its own fast-axis state.

## Step 4: continuous families and the geometric phase

H → R with QWP → HWP is a one-parameter family (the table says *1-parameter family*). A QWP at 135° makes left-circular light, and a half-wave plate at any angle flips it to right-circular. The output state is the same for every HWP angle, but the geometric phase is not:

| HWP azimuth | 6.7° | 20° | 40° | 60° | 80° | 100° | 120° | 140° |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Geometric phase | 76.7° | 50° | 10° | −30° | −70° | −110° | −150° | 170° |

The phase is 90° − 2θ\_HWP: turning the half-wave plate by θ shifts the phase of the circular output by 2θ. That is the Pancharatnam phase shifter, read straight off the table. It is how geometric-phase (Pancharatnam–Berry) devices and achromatic phase shifters in interferometers work. To build one as a metasurface, Polarization → *Form birefringence and metasurfaces* gives the etch depth for a half-wave grating (Tutorial 9).

## Step 5: your own parts — custom sequences and bounded variable retarders

Type sequences one per line using these elements:

- `QWP`, `HWP`, `plate:120` (any retardance) with a free azimuth;
- `LCVR0`, `LCVR45`, or `LCVR@22.5` with a free retardance at a fixed axis;
- `retarder` (both free) and `rotator`.

In Python, an element can also be an object with `min_deg` and `max_deg`, for a real LCVR's range. With LCVRs limited to 0–300°, H → 30°/10° gives:

| Sequence | Settings | Band error | Retardance sensitivity (°/%) |
| --- | --- | --- | --- |
| LCVR@0° → LCVR@45° | not reachable (H is LCVR@0°'s eigenstate, so the first cell does nothing) | — | — |
| LCVR@45° → LCVR@0° | 61.98°, 67.20° | 8.7° | 0.86 |
| LCVR@45° → LCVR@0° | 298.02°, 247.20° | 34.5° | 3.69 |
| LCVR@22.5° → LCVR@67.5° | 249.88°, 63.84° | 18.1° | 1.87 |

Both LCVR@45° → LCVR@0° settings are exact, but the low-retardance one is four times better on both counts. When a cell can drive either way, choose the shorter path; the table's *Path* column shows it. To see what voltage gives a retardance, model the cell itself in Polarization → *Liquid-crystal cell*.

```python
L = lambda a: {"type": "linear", "retardance_deg": "free", "axis_deg": a, "min_deg": 0, "max_deg": 300}
r = eng.pol_synth({"mode": "connect", "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10},
                   "templates": [[L(45), L(0)]], "band": [0.5, 0.6], "wl": 0.55})
```

## Step 6: write any retarder as an Euler sequence

Set Task to *Decompose* and enter δ = 120°, fast axis ψ = 10°, χ = 15°. The tiles report the target as linear 97.18° at 30.45° plus a rotation of −40.89°. The table solves every default sequence:

| Sequence | Settings (one of two) |
| --- | --- |
| QWP → HWP → QWP | 75.45°, 79.30°, 34.55° |
| LCVR@0° → LCVR@45° → LCVR@0° | 114.00°, 60.44°, 355.29° of retardance |
| linear retarder → rotator | 97.18° at 30.45°, then 139.11° (= −40.89°) |
| single linear retarder | not reachable (closest error 51.3°) |

Other ways to use it:

- **A measured part:** paste its Jones matrix (`jones`), or a measured Mueller matrix (`mueller`), whose retarder part is taken by Lu–Chipman decomposition.
- **Compensator:** *Solve for: its inverse* gives the plates that undo the target.
- **Probe state:** sets which state's path is drawn.
- **Re-expressing a stack:** `sequence` writes an existing stack in another form, for example what Q-H-Q equals a given three-LCVR setting.

## Step 7: achromatic retarders — plates, crystals, and orders

Set Task to *Design an achromatic retarder*. Zero-order half-wave plates over 450–650 nm give:

| Stack | Worst operator error across the band |
| --- | --- |
| 1 half-wave plate | 40.0° |
| 3 plates at 29.71°, 150.29°, 29.71° (Pancharatnam's symmetric design) | 8.69° |
| 5 plates | 1.67° |
| 7 plates | 0.24° |

An even number of half-wave plates is a rotator at λ₀, never a half-wave plate.

For an **achromatic quarter-wave plate**, use plates `90, 180, 90`. The fitted azimuths are 45.23°, 157.98°, 45.23°, and the worst error falls from 20.0° to 11.7°.

Real plates can be modeled two ways:

- **Crystal dispersion:** `plate: {no, ne}` uses a crystal's own Δn(λ). Quartz (`main/SiO2/Ghosh-o` and `-e`) disperses more than 1/λ, so the same design reaches 13.4°, against 22.7° for one quartz plate.
- **Multi-order plates:** `order: 3` makes the stack useless across a band: 153.8° against 180°. Multi-order plates belong in narrow-band systems only.

The band plot under the sphere compares the stack with a single plate across the band.

## Step 8: compensate a real design

Load a design with a metal fold, set Task to *Compensate this design*, and leave *Keep this state* blank. The solver reads the chief ray's Jones matrix and solves for R\_comp R\_sys = I.

For a lens and a bare 45° silver fold at 633 nm, the chief ray shows 156.36° of retardance in the local basis (the reflection's 180° is included). A Q-H-Q compensator at 45°, 84.09°, 45° cancels it exactly for the chief ray. Across the converging beam (about f/3) 6.6° RMS remains, 12.4° at the edge, because that part varies across the pupil and no uniform plate can remove it. In a collimated beam the residual is zero (validation SYN-10).

If only one input must survive, for example linear at 30°, enter it in *Keep this state*. The solver restores that state instead of canceling everything, usually with fewer elements, and the table adds the state error over the pupil. In the full optimizer, the *Output polarization state* target does the same for every ray at once, with tilts, decenters, or crystal angles free.

## Step 9: geometric phase of any loop

Set Task to *Geometric phase* and list states around a loop. H → D → R encloses an octant, Ω = π/2, so the Pancharatnam phase is −45°. Every *Connect* solution also reports the phase of its own loop, closed by the geodesic back to the start, as Step 4 showed.

## Step 10: automate and verify

- **Script tab:** *Q-H-Q settings for every polarization state* sweeps the target ellipticity and plots both plate azimuths. *Achromatic half-wave plate: error against the number of plates* reproduces the Step 7 table.
- **Python:** `python/examples/polarization_synthesis.py` runs Steps 2, 6, 7, and 9.
- **In the system:** once you have chosen a stack, check it in the full design. The Poincaré-sphere view follows a ray surface by surface, and the Jones pupil and *Pupil maps* show what changes across the aperture.
- **Trust:** validation SYN-1…SYN-10 checks the element conventions against the Mueller calculus and the textbook settings (QWP at 45°, HWP at θ/2). It also checks that Q-H-Q and the LCVR Euler sequence reach 20 random retarders, the octant's −45°, the Pancharatnam half-wave plate, and the fold compensator. The solver treats plates as ideal (no loss, no reflections between plates) and rotators as achromatic.

## Run this tutorial from Python

Every step that calls the solver, as one script: `python/examples/tutorials/t07_polarization_toolbox.py` (set up as in Tutorial 1). Step 4 (reading the sphere) has no request of its own. `pol_synth` takes a dict when a field is called `from`, a Python keyword. It runs in under a second.

```python
"""Tutorial 7: the polarization toolbox (pol_synth), start to finish.

Connect two states, choose between solutions, bounded LCVRs, Euler decompositions, achromatic retarders,
a compensator for a real design with a silver fold, and the geometric phase of a loop.
Run:  python t07_polarization_toolbox.py
"""
import polartrace as pt


def setting(e):
    """One element's settings, as the solver's table shows them."""
    if e["type"] == "rotator":
        return "rotator %.2f°" % e["rotation_deg"]
    free_ret, free_axis = e.get("free", [False, True])
    if free_ret and not free_axis:
        return "%s %.2f°" % (e["label"], e["retardance_deg"])
    if free_ret and free_axis:
        return "%.2f° at %.2f°" % (e["retardance_deg"], e["axis_deg"])
    return "%s @ %.2f°" % (e["label"], e["axis_deg"])


with pt.Engine() as eng:
    # Step 2: connect H to an ellipse at 30° azimuth, 10° ellipticity, over 500-600 nm ("from" is a keyword: pass a dict)
    r = eng.pol_synth({"mode": "connect", "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10},
                       "templates": [["QWP", "HWP"]], "band": [0.5, 0.6], "wl": 0.55})
    t = r["templates"][0]
    print("Step 2  QWP → HWP: %d settings" % t["found"])
    for s in t["solutions"]:
        q, h = s["elements"]
        print("Step 2    QWP @ %6.2f°, HWP @ %6.2f°: band error %.1f°" % (q["axis_deg"], h["axis_deg"], s["chromatic"]["max_deg"]))

    # Step 3: choose between solutions: H to right circular with the default sequences
    r = eng.pol_synth({"mode": "connect", "from": "H", "to": "R", "band": [0.5, 0.6], "wl": 0.55})
    shown = ["QWP", "LCVR@45°", "QWP → HWP", "HWP → QWP", "HWP", "rotator", "LCVR@0°"]
    for t in sorted((t for t in r["templates"] if t["template"] in shown), key=lambda t: shown.index(t["template"])):
        if t["reachable"]:
            s = min(t["solutions"], key=lambda s: s["chromatic"]["max_deg"])  # the most achromatic of its settings
            print("Step 3  %-10s axis sensitivity %.2f°/°, band error %.1f°, geometric phase %.1f°%s" % (
                t["template"], s["axis_sensitivity_deg_per_deg"], s["chromatic"]["max_deg"], s["geometric_phase_deg"],
                " (%d-parameter family)" % t["family_dim"] if t["family_dim"] else ""))
        else:
            print("Step 3  %-10s not reachable (closest error %.0f°)" % (t["template"], t["closest"]["error_deg"]))

    # Step 5: bounded variable retarders (LCVRs limited to 0-300°)
    L = lambda a: {"type": "linear", "retardance_deg": "free", "axis_deg": a, "min_deg": 0, "max_deg": 300}
    r = eng.pol_synth({"mode": "connect", "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10},
                       "templates": [[L(0), L(45)], [L(45), L(0)], [L(22.5), L(67.5)]], "band": [0.5, 0.6], "wl": 0.55})
    for t in r["templates"]:
        for s in (t["solutions"] if t["reachable"] else []):
            print("Step 5  %-24s %s: band error %.1f°, retardance sensitivity %.2f°/%%" % (
                t["template"], ", ".join("%.2f°" % e["retardance_deg"] for e in s["elements"]), s["chromatic"]["max_deg"], s["retardance_sensitivity_deg_per_pct"]))
        if not t["reachable"]:
            print("Step 5  %-24s not reachable" % t["template"])

    # Step 6: write a retarder (120°, fast axis 10°, ellipticity 15°) as Euler sequences
    r = eng.pol_synth(mode="decompose", retarder={"retardance_deg": 120, "azimuth_deg": 10, "ellipticity_deg": 15}, max_solutions=1)
    tg = r["target"]
    print("Step 6  target = linear %.2f° at %.2f° plus a rotation of %.2f°" % (tg["linear_retardance_deg"], tg["linear_axis_deg"], tg["rotation_deg"]))
    for t in r["templates"]:
        print("Step 6    %-30s %s" % (t["template"], " → ".join(setting(e) for e in t["solutions"][0]["elements"]) if t["reachable"]
                                     else "not reachable (closest error %.1f°)" % t["closest"]["error_deg"]))

    # Step 7: achromatic half-wave plates over 450-650 nm, and an achromatic quarter-wave plate
    for n in (1, 3, 5, 7):
        r = eng.pol_synth(mode="achromat", target={"retarder": {"retardance_deg": 180, "azimuth_deg": 0}},
                          band=[0.45, 0.65], wl=0.55, plates=n, retardance_deg=180, max_solutions=1)
        s = r["solutions"][0]
        print("Step 7  %d half-wave plate%s at %s: worst error %.2f°" % (n, "s" if n > 1 else "", ", ".join("%.2f°" % e["axis_deg"] for e in s["elements"]), s["band"]["max_deg"]))
    r = eng.pol_synth(mode="achromat", target={"retarder": {"retardance_deg": 90, "azimuth_deg": 0}},
                      band=[0.45, 0.65], wl=0.55, plates=3, retardance_deg=[90, 180, 90], max_solutions=1)
    s = r["solutions"][0]
    print("Step 7  QWP from 90/180/90 plates at %s: worst error %.1f° (one plate %.1f°)" % (
        ", ".join("%.2f°" % e["axis_deg"] for e in s["elements"]), s["band"]["max_deg"], r["single_plate"]["max_deg"]))

    # Step 8: compensate a real design: a lens at about f/3 and a bare 45° silver fold, at 633 nm
    fold = pt.prescription([
        pt.row(51.68, 6.0, pt.catalog("N-BK7"), 20),
        pt.row(None, 30.0, pt.AIR, 20),
        pt.row(None, -60.0, pt.constant(0.13, 3.3), 30, mirror=True, tilt=[45, 0, 0], follow="Fold"),
        pt.row(None, 0.0, pt.AIR)], name="Lens and silver fold")
    r = eng.pol_synth(mode="compensate", prescription=fold, wl=0.633, source=pt.collimated(16.0), n=11,
                      templates=[["QWP", "HWP", "QWP"]], max_solutions=1)
    t = r["templates"][0]
    s = t["solutions"][0]
    print("Step 8  chief-ray retardance %.2f°; Q-H-Q at %s cancels it; over the f/3 pupil RMS %.1f°, max %.1f° remain" % (
        r["system"]["retardance_deg"], ", ".join("%.2f°" % e["axis_deg"] for e in s["elements"]), s["pupil_after"]["retardance_rms_deg"], s["pupil_after"]["retardance_max_deg"]))

    # Step 9: the geometric phase of the octant loop H → D → R
    print("Step 9  Pancharatnam phase of H → D → R: %.2f°" % eng.pol_synth(mode="geometric_phase", states=["H", "D", "R"])["geometric_phase_deg"])
```

Expected output:

```text
Step 2  QWP → HWP: 4 settings
Step 2    QWP @ 100.00°, HWP @  20.00°: band error 6.5°
Step 2    QWP @ 100.00°, HWP @ 110.00°: band error 10.3°
Step 2    QWP @ 170.00°, HWP @ 100.00°: band error 11.8°
Step 2    QWP @ 170.00°, HWP @  10.00°: band error 14.4°
Step 3  QWP        axis sensitivity 2.00°/°, band error 9.0°, geometric phase 0.0°
Step 3  LCVR@45°   axis sensitivity 2.00°/°, band error 9.0°, geometric phase 0.0°
Step 3  QWP → HWP  axis sensitivity 2.00°/°, band error 9.3°, geometric phase 10.0° (1-parameter family)
Step 3  HWP → QWP  axis sensitivity 4.47°/°, band error 1.2°, geometric phase -17.9° (1-parameter family)
Step 3  HWP        not reachable (closest error 90°)
Step 3  rotator    not reachable (closest error 90°)
Step 3  LCVR@0°    not reachable (closest error 90°)
Step 5  variable retarder @0° → variable retarder @45° not reachable
Step 5  variable retarder @45° → variable retarder @0° 61.98°, 67.20°: band error 8.7°, retardance sensitivity 0.86°/%
Step 5  variable retarder @45° → variable retarder @0° 298.02°, 247.20°: band error 34.4°, retardance sensitivity 3.69°/%
Step 5  variable retarder @22.5° → variable retarder @67.5° 249.88°, 63.84°: band error 18.1°, retardance sensitivity 1.87°/%
Step 6  target = linear 97.18° at 30.45° plus a rotation of -40.89°
Step 6    QWP → HWP → QWP                QWP @ 75.45° → HWP @ 79.30° → QWP @ 34.55°
Step 6    QWP → QWP → HWP                QWP @ 75.45° → QWP @ 124.04° → HWP @ 79.30°
Step 6    LCVR@0° → LCVR@45° → LCVR@0°   LCVR@0° 114.00° → LCVR@45° 60.44° → LCVR@0° 355.29°
Step 6    LCVR@45° → LCVR@0° → LCVR@45°  LCVR@45° 355.59° → LCVR@0° 111.62° → LCVR@45° 58.73°
Step 6    retarder → rotator             97.18° at 30.45° → rotator 139.11°
Step 6    retarder                       not reachable (closest error 51.3°)
Step 6    HWP → HWP                      not reachable (closest error 97.2°)
Step 7  1 half-wave plate at 0.00°: worst error 40.00°
Step 7  3 half-wave plates at 29.71°, 150.29°, 29.71°: worst error 8.69°
Step 7  5 half-wave plates at 0.38°, 128.06°, 22.73°, 23.83°, 128.78°: worst error 1.67°
Step 7  7 half-wave plates at 3.56°, 80.20°, 16.00°, 154.52°, 122.88°, 26.58°, 28.89°: worst error 0.24°
Step 7  QWP from 90/180/90 plates at 45.23°, 157.98°, 45.23°: worst error 11.7° (one plate 20.0°)
Step 8  chief-ray retardance 156.36°; Q-H-Q at 45.00°, 84.09°, 45.00° cancels it; over the f/3 pupil RMS 7.0°, max 13.4° remain
Step 9  Pancharatnam phase of H → D → R: -45.00°
```
