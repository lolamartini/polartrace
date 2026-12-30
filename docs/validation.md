# How Polartrace's physics is checked

This page says what evidence there is that Polartrace computes the right
numbers, how strong each kind of evidence is, and where the evidence stops.
Every claim here can be reproduced with one command.

## Run it yourself

```bash
cargo build --release
./target/release/pt validate --out validation.html --json cases.json
```

`pt validate` prints one line per case and exits with an error if any case
fails. `validation.html` is the full report: every case with its reference,
tolerance and result, and the figures. `cargo test --release` runs the same
suite (`crates/pt-api/tests/validation.rs`). CI runs it on every push and keeps
the HTML report as a downloadable artifact of the run.

Today the suite has **490 cases in 69 groups, all passing**. A case passes when
`|computed − expected| ≤ tolerance` and the computed value is finite. Every case
states its tolerance, and the note explains what sets it (the method, the
sampling, or the digits of the published value).

## What a case compares against

The suite only counts a check when the expected value comes from somewhere
other than the code being tested. There are six kinds, from strongest to
weakest:

1. **Published results.** Numbers and curves printed in the literature, to the
   digits printed. Examples: Mansuripur's magneto-optic quadrilayer (ANI),
   Moharam & Gaylord grating efficiencies (GRT), Lu & Chipman's worked
   decomposition (DEC), glass makers' catalog indices (MAT, RII, AGF), and the
   classic benchmarks in CLS.
2. **Closed-form physics.** Formulas that are exact for the case: Fresnel, Airy,
   the thick-lens equation, the diffraction-limited MTF of a circular pupil,
   exact reflection at a conic, Gaussian-beam propagation. The **continuity
   sweeps** (SWP) check the formula at every sample of a fine sweep, not at one
   point.
3. **An independent implementation.** The same quantity computed by code
   written separately from the engine, from a textbook. XIM compares the
   engine's thin-film results with a characteristic-matrix code written in the
   validation module, on 300 random stacks and two full spectra, through both
   of the engine's thin-film solvers.
4. **Physical laws that any correct answer obeys.** Energy conservation,
   passivity, reciprocity, the Stokes relations, symmetry, scale invariance, and
   the uniqueness of the Lu–Chipman decomposition (INV, ROB). These are checked
   on seeded random inputs, so they reach cases nobody chose by hand.
5. **Two algorithms in the engine that must agree.** For example, anisotropic
   RCWA against the anisotropic thin-film solver for an unpatterned layer, or
   real rays against Seidel theory as the aperture shrinks (SWP-21 to SWP-23).
6. **Consistency and regression checks.** Results that must not change with the
   thread count (PAR) or the engine (the Rust/JavaScript conformance run, below).
   These show the program is deterministic. They do not show it is right.

## Coverage map

| Area | Groups | Cases | Kinds of evidence |
|---|---|---|---|
| Interfaces and thin films | FRE, PRT, ISO, ANI, COR, CF, CDS, XIM, part of SWP and INV | 79 | published, closed form, independent code, laws |
| Materials, dispersion, and absorption | MAT, RII, AGF, THM, TSW, ABS, part of SWP | 33 | published (catalog data), closed form |
| Ray tracing and first-order optics | TRC, RAY, FF, AST, GO, GRIN, part of SWP and INV | 42 | closed form, laws, published |
| Aberrations, image quality, and testing | ANA, PSF, ZRN, PAU, IMG, PCI, SEN, NAT, NUL, part of SWP | 51 | closed form, published, second algorithm |
| Polarization calculus | POL, DEC, DEP, POI, SYN, MEA, PMT, LC, part of INV | 77 | published, closed form, laws |
| Crystals and stress | BIR, CRF, ACT, STR, FB | 31 | closed form, published |
| Diffraction and beams | GRT, DOE, GB, FC, POP, PUL | 31 | published, closed form, second algorithm |
| Stray light and illumination | NSC, SPL, SCT, HSG, MODE, LUM, ILL, COL, GF, EYE | 36 | laws (power balance), closed form, published |
| Design tools | OPT, TOL, COST, ASM, STOP, SLM, ZMX, CAD, REQ | 35 | closed form, consistency |
| Optimizer operands, variables, and algorithms | OPD, ALG | 37 | closed form, independent recomputation, known optima |
| Numerical robustness | ROB, CLS, PAR | 25 | laws, published, consistency |

