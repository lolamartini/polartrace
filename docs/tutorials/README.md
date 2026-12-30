# Polartrace workflow tutorials

Lola Rosa Martinez · 22 November 2026

Ten step-by-step workflows, one per page, from a specification to a released design. Each names the exact controls in the app and the engine request behind them, with the numbers this build produces. The formulas and assumptions behind every step are in the [technical reference](../technical-reference.md).

## The tutorials

Start with 1 if you are new; jump to 7–9 for polarization, measurement, and the specialized tools, or to 10 for the parts.

| # | Tutorial | What you learn | Time (approx.) |
| --- | --- | --- | --- |
| 1 | [Achromatic doublet](01-achromatic-doublet.md) | Specification to a toleranced design: glass substitution, coatings, Monte Carlo, cost-aware tolerances | 45 min |
| 2 | [Wide-field camera lens](02-wide-field-camera-lens.md) | A Cooke triplet: field aberrations, MTF on a sensor, compensators | 40 min |
| 3 | [Polarization-critical path](03-polarization-critical-path.md) | Fold-mirror retardance, a coating tuned to cancel it, polarization pupil maps | 30 min |
| 4 | [Taking over a Zemax design](04-taking-over-a-zemax-design.md) | Import, real glasses, stock-lens substitution, version history | 25 min |
| 5 | [Stray light and illumination](05-stray-light-and-illumination.md) | Ghosts, Monte Carlo scatter, an LED spotlight designed backwards | 30 min |
| 6 | [Automation](06-automation.md) | Scripts, the notebook, the Python package, batch studies, parallel runs | 30 min |
| 7 | [Polarization toolbox](07-polarization-toolbox.md) | Connecting states, Euler sequences, geometric phase, LCVRs, achromats | 50 min |
| 8 | [From the solver to the bench](08-from-the-solver-to-the-bench.md) | Tolerancing waveplates, AxoScan data, fitting films, sharing | 40 min |
| 9 | [Specify, stress-test, hand over](09-specify-stress-test-hand-over.md) | Requirements, thermal sweep, laser ghosts, the pin board, comparison, notebook, comments, specialized polarization tools | 45 min |
| 10 | [Designing the parts](10-designing-the-parts.md) | The element designer: diameters, chamfers and steps, manufacturability checks, 3D views, a drawing, STL, and DXF | 15 min |

The [release checklist](release-checklist.md) is the list to run before handing a design over.

## How to use these tutorials

Each tutorial follows the loop an optical engineer runs on a real job: **specify → start → analyze → improve → tolerance → document**. Every step is given twice:

- **In the app:** the tab and control to use. Tabs are grouped as Build (Lens, Rays, Materials, Coatings, Gratings), Analyze (Spots, Analysis, Polarization, Ghosts, Thermal & laser), Improve (Specs, Optimize, Tolerance) and Tools (Script, Verify). **File** has New, Open, Save, Import Zemax, Export for Python/CLI, CAD export, Design report, Version history, and Share.
- **In Python:** the same request through the `polartrace` package. Every engine command is a method of `Engine`, taking the request's fields as keyword arguments.

```python
import polartrace as pt
with pt.Engine() as eng:                     # native module, else the pt binary
    d = eng.design_start(kind="achromat", efl=100, fno=5, field_deg=1)
    print(d["spots"])                         # same JSON the app receives
```

**Getting around.**

- **Command palette:** Ctrl K (⌘ K on a Mac) or `/`, a few letters (`mtf`, `poincare`, `synth`, `thermal`) and Enter. It jumps to any tab, view, or example and runs every File action.
- **Examples** (top right) opens a searchable gallery, grouped by the tab each example opens on.
- **The status bar** shows whether the design is saved, its EFL, f-number, wavelengths and, once you set requirements, how many pass.
- **Pin board:** the pin button on a picture's panel copies it, with its numbers and design, to the Board tab, so views from different examples can be compared side by side.
- **Number fields:** ↑ and ↓ nudge the last digit you typed (Shift ×10, Alt ÷10).
- **Deep links:** `#example=<name>`, `#tab=<id>` and `#view=<view>` in the address open a starting point.

**Conventions.**

- Lengths in mm, wavelengths in µm, spot sizes shown in µm.
- A row is one surface plus the gap after it. Rows count from 1 in the app and from 0 in JSON.
- The default spectrum is F, d, C (486.1, 587.6, 656.3 nm), with d primary.
- **Diffraction-limited** means RMS spot ≤ the Airy radius reported with each spot.
- Results are deterministic: with the seeds shown, your numbers match the tutorials to the digits given.

**Tip:** save a version (File → Version history → Save version) before each “improve” step, so **Specs → Compare designs** can show what changed.

## Every tutorial as a Python script

Each tutorial ends with **Run this tutorial from Python**: one self-contained script that makes the same requests as the app and prints the numbers the tutorial quotes, followed by the output to expect. The scripts are in `python/examples/tutorials/` (`t01_achromat.py` … `t10_elements.py`). To run them:

```sh
cargo build --release          # the engine, once
pip install ./python           # or: export PYTHONPATH=$PWD/python
mkdir run && cd run
python ../python/examples/tutorials/t01_achromat.py
```

They need nothing else: designs, data files, and the Zemax file are written by the scripts themselves, into the folder you run them from. All ten together take under a minute; Tutorial 2's global searches are most of it. Use them as starting points for your own studies, or as regression checks: a script that prints different numbers after an engine change is worth a look.

`python/examples/tutorials/run_all.py` runs all ten in a scratch folder and compares each output with the copy in `expected/`, line by line; it exits with an error if any differ, so it can go straight into a CI job. `run_all.py t03 t08` checks a few, and `--write` stores the current output as the new reference.
