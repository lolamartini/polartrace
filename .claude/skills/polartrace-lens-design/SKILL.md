---
name: polartrace-lens-design
description: Design, optimise, tolerance and hand over optical systems (camera lenses, doublets, triplets, mirrors, polarization-critical paths) with the Polartrace engine. Use when the user asks to design or improve a lens, check an optical design against a spec, tolerance it, or analyse polarization, ghosts, MTF or coatings, and the Polartrace MCP tools (new_design, evaluate, optimize, …) or the polartrace Python package are available.
---

# Lens design with Polartrace

Use the Polartrace MCP tools: `help`, `new_design`, `create_design`,
`load_design`, `show_design`, `edit_design`, `undo`, `copy_design`,
`evaluate`, `compare_designs`, `optimize`, `tolerance`, `run_command`,
`save_design`, `write_report`. If they are not connected, use the same
methods from Python: `from polartrace.agent import Workspace`
(`ws.new`, `ws.edit`, `ws.evaluate`, `ws.optimize`, …).

Units: mm, µm (wavelength), degrees. Rows are numbered from 0; the last row is the image plane.

## Procedure

1. **Requirements first.** Turn every number in the brief into a requirement and
   store it with the design (`requirements` in `new_design`). Ask only for missing
   numbers that change the design (focal length, f-number, field, waveband); assume the
   rest and list your assumptions.
2. **Start.** Use `new_design` (singlet / achromat / triplet / paraboloid), or
   `load_design` for a file the user gives.
3. **Diagnose.** Run `evaluate` with `review: true`. Read the failing requirements
   and the top findings; each names the aberration, the worst row and the usual cure.
4. **Improve, one idea at a time.**
   * `optimize`: curvatures, then the image distance (thickness of the row before
     the image), then bounded air spaces. Always use `spot_weight: 1`; hold f with
     `efl: {value, weight}`, weight ≈ spot µm accepted / f error accepted (≈ 3000–5000).
   * Glass: `optimize` with `method: "global"` and a `glass` search. Find
     candidates with `run_command` `rii_catalog`.
   * Structure: use `copy_design`, insert an element with `edit_design`, optimise,
     then `compare_designs`. Keep the better design; `undo` reverts anything that
     made it worse.
5. **Tolerance** when the requirements pass: `tolerance` with radius 0.5 %,
   thickness 0.05 mm, decenter 0.02 mm, tilt 0.02°, index 0.0005, and 200 Monte
   Carlo trials. The Monte Carlo p90 must still meet the spot requirement.
6. **Hand over.** `save_design` and `write_report`. Reply with the
   requirement table (value and margin for each), the tolerance p90, your
   assumptions, and what you would try next.

For details call `help("playbook")` or one section, e.g. `help("playbook/4-optimise")`.
For a command's fields call `help("<command>")`, e.g. `help("mtf")`.

## Rules

* Look at the headline after every change; it lists failing requirements.
* Do not read big outputs into context: `run_command` answers are compacted.
  Use `save_to` for full data.
* Never change the beam radius to "fix" the f-number unless the brief's
  aperture changed; f-number follows the beam.
* Report honestly: if a requirement still fails, say by how much and why.