Each case is counted once. SWP and INV cases are counted in the row of their
subject. The HTML report lists every case.

## Continuity sweeps (SWP)

A single-point check can pass while the code jumps, picks the wrong branch of
a square root or loses a sign just beside it. These cases sweep an input
through its whole range, through the points where things go wrong, and
compare every sample with the closed form:

| Sweep | Samples | Worst deviation | Tolerance |
|---|---|---|---|
| Fresnel R and phase, air → glass, 0–89.9°, through Brewster's angle | 1,799 | 6e-16 (R), < 1e-13° | 1e-12, 1e-8° |
| Across Brewster's angle in 1e-7° steps | 201 | 3e-23 | 1e-15 |
| Glass → air through the critical angle, including the total-internal-reflection phases | 1,799 | 8e-16 (R), 3e-14° | 1e-12, 1e-8° |
| Across the critical angle in 1e-8° steps | 201 | 8e-12 | 1e-6 (√ singularity) |
| Metal (N = 0.2 + 3.4i), R and phase | 1,799 | 1e-15, 3e-14° | 1e-12, 1e-8° |
| One film, 0.3–2.0 µm, at 0° and 50° (Airy formula) | 1,701 × 2 | 1e-15 | 1e-12 |
| N-BK7, fused silica, N-SF11 against the published Sellmeier formulas over the full range, and normal dispersion at every step | 4,001 × 3 | 0 | 1e-12 |
| Quarter-wave mirrors, center reflectance | 2 | 2e-16 | 1e-13 |
| Conic mirror, K from −2 to 0.5 through the paraboloid, 9 ray heights (exact reflection) | 459 | 1e-13 mm | 1e-9 mm |
| Thick-lens power, front curvature through zero (flat) and the power through zero (afocal) | 121 | 1.5e-13 /mm | 1e-12 /mm |
| Real rays onto third-order theory as the aperture shrinks: ratio, order of convergence (2.001), paraxial limit | 12 heights | see report | |

The report plots these sweeps against the closed forms.

## Independent re-implementation (XIM)

A characteristic-matrix (Abelès) code is written in
`crates/pt-api/src/physics.rs` from Macleod's *Thin-Film Optical Filters*. It
shares no code with the engine. It is compared with the engine on 300 seeded random
stacks: 1–12 layers, absorbing layers in two of three, ambient and substrate
indices from 1 to 1.9, 0–85°, 0.4–1 µm, frustrated total internal reflection
included. The comparison runs twice:

* **Against the engine's isotropic solver** (XIM-1 to XIM-4). This solver uses the
  same method, so the comparison catches implementation errors: a wrong branch
  of a square root, a sign, the conversion from tangential to full field
  amplitudes. R and T agree to 5e-15, the phases of r and t to 9e-13°.
