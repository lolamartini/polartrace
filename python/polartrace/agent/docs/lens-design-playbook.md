# Lens-design playbook for agents

How to take a lens-design job from a brief to a delivered design with the
Polartrace tools. Written for an AI agent using the MCP server (tool names in
`code`); the same steps work from Python with `polartrace.agent.Workspace`,
whose methods have the same names (`new`, `edit`, `evaluate`, `optimize`, …).

Units: lengths mm, wavelengths µm, angles degrees, coating thickness nm. Rows
are numbered from 0; the last row is the image plane. Spot sizes in metrics
are µm.

## The loop

1. Write the brief down as requirements.
2. Get a starting design.
3. Evaluate it with the review on, and read what fails.
4. Change one thing (an edit or an optimization), evaluate, keep or undo.
5. When the requirements pass, tolerance it.
6. Save it, write the report, and say what was traded off.

Keep each step small and look at the numbers after it. `edit_design` and
`optimize` already return the headline metrics after the change, so you rarely
need a separate `evaluate`.

## 1. Requirements

Turn every number in the brief into a requirement and store it with the
design (`requirements` in `new_design`, or `edit_design` with
`{op:"setting", field:"requirements", value:[…]}`). From then on every
headline says how many pass and which fail.

| Brief says | Requirement |
|---|---|
| focal length 100 mm ± 1 % | `{"metric":"efl_air_mm","min":99,"max":101}` |
| f/4 | `{"metric":"f_number","op":"<=","value":4.05}` |
| total length under 120 mm | `{"metric":"total_track_mm","op":"<","value":120}` |
| sharp across the field | `{"metric":"max_rms_spot_um","op":"<","value":X}` |
| diffraction-limited | `{"metric":"spot_to_airy","op":"<","value":1}` |
| distortion under 1 % | `{"metric":"distortion_pct","op":"<","value":1}` and `">"` -1 |
| good transmission | `{"metric":"transmission","op":">","value":0.95}` (fraction of rays through) |
| polarization preserved | `retardance_max_deg`, `diattenuation_max` (evaluate with `polarization:true`) |

Without a stated spot size, use the pixel pitch (a spot near one pixel), or
the Airy radius for a "diffraction-limited" lens. Ask the user only when a
number that changes the design is missing (focal length, f-number, field,
waveband); assume the rest and state the assumptions.

The waveband is the design's `wavelengths` (default F, d, C: 0.4861, 0.5876,
0.6563 µm). Set it with `{op:"setting", field:"wavelengths", value:[…]}` and
the primary with `field:"wl"`. The field of view lives in `source.fields`
([x°, y°] per field; use 0, 0.7 and 1.0 of the half field).

## 2. Starting point

`new_design` with `kind`:

| kind | for |
|---|---|
| `singlet` | one lens, slow (f/8+), narrow field, single wavelength |
| `achromat` | cemented doublet: color-corrected, ≤ ~2° field, f/4 and slower |
| `triplet` | Cooke triplet: ~±20° field, f/3.5–f/5 |
| `paraboloid` | a mirror (no color), on-axis |

It is already optimized for RMS spot at the focal length you give. For a
design the user supplies, use `load_design` (request JSON, workbench file or
Zemax `.zmx`), or `create_design` with rows you write.