* **Against the engine's anisotropic solver** (XIM-7, XIM-8), a different method
  (Mansuripur's 4 × 4 eigenmodes with a 2 × 2 recursion). Each layer is entered
  as a biaxial crystal with three equal indices at a random orientation. Its
  eigenmodes are degenerate, which is hard for an eigenmode method. R and T
  agree to 6e-15, the phases to 7e-12°.

A 17-layer quarter-wave mirror swept over 1,701 wavelengths at 0° and 45° agrees
to 2e-14 (XIM-5, XIM-6).

## Randomized physical invariants (INV)

Seeded random inputs, the same on every run:

* R + T = 1 for lossless stacks (worst 1.3e-15), and 0 ≤ R, T ≤ 1 with
  absorption ≥ 0 for absorbing ones;
* reciprocity: T is the same from either side, absorbing stacks included
  (2e-15), R is the same from either side for lossless stacks, and it is *not*
  for absorbing stacks, as physics requires. This last check shows the test can
  tell the cases apart;
* 200 random physical Mueller matrices built as M_Δ M_R M_D: the Lu–Chipman
  decomposition recovers diattenuation, retardance, and depolarization to
  1e-13, multiplies back to M, and judges every one physical. A first draft of
  this test built some unphysical depolarizers by mistake, and the engine
  flagged exactly those;
* 320 random skew rays through 40 random aspheric systems: rotating the rays
  about the axis rotates the result (4e-15 mm), and scaling every length scales
  the result (7e-15 mm).

## The optimizer (OPD, ALG)

The optimizer is only as good as its merit function, so every operand is
checked against a value computed another way: the spot term against a
separate trace and its own centroids (with vignetted rays), EFL against
`first_order`, retardance, diattenuation, transmission, leak, and state error on
a 45° metal fold mirror against the Fresnel coefficients, and custom operands
(all six aggregates) against the command run directly. One-sided limits must
vanish when met, weights must act quadratically, operands must add, and
configurations must combine with their weights. Misspelt operands, weights and
bounds must be rejected rather than ignored.

Every kind of variable (curvature, thickness, conic, aspheric terms, tilt,
decenter, freeform terms, tied coating layers, crystal orientation) is written
back into the prescription by hand after a run with each algorithm; the
re-evaluated merit must equal the reported one to 1e-9.

Each algorithm (damped least squares with forward or central differences,
trust region, Nelder–Mead) must find K = −1 for a stigmatic mirror and the
third-order best-form singlet. A bounded two-layer AR coating started far
away tests bounds and global search: every method stays in bounds, and trust
region, Nelder–Mead, and every population search (differential evolution, the
gorilla troops optimizer, particle swarm, CMA-ES, basin hopping, simulated
annealing) reach the physical limit T = 0.957420. Each population search must
be reproducible for a seed and never lose its best member; differential
evolution and the gorilla troops must also reach the limit from another seed.

By default the optimizer traces with the faster batch tracer where it gives
the full tracer's answer: on a singlet the two must end at the same merit to
1e-9, and a lens with a birefringent coating, which the batch tracer cannot
trace with polarization, must fall back to the full tracer.

For coating design, the analytic thickness derivatives of every target
quantity (reflectance, transmittance, absorptance, retardance, diattenuation)
of a lossy stack with a silver layer at 40° must agree with central
differences to 1e-6. Needle optimization must grow a broadband AR coating
from a single layer to a mean reflectance below a fifth of what any single
layer can reach.

## Two engines, one answer

The browser workbench runs a JavaScript port of the engine.
`web/conformance.mjs` sends the same requests to both engines and compares
every number; the worst relative difference is about 1e-8. The validated
physics is therefore also the physics the app shows. The workbench's Verify
tab replays these cases on the user's own device.

## What the suite does not show

These are the known gaps, in rough order of importance:

1. **No comparison with commercial design software.** No case compares a full
   lens with the spot sizes, MTF, or ray data that Zemax OpticStudio or CODE V
   report for the same file. Zemax files import (ZMX), and the first-order data
   and Seidel sums agree with theory. A side-by-side on a few public sample
   designs would be the strongest single addition.
2. **No vendor data sheets for stock lenses.** The stock-lens catalog is
   built from formulas, not from vendor tables (Thorlabs, Edmund). Glass data
   is checked against published catalog values; lens EFL/BFL tables are not.
3. **No laboratory measurements.** All references are calculations or
   published calculations. MEA checks the fitting of measured Mueller data, but
   with synthetic data.
4. **External reference codes are not run in CI.** The thin-film comparison
   uses an independent implementation written here. Running an outside code
   (for example the MIT-licensed `tmm` package) is not yet part of CI, and
   neither are RCWA codes such as S4 or reticolo.
5. **Sweeps not yet covered:** crystal optic-axis angle against the index
   ellipsoid, RCWA convergence with the number of harmonics, Monte Carlo
   tolerance statistics against analytic distributions, and POP against
   Gaussian-beam theory along a whole focus scan.
6. **Model limits are not errors, but they matter.** Validation shows the
   models are computed correctly. It cannot show a model fits a physical
   situation (a fitted coating taper, staircase RCWA profiles, Lambertian housing
   walls, and so on).
   The [technical reference](technical-reference.md#17-assumptions-and-limitations)
   lists them.

## Adding a case

Physics changes come with a case (see `AGENTS.md`). Add it with
`rep.add(id, group, title, reference, unit, expected, computed, tolerance, note)`
in `crates/pt-core/src/validation.rs` or a `validation(rep)` function in
`crates/pt-api/src`. The reference names where the expected value comes from,
and the note says what sets the tolerance. Prefer a published number or a
closed form. For behavior over a range, sweep the input and compare every
sample.