A row is a surface and the gap after it: `{radius, thickness, material,
semi_diameter}`. `material` fills the gap after the surface ("N-BK7" for the
glass of a lens's first surface, "AIR" after its second). Flat surface:
`radius: null`. The stop is a row index (`stop`); `source.radius` is the beam
radius and must not exceed the first `semi_diameter`.

## 3. Read the evaluation

`evaluate` with `review:true` returns every metric, each requirement's margin,
and the engine's findings ranked by severity. The findings name the dominant
aberration and the row that contributes most, with the usual cure, for example:

* **Spherical aberration**: bend the lens, split the power over more elements,
  use higher-index glass, or put an asphere (`a4`) near the stop.
* **Axial color**: a crown–flint pair (achromat condition φ₁/V₁ + φ₂/V₂ = 0).
* **Field curvature (Petzval)**: negative power away from the stop, a field
  flattener near the image, high-index positive and low-index negative glasses.
* **Coma / astigmatism**: bend elements, move the stop, use symmetry about the stop.
* **Uncoated surfaces**: add an AR coating (see step 4).

`spot_to_airy` < 1 means diffraction-limited. `rms_spot_refocused_um` much
smaller than `rms_spot_um` means the image distance is wrong; free the last
thickness.

## 4. Optimize

`optimize` writes the result into the design; `undo` takes it back.

Variables, in the order to try them:

1. Curvatures of every powered surface: `{"row":i,"param":"curvature"}`.
2. The image distance, i.e., the thickness of the row before the image:
   `{"row":n-2,"param":"thickness","min":…}`.
3. Air spaces, then glass thicknesses, with bounds that keep the lens
   buildable (`min` 0.5–1 mm for air, ~1.5 mm or 10 % of the diameter for glass).
4. Conics or aspheric terms (`conic`, `a4`, `a6`, … `a20`) only if the brief allows
   aspheres.

Operands: always `spot_weight: 1` (RMS spot in µm over all fields and
wavelengths) plus whatever must be held. Residuals are summed in their own
units (µm for spot, mm for lengths), so weight ≈ (spot µm you accept) / (error
you accept). To hold f within 1 µm against a 5 µm spot: `"efl":{"value":100,"weight":5000}`.
Limit the length with `"track_max":{"value":120,"weight":10}`.
Keep the lens buildable whenever thicknesses or strong curvatures are free:
`"min_center_glass":{"value":1.5,"weight":100}`, `"min_edge_glass":{"value":1,"weight":100}`,
`"min_center_air"` and `"min_edge_air"` (0.1–0.5 mm). A limit not met is in the
answer's `warnings`: raise its weight. `"field_weights":[1,1,2]` and
`"wavelength_weights"` favor some fields or wavelengths.

Anything else becomes a **custom operand**: any metric or command output,
e.g., distortion within ±0.8 %:
`"custom":[{"cmd":{"cmd":"metrics"},"path":"metrics.distortion_pct","agg":"maxabs","op":"max","value":0.8,"weight":30}]`.
`path` reads the command's own answer (check it once with `run_command`); `op`
is `target`, `min`, or `max`. The command gets the design's beam,
wavelengths and polarization unless it sets its own. If an operand yields nothing, `optimize` returns a warning,
because the operand then adds only a constant penalty.

**Algorithm.** `algorithm` picks the local method: `"dls"` (damped least
squares, the default and the safe choice), `"trust_region"` (dogleg: usually
fewer evaluations, better with active bounds), or `"nelder_mead"` (no
derivatives: for a handful of variables when the merit is noisy or kinked, e.g.
custom operands on Monte Carlo results; slow beyond ~10 variables). If progress
stalls close to the optimum, `options: {"jacobian": "central"}` gives more
accurate derivatives at twice the cost. With `method:"global"`, `algorithm` is
the polish of every start.

Keep the lens buildable while optimizing: bound glass thicknesses (`min`
≈ 1.5–2.5 mm), air gaps (`min` ≈ 1 mm) and the image distance (`min` = the
back clearance the mount needs, e.g., a C-mount's 17.5 mm flange distance).

Signs of trouble, and what to do:

* `merit` barely moved: you are in a local minimum. Try `method:"global"`
  (`options: {"starts": 8, "seed": 1}`, or for few, bounded variables
  `options: {"strategy": "differential_evolution", "seed": 1}`; `"cma_es"` adapts to correlated
  variables), or change the structure. For a coating, `coating_optimize` with `strategy: "needle"`
  changes the structure itself, adding layers where they lower the merit.
* A variable sits at its bound and nothing else moves: try
  `algorithm:"trust_region"`; damped least squares can stop at a bound that is
  only a local minimum.
* f drifted: raise the `efl` weight.
* A thickness ran to its bound: the bound is active; decide whether to relax
  it or add an element.
* Rays failing (`transmission` < 1): the lens became too steep or too small;
  raise the semi-diameters or bound the curvatures.

**Glass choice.** Glasses are not continuous variables; search them. Find
candidates with `run_command` `rii_catalog` (`{"query":"N-LAK","shelf":"specs"}`;
refractiveindex.info pages such as `specs/SCHOTT-optical/N-LAK9` work as
materials). Then `optimize` with `method:"global"` and
`options: {"glass": {"rows":[0], "candidates":[{"name":"N-LAK9","material":{"RiiDb":{"page":"specs/SCHOTT-optical/N-LAK9"}}}, …], "passes":1}}`.
The winner is applied when it improves the merit. Built-in catalog names:
AIR, N-BK7, N-SF11, N-SK16, N-F2, SIO2, MGF2, AL2O3, CALCITE-O/E, QUARTZ-O/E.

**Adding an element.** Use `copy_design` to make a variant, `edit_design` to
insert two rows (front surface with the glass, back surface with AIR) and
shorten the neighboring air gap, then optimize. Compare the variant with the
original using `compare_designs`, and keep the better one.

**AR coating.** A quarter wave of MgF₂ on a surface:
`{op:"set", row:i, field:"coating", value:{"name":"MgF2 AR","items":[{"Layer":{"medium":{"Iso":{"Catalog":{"name":"MGF2"}}},"thickness":{"Qwot":{"at_um":0.55}}}}]}}`.
Multilayers are designed with `run_command` `coating_optimize` (help('optimization')).

**Is it buildable?** `run_command` `drawing` lists every element's center and
edge thickness and its diameter. Edge thickness under ~1 mm (positive lenses)
or a center thickness under ~1 mm (negative lenses) needs a fix: bound that
thickness and re-optimize.

## 5. Polarization

Use this when the brief mentions polarization, a polarizer, a laser, a
display, a fold mirror, metal coatings, or high angles of incidence:

* `evaluate` with `polarization: true` adds `retardance_max_deg` and
  `diattenuation_max` (peaks over every field's pupil).
* `run_command` `jones_pupil` (one field) shows where in the pupil retardance
  and diattenuation arise; `pupil_decompose` fits them.
* Optimizer operands `retardance`, `diattenuation`, `leak`, or `state_error`
  hold them (help('optimization')).
* `pol_synth` designs waveplate sequences that map one state to another
  (help('pol_synth')).

## 6. Tolerance

`tolerance` with typical commercial tolerances:
`{"radius_frac":0.005,"thickness_mm":0.05,"decenter_mm":0.02,"tilt_deg":0.02,"index":0.0005}`
and `monte_carlo: {"trials":200,"seed":1}`. Focus is the compensator by default.

Read `worst` (the tolerances that matter), `rss_rise`, and the Monte Carlo
`p90`. The default criterion `rms_spot_um` is the RMS spot **averaged over
the fields**. Tolerance on what the brief asks for with `options`:
`{"criterion":"rms_spot_worst_um"}`, `"wavefront_rms_worst_waves"`, or
`{"criterion":"mtf","mtf_nu":50}` (then read `p10`: 90 % of builds are above it).
Add `element_decenter_mm` and `element_tilt_deg` for how whole lenses sit in the mount. A design whose p90 breaks the spec is not done: tighten only the
tolerances at the top of `worst` (`options: {"per_row":[{"row":r,"kind":k,"tol":t}]}`),
or desensitize the design (lower incidence angles on the sensitive surfaces,
or split their power). `run_command` `tolerance_cost` allocates tolerances
against a budget.

## 7. Hand over

* `save_design` writes `<name>.request.json`. The Polartrace workbench,
  `pt report` and the Python package all open it.
* `write_report` writes a printable HTML report.
* In your reply, give the requirement table with values and margins, the
  tolerance p90, every assumption you made, and what you would try next.
* Mechanical outputs: `run_command` `drawing` (element drawings and
  dimensions), `cad_export` (STEP, STL, 3MF, OBJ; give `save_to`), `export_zmx` (a Zemax
  .zmx; give `save_to`).

## Save context

* `show_design` is short; `run_command` answers are compacted. Arrays are
  summarized as min/max/mean.
* Need the full numbers (a ray table, an MTF curve)? Pass `save_to` and read
  the file selectively.
* Read help one section at a time: `help()` for the index, `help("mtf")` for a
  command.
* Evaluate after a batch of related edits, not after each one; `edit_design`
  takes a list.

## Pitfalls

* Optimizing before the requirements are set, then judging by eye.
* Freeing every thickness at once with no bounds: lenses go to zero thickness
  or the track explodes.
* Hitting the f-number by shrinking the beam: `f_number` follows
  `source.radius`. Change the beam, not the lens, for a different f/#.
* Forgetting that `efl_mm` is the image-space value n′/Φ; with the image in
  air, it equals `efl_air_mm`.
* A mirror's `material` is its substrate (aluminum, silver); a mirror of AIR
  reflects nothing.
* Renumbering: inserting or deleting rows shifts the row numbers that follow.
  Re-read `show_design` before writing more variables.
