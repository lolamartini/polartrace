# Polartrace

A Rust engine for 3-D polarization ray tracing: every ray carries its position,
propagation vector and wavelength, and every surface interaction records the
polarization ray tracing (PRT) matrix, Jones and Mueller matrices and their
cumulative products.

It comes with a browser workbench (`web/`, built to one offline HTML file), a command-line tool, a Python
package (`python/`) and a physics validation suite. **AI agents:** read `docs/agent-spec.md`, a compact
reference to the request format and every command.

## Quick start

```sh
cargo test --release                 # engine tests; `pt validate` runs the physics validation suite (214 cases)
cargo run --release --bin pt -- validate --out report.html
cargo run --release --example pancake
cargo run --release --bin pt -- coating examples/reflective_polarizer.json --wl 0.55 --aoi 20 --n-in 1.57 --n-out 1.57
cargo run --release --bin pt -- trace examples/singlet.json --ray 0,5,-10,0,0,1 --wl 0.5876
```

From Python (see `python/README.md`):

```sh
pip install -e python && python python/examples/image_contrast.py
```

## Layout

| Path | Contents |
|---|---|
| `crates/pt-core/src/prt.rs` | (s,p,k) bases, PRT and Q matrices, Snell/reflect |
| `crates/pt-core/src/polarization.rs` | Jones→Mueller, diattenuation, retardance, ellipse |
| `crates/pt-core/src/material.rs` | dispersion models, RefractiveIndex.info YAML loader |
| `crates/pt-core/src/thinfilm/isotropic.rs` | Macleod characteristic-matrix solver |
| `crates/pt-core/src/thinfilm/anisotropic.rs` | Mansuripur 2×2 solver for arbitrary dielectric tensors |
| `crates/pt-core/src/thinfilm/coating.rs` | layer/repeat/QWOT stack description, JSON |
| `crates/pt-core/src/surface.rs`, `mesh.rs` | plane, conic, asphere, biconic, STL mesh + BVH |
| `crates/pt-core/src/system.rs` | sequential tracer, per-surface ray record |
| `crates/pt-core/src/analysis.rs` | first-order, spot, retardance, pupil maps |
| `crates/pt-core/src/validation.rs` | literature comparison cases |
| `reference/berreman_4x4.py` | independent Berreman 4×4 reference (numpy/scipy) |
| `data/rii/` | sample RefractiveIndex.info entries (CC0) used by tests |

## Conventions

* Time dependence `exp[i(k·r − ωt)]`, `N = n + iκ`.
* `ŝ = k̂×η/|k̂×η|`, `p̂ = k̂×ŝ`, `p̂′ = k̂′×ŝ`, with η oriented along the ray.
  At normal incidence `r_s = −r_p`.
* `P = O_out · diag(J,1) · O_in⁻¹`; Jones vectors are `(E_s, E_p)`.
* Wavelength in µm, film thickness in nm, geometry in mm.
* Coating layers are listed from the surface's front (the side met first by a
  ray travelling along the surface's local +z). Back-side hits reverse the
  stack and transform anisotropic tensors automatically.

## Defining a large stack

```rust
use pt_core::thinfilm::coating::*;
let rp = Coating::new("reflective polarizer")
    .repeat(200, |g| {
        g.layer(Medium::biaxial_in_plane(1.80, 1.57, 1.57, 0.0), Thickness::Qwot { at_um: 0.55 })
         .layer(Medium::index(1.57), Thickness::Qwot { at_um: 0.55 })
    });
```

## Loading RefractiveIndex.info

Since 0.28 the whole refractiveindex.info database (catalog-nk.yml: 3 576 pages,
CC0) is embedded in both engines: a material `{"RiiDb": {"page": "main/SiO2/Malitson"}}`
needs no files (see the 0.28 changes). Single YAML files can still be read:

```rust
use pt_core::material::{Catalog, Material};
let sio2 = Material::from_rii_file("database/data/main/SiO2/nk/Malitson.yml")?;
let mut cat = Catalog::new();
cat.load_rii_dir("database/data")?;          // whole database, keyed by relative path
```

## Workbench UI (browser, tablet-friendly)

`web/dist/index.html` is a single self-contained file: open it in Chrome on an
Android tablet (or any desktop browser). Tabs: Lens (3-D layout, surface
editor, per-ray inspector), Spots, Rays (ray data table and CSV), Analysis, Optimize, Tolerance, Coatings, Gratings (stack editor with R/T plots),
Polarization (pupil maps, spot diagram), Materials, Verify.

```sh
python3 web/build.py            # assemble web/dist/index.html
node web/conformance.mjs        # JS engine vs Rust engine (needs target/release/pt)
```

The UI talks to the engine through one JSON API (`crates/pt-api`, also
available as `pt api` on the command line). Two interchangeable back ends:

* **JavaScript port** (`web/engine.js`) — what the shipped file uses. It is
  checked against the Rust engine by `web/conformance.mjs` (545 requests, worst
  relative deviation ~7e-9; optimiser runs compared at 1e-4), and the app's Verify tab replays 395 of those
  cases on the device.
* **WebAssembly engine** — the Rust code itself. Not built in this drop
  (the wasm32 target could not be installed in the build environment). On a
  machine with rustup:

  ```sh
  rustup target add wasm32-unknown-unknown
  cargo build --release -p pt-api --target wasm32-unknown-unknown
  cp target/wasm32-unknown-unknown/release/pt_api.wasm web/
  python3 web/build.py          # embeds the wasm; the app then reports "Rust (WebAssembly)"
  ```
  This path is untested; run the Verify tab after building.

## Changes since 0.1.0

* **Fix:** coatings on curved surfaces were evaluated in the surface's vertex
  frame instead of the tangent frame at the ray intercept, so off-axis rays on
  coated curved surfaces got the normal-incidence coating response. Flat
  surfaces and all thin-film solver results were unaffected. Now covered by
  validation cases TRC-10 and TRC-11.
* Conic intersection now selects the vertex sheet explicitly.
* Diattenuation and retardance use better-conditioned formulas; retardance is
  NaN for a singular (polarizer) Jones matrix.

## Changes in 0.3.0

Added to both engines (Rust reference and JavaScript port) and to the app:

* Tilted and decentred surfaces with three axis rules per surface: unchanged,
  follows the tilt (coordinate break), or folds (reflection). Fold mirrors and
  total-internal-reflection prisms are now buildable from the prescription.
* Input polarization state (linear at an angle, right/left circular): per-ray
  throughput, the 3-D field after each surface, and output ellipse orientation
  and ellipticity. Pupil maps of throughput, ellipticity, orientation, and an
  ellipse map.
* Coating plots: absorptance and reflection/transmission phase.
* First-order EFL/BFL now work through folds (measured against the traced axis
  ray using the parallel-transport matrix). Sign: positive = converging.
* Spot coordinates are reported in the last surface's own frame.

## Changes in 0.4.0 — ghost paths

* `pt-core::nonseq`: a ray-splitting tracer. Prescription rows that describe the
  same surface are merged into physical surfaces with a medium on each side;
  every interface spawns a reflected and a transmitted branch, each with its own
  cumulative PRT matrix and flux, until it reaches the detector (the last row),
  leaves the system, or drops below a power threshold.
* API command `ghosts`: paths grouped by their sequence of interactions, with
  power, power relative to the nominal path, landing centroid and spot size, a
  representative polyline, and every detector arrival.
* App: Ghosts tab (path list, layout overlay, detector map).
* Test: the branch that follows the prescription carries exactly the power the
  sequential tracer reports.

Limits: surfaces are infinitely thin interfaces with no edges or housing, so
rays that miss an aperture simply leave; branches are added incoherently; a
mirror row is treated as the interface its coating and substrate describe.

## Changes in 0.5.0 — defining surfaces and rays

### Surfaces (prescription row fields, both engines)

| Field | Meaning |
|---|---|
| `kind` | `standard` (sphere/conic/even asphere), `biconic`, `polynomial`, `mesh` |
| `radius`, `conic`, `asphere` | standard surface; `asphere` = a4, a6, a8, … (any length) |
| `radius_x`, `conic_x` | biconic x section (`radius`/`conic` are the y section); a flat radius gives a cylinder |
| `poly` | XY polynomial terms `[i, j, a]` added to the `radius`/`conic` base: `z += a·xⁱ·yʲ` |
| `mesh` | triangles in the surface frame, nine numbers each (from STL in the app) |
| `aperture` | `{"Circular":{radius}}`, `{"Annular":{inner,outer}}`, `{"Rectangular":{half_x,half_y}}`, `{"Elliptical":{half_x,half_y}}` or `"None"`; overrides `semi_diameter` |
| `global` | `{"origin":[x,y,z], "tilt":[ax,ay,az]}`: absolute vertex and rotation `R = Rx·Ry·Rz`; `follow` still sets how the axis continues |

Biconic normals are now analytic. Mesh hits on shared edges and vertices go to
the triangle that comes first in the file, so both engines agree; the BVH box
test has a small slack so rays grazing a box corner are not lost.

### Rays (`trace`, `pupil`, `ghosts` requests)

```json
"wavelengths": [0.5876, 0.4861, 0.6563],
"source": {"kind": "collimated", "field": [0, 2], "radius": 10, "pattern": "grid", "n": 11}
"source": {"kind": "point", "position": [0, 2, -120], "radius": 8, "pattern": "fan_y", "n": 11}
"source": {"kind": "list", "rays": [{"r": [0, 1, -30], "k": [0, 0, 1], "wl": 0.486, "jones": [[1,0],[0,0]]}]}
```

`jones` is the input state on the transverse basis of `k` (`x′` = global x
projected perpendicular to k); `[[0,0],[0,0]]` marks a ray as unpolarized.
`first_order` accepts `object_z` and then also returns `image_distance` for an
on-axis point at that z. The app's ray list takes CSV lines
`x, y, z, kx, ky, kz[, wavelength nm[, polarization]]` with polarization
`unpol`, `x`, `y`, an angle in degrees, `rcp` or `lcp`.

### Validation

TRC-12 to TRC-16: a plano-cylindrical lens (EFL = R/(n−1) in y, no power in x),
an XY-polynomial paraboloid (zero spot), and a point source at the centre of
curvature of a sphere (rays return; paraxial image at C). New engine tests:
global vs relative placement, analytic biconic, polynomial sag and normals,
aperture shapes, and mesh vertex hits against brute force.

## Changes in 0.6.0 — fields, aperture stop, spot diagrams

* **Aperture stop**: `Prescription.stop` (row index). Sources with
  `"aim": "stop"` aim every ray so the pupil samples land on a grid across the
  stop (Newton iteration with a finite-difference Jacobian and step halving,
  traced through the system up to the stop with apertures removed; vignetting
  is applied by the full trace afterwards). Rays that cannot be aimed carry
  `"aimed": false`.
* **Several fields**: `source.fields` (collimated, degrees) or `source.points`
  (object points, mm); every ray reports `field_index`.
* **`stop_info`**: entrance-pupil diameter and position from real rays.
* **`spots`**: per field — chief-ray image height, centroid, RMS and geometric
  radius, per-wavelength RMS, image-space NA, Airy radius, vignetting, and the
  minimum-RMS focus shift. RMS² is exactly quadratic in a shift of a flat image
  surface, so the best focus has a closed form.
* **Aperture edges** are inclusive with a 1e-9 relative tolerance, so a ray aimed
  exactly at the stop rim is not lost to rounding (found by the cross-engine check).
* **Glasses**: SCHOTT N-SK16 and N-F2 added (catalogue files in `data/rii/`).
* **App**: "Aperture stop" toggle per surface; field angle and object point lists;
  "Rays fill" first surface or stop; rays coloured by field or wavelength; Spots
  tab; entrance pupil and f/# = EFL/EPD tiles; paraxial and best (min-RMS) focus
  buttons; field selectors on the Polarization and Ghosts tabs.
* **Validation**: MAT-6..9 (N-SK16, N-F2 n_d and ν_d), TRC-17/18 (entrance pupil
  of a stop behind a refracting surface vs paraxial theory), TRC-19/20 (best
  focus of a defocused paraboloid). Engine test: aimed rays meet the stop of a
  Cooke triplet where aimed at every field and wavelength.

The "Cooke triplet, three fields" example keeps classic thicknesses; its radii
were re-optimised with this engine (minimum polychromatic RMS over 0°, 14°, 20°
with EFL held near 50 mm). It is a demonstration, not a reference design.

## Changes in 0.7.0 — optimiser

* API command `optimize` (`crates/pt-api/src/optimize.rs`, mirrored in
  `web/engine.js`): damped least squares (Levenberg–Marquardt) with a
  finite-difference Jacobian in scaled variables, Marquardt damping, step
  halving through λ, and bounds by clamping.
  * Variables per row: `curvature`, `thickness`, `conic`, `a4`, `a6`, `a8`, with
    optional `min`/`max`.
  * Merit: RMS spot over every field and wavelength of the source (grid, aimed
    at the stop when the source says so) plus optional `efl` target and
    `track_max` limit. Failed rays count as 1 mm offsets. Clear apertures other
    than the stop can be ignored while optimising (default).
  * `max_iter` and `lambda` let a caller run one iteration at a time; the app
    does this in a Web Worker, so the page stays responsive and the merit is
    plotted live.
* App: Optimize tab (variable table with thickness bounds, spot weight, EFL and
  track targets, iterations, Stop and Undo, live log-merit chart).
* Validation (`pt validate` now appends pt-api cases): OPT-1/2 drive a
  defocused paraboloid to exact focus; OPT-3/4 bend a singlet at f/25 with EFL
  held at 100 mm and recover the third-order best-form shape factor
  q = 2(n²−1)/(n+2) = 0.714 (computed 0.711).
* The optimiser's results are compared between engines at 1e-4 relative: the
  finite-difference Jacobian divides the engines' ~1e-12 residual differences by
  a 1e-6 step. Everything else is still compared at 1e-8.

## Changes in 0.8.0 — polarization aberrations in the image

* API commands `jones_pupil` and `psf_matrix` (`crates/pt-api/src/psf.rs`,
  mirrored in `web/engine.js`), after Chipman, Lam & Young, *Polarized Light and
  Optical Systems*, chs. 15–17, and McGuire & Chipman, Appl. Opt. 33, 5080 (1994).
  * **Jones pupil**: an odd n × n grid over the pupil (aimed at the stop when the
    source says so) at the primary wavelength and one field;
    `J = [x̂′ₒ ŷ′ₒ]ᵀ·P_cum·[x̂′ᵢ ŷ′ᵢ] · √flux · exp(i2π·OPD/λ)`, bases = global x
    projected ⟂ k. Also per-sample Mueller matrix, diattenuation, retardance.
  * **OPD** to a reference sphere centred on the chief-ray image point through the
    exit pupil (crossing of the chief rays of two neighbouring fields; 10⁵ mm if
    telecentric). Strehl (scalar, from the OPD), RMS and PV in waves, and the
    largest OPD step between samples (above 0.5 wave the grid aliases; the app
    warns).
  * **ARM** = FFT of the zero-padded Jones pupil ÷ number of samples, so a
    perfect lossless pupil has ARM = I at the image point; **Mueller PSF** =
    Mueller matrix of the ARM at each image point; **OTM** = FFT of the MPSF ÷
    OTM₀₀(0). Image sampling dx = λ/(n′·m·Δα) from the traced direction cosines;
    cutoff 2NA/λ.
* App: the Polarization tab has a view selector — per-ray pupil maps (as
  before), wavefront (OPD), Jones pupil (amplitude/phase/real/imaginary), Mueller
  pupil, amplitude response matrix, Mueller PSF and optical transfer matrix —
  with shared or per-element colour scales, tap-to-read pixels, tiles (Strehl,
  RMS/PV OPD, Airy radius and image NA, cross-polarization peak), and cuts:
  OPD through the pupil, m₀₀ against the Airy pattern, MTF against the
  diffraction limit. PSF work runs in a Web Worker.
* Validation PSF-1…9: zero OPD and Strehl 1 for a paraboloid at focus; MTF at
  ν/ν_c = 0.25, 0.5, 0.75 against (2/π)(acos s − s√(1−s²)) within 3e-3; MPSF at
  the image point = 0.04·diag(1, 1, −1, −1) for an uncoated n = 1.5 mirror; for a
  27.5 µm defocus, PV OPD = dz(1 − cos θ)/λ and Strehl = sinc²(π·PV).

## Changes in 0.9.0 — Zernike and Pauli–Zernike fits

* API command `pupil_fit` (`crates/pt-api/src/zernike.rs`, mirrored in
  `web/engine.js`), on the same pupil grid as `jones_pupil`:
  * `basis`: `fringe` (37 un-normalised terms, Z1 … Z37) or `standard` (Noll
    ordering and RMS normalisation, up to 231 terms); `terms`; θ from +x.
  * Wavefront: least-squares coefficients in waves, fit residual RMS, RMS/PV
    OPD and Strehl.
  * Pauli–Zernike: each Jones sample J = c₀σ₀ + c₁σ₁ + c₂σ₂ + c₃σ₃
    (c_k = tr(Jσ_k)/2), each complex map fitted with the same basis; with
    `remove_wavefront` (default) J is multiplied by exp(−i2π·OPD/λ) first. Per
    component: complex coefficients, RMS over the pupil, fit residual.
* App: two more Polarization views — Zernike fit of the wavefront (signed bars
  and a coefficient table) and Pauli–Zernike fit (|c| bars per Pauli component
  and a table of complex coefficients); Fringe/standard set, number of terms,
  wavefront removal.
* Validation ZRN-1…6 and PAU-1…3: recovery of known coefficients; Noll Z7 and
  Z11 values; spherical mirror Z9 against third-order W₀₄₀ = h⁴/(4|R|³)
  (Welford); defocused paraboloid Z4 against −dz·f/(f+dz)·(1 − cos θ); Pauli
  piston terms of a 45° n = 1.5 reflection against Fresnel R_s, R_p, with zero
  ±45° and circular terms.
* Sign convention: OPD is negative where a ray's optical path to the reference
  sphere is shorter than the chief ray's.

## Changes in 0.10.0 — polarization decomposition

* `crates/pt-api/src/decompose.rs` (mirrored in `web/engine.js`): Lu–Chipman
  polar decomposition M = M_Δ·M_R·M_D (JOSA A 13, 1106 (1996)), with the
  retarder further split as M_R = M_rot(ψ)·M_LR(δ_L, θ_L). Outputs:
  diattenuation and its axis (orientation, ellipticity), polarizance,
  retardance and fast axis, linear retardance and fast axis, rotation ψ,
  depolarization power and index, and M_D, M_R, M_Δ.
  * `mueller_decompose` — any 4 × 4 Mueller matrix.
  * `pupil_decompose` — every Jones-pupil sample. With an odd number of
    reflections on the chief ray, `undo_flip` (default) applies diag(1, −1) so a
    normal-incidence mirror is retardance-free (the same reference as the
    per-ray retardance map); then TIR and reflection beyond Brewster read
    180° − δ_Born&Wolf, and the raw basis (`undo_flip: false`) reads δ.
  * `psf_matrix` with `decompose: true` — D, retardance and rotation of the
    Mueller PSF at every pixel above 1e-3 of the peak, plus the decomposition
    of the PSF integrated over the window. Single pixels never depolarize
    (each is the Mueller matrix of one coherent ARM); the integrated PSF does.
* App: Polarization views "Decomposition across the pupil" (diattenuation,
  retardance, linear retardance with axis lines; rotation; transmission) and
  "Lu–Chipman decomposition of the Mueller PSF" (four maps, integrated tiles);
  tap any sample or pixel for its full decomposition with M_D, M_R, M_Δ.
* Validation DEC-1…14: recovery of a constructed M = M_Δ·M_rot·M_LR·M_D (D, its
  axis, Δ, linear retardance, its fast axis, rotation, exact reconstruction);
  45° reflection from n = 1.5 (D = (R_s − R_p)/(R_s + R_p) along s, zero
  retardance); TIR at 45° in n = 1.5 (δ = 36.87°, Born & Wolf, raw; 143.13°
  with the flip removed; D = 0); Δ of the integrated Mueller PSF of an f/1
  paraboloid equals Δ of the summed pupil Mueller matrices (Parseval).

## Changes in 0.11.0 — Poincaré sphere

* API command `poincare` (`crates/pt-api/src/poincare.rs`, mirrored in
  `web/engine.js`): one ray (normalised pupil point of the first field, aimed
  at the stop when the source says so, or `ray: {r, k}`) traced with any number
  of input Stokes vectors (|s| ≤ 1, so partially polarized and unpolarized
  inputs work). After every surface: Stokes vector (S₀ = power transmittance),
  normalised point, DOP, ψ, χ, in the local right-handed basis x′ = global x ⟂ k,
  y′ = k × x′ (S₃ > 0 = right circular, Born & Wolf). Per surface and for the
  whole path: diattenuation with its transmission axis and retardance with its
  fast axis as Stokes vectors (Lu–Chipman). Arcs for drawing come from the polar
  decomposition J = U·H: the state follows H^t (diattenuation) then U^t·H
  (rotation about the fast axis).
* App, Polarization tab:
  * "Poincaré sphere: one ray" — 3-D sphere you can drag to rotate (or snap to
    the S₁S₂, S₁S₃, S₂S₃ planes); trajectories for H, V, ±45°, R, L, optionally
    unpolarized, the Lens-tab input or up to six custom Stokes vectors; system
    transmission and fast axes; tap a state to select it; polarization-ellipse
    sequence (size ∝ DOP, arrow = handedness) and a surface-by-surface table.
  * "Poincaré sphere: states across the pupil" — output state of every pupil
    sample for a chosen input, coloured by pupil radius, with the incoherent sum
    (its DOP and depolarization in the tiles) and an optional ×5…×100
    exaggeration of the spread about the sum.
* Sixth categorical colour (--w6) for the six cardinal states; dark-mode orange
  adjusted so the six-colour palette passes the lightness/CVD checks.
* Validation POI-1…6: Fresnel rhomb (n = 1.51, 54.6°) retardance per TIR and
  45° linear → S₃ = sin 2δ (Born & Wolf §1.5.4); arcs end on the computed
  states; natural light reflected at 45° from n = 1.5 has S₁/S₀ =
  (R_s − R_p)/(R_s + R_p) and S₀ = (R_s + R_p)/2 (Hecht §8.6); right circular
  light reflected at normal incidence becomes left circular.

## Changes in 0.12.0 — birefringent crystals

* `crates/pt-core/src/crystal.rs` (mirrored in `web/engine.js`): bulk
  uniaxial and biaxial media after Yun, Crabtree & Chipman, Appl. Opt. 50,
  2855/2866 (2011) and McClain, Hillman & Chipman, JOSA A 10, 2371 (1993).
  * A row's `crystal` = `{kind: "uniaxial", indices: [n_o, n_e], axis}` or
    `{kind: "biaxial", indices: [n_x, n_y, n_z], euler}` (axis / Euler angles in
    the surface's local frame) and `mode` = `o`, `e`, `slow` or `fast`.
  * Interfaces: the four modes of each medium from the thin-film quartic and
    null-vector solver; tangential E and H continuity gives a 4 × 4 system per
    incident field. The PRT maps the actual (non-transverse) mode field
    (`P = E_out ê_in† + k̂_out ŵ†` from a crystal), the flux factor is the ratio of
    normal Poynting components, the ray follows the Poynting vector (walk-off)
    and the optical path is k·Δr.
  * New ray statuses `evanescent` (TIR at a crystal face, evanescent mode) and
    `unsupported` (a mirror or coating touching a crystal, not modelled yet).
  * Built-in calcite and α-quartz, o and e (`CALCITE-O/E`, `QUARTZ-O/E`; Ghosh,
    Opt. Commun. 163, 95 (1999), via RefractiveIndex.info).
* API command `birefringence`: one ray through every combination of crystal
  modes (ray doubling, up to 6 crystal spaces), each branch's path, OPL, Jones
  and transmission, and — when the branches leave parallel — their coherent sum
  with the optical-path phase to a common plane (waveplate limit), its
  Lu–Chipman decomposition and the branch separation.
* The Poincaré sphere now computes every state from the cumulative PRT (exact
  where a crystal field is not transverse); the arc decomposition treats
  rank-1 (single-mode) surfaces as polarizers robustly.
* App: surface editor "Medium type" (isotropic / uniaxial / biaxial) with
  indices, optic axis or Euler angles and the traced mode; "crystal" tag;
  Polarization view "Birefringence: ray doubling" (side view with lateral
  exaggeration, branch table, recombined Jones matrix, retardance and fast
  axis); examples "Calcite beam displacer" and "Quartz quarter-wave plate".
* Conformance: axis angles of a small diattenuation or retardance are compared
  at 1e-6° (their round-off is amplified by 1/magnitude).
* Validation BIR-1…13: calcite walk-off angle and e-wave index (Born & Wolf
  §15.3), o-ray, parallel exit; c-cut extraordinary refraction and Poynting
  angle from the index ellipsoid; energy conservation at a tilted biaxial
  interface both ways; isotropic limit; zero-order quartz QWP retardance 90°
  with the fast axis ⟂ the optic axis; biaxial principal indices; calcite
  displacer separation by ray doubling.

> Version numbers below are internal, for tracking history. The first public release will be numbered 1.0.

## Changes in 0.37.0: audit, robustness and runnable tutorials

- **Fixes from a design review by an AI agent**:
  - `jones_pupil` (and `pupil_fit`, `pupil_decompose`) honour `field_index`, and every single-field command takes
    `field: [x°, y°]`; a `field_index` past the source's fields is an error.
  - `metrics`: `polarization` may be an input state as well as `true`, and the retardance/diattenuation peaks now
    cover every field. With the image in a medium (n′ ≠ 1), `f_number` and `distortion_pct` use 1/Φ instead of
    the image-space f′ = n′/Φ, which `efl_mm` still reports; the new `efl_air_mm` and `first_order`'s `efl_air`,
    `n_image` give 1/Φ directly.
  - `mtf` rounds `n` up to odd and `m` up to a power of two ≥ 2n instead of failing; 100 frequency steps by default
    (up to 2000), with `nu_max` to zoom in.
  - `drawing`/`cad_export`: a medium that runs up to the image plane takes its front aperture there. STEP export
    writes conics, even aspheres and Q-con surfaces as surfaces of revolution (cubic B-spline profiles within
    0.1 nm).
  - `ghosts` paths carry a plain-language `description`; `tolerance_cost` adds `yield_builds` and `yield_note`.
  - `Thermal` materials take a plain `dn_dt` (and every Schott term is optional), so polymers and Sellmeier fits
    follow temperature in `thermal_sweep`.
- **Non-sequential tracing at scale**: a row `array` repeats a group of rows on a grid (`expand_arrays` shows the
  result); scenes over 24 surfaces get a bounding-volume hierarchy (a 1,800-surface lenslet patch traces about
  40,000 rays/s, up from about 120); detectors with `pass: true` record rays and let them continue, so screens
  stack; `absorb` + `scatter` is a matte black wall whose absorbed power is booked to it; the Cartesian far field
  takes an `axis`; up to 50,000 drawn paths per call.
- **Exit pupil precision**: the reference sphere for `jones_pupil`, PSFs and MTF comes from the crossing of two
  chief rays 10⁻⁴ rad apart; the closest-approach formula lost about 8 digits to cancellation, leaving the sphere
  radius uncertain at the 10⁻⁸ level (the Rust and JavaScript engines then differed by up to 2 × 10⁻⁶ in pupil Jones
  terms of a strongly aberrated lens). It now uses the cross-product form; the engines agree to 10⁻¹⁰.
- **Design files everywhere**: the workbench's `.ptdesign.json` now carries its engine request, so
  `pt.load_request`/`pt.load_design` and `pt report` read it directly; `load_request` also takes JSON-lines files
  and bare prescriptions.
- **The workbench opens what scripts and agents write**: File → Open and drag-and-drop now take an engine request
  (`.json`, as File → Export writes), a JSON-lines batch (`.jsonl`, first line with a prescription) and a bare
  prescription, besides saved designs. Coatings, apertures, polarization and ambient come across; anything the
  workbench can't hold is listed when the file opens.
- **Agent spec**: `docs/agent-spec.md` gains a *Files* section (which file to hand a person, and what opens where)
  and a gotcha: material fields such as `n_in`/`n_out` are always material objects. `Constant` materials no longer
  need `k` (default 0) in either engine.
- **Runnable tutorials**: every workflow tutorial ends with a complete Python script and the output it prints; the
  scripts are in `python/examples/tutorials/`, and `run_all.py` checks all ten against `expected/` (for CI).
- **The Cooke triplet example is manufacturable**: L1 and L3 were thickened to keep at least 1 mm of edge at the
  clear aperture (they had 0.47 and 0.09 mm), and the curvatures and air spaces re-optimised (`tools/cooke_edges.py`);
  the RMS spot improved slightly. Every element of it now passes the element designer's checks.
- **No request can crash the engine**: a panic inside the Rust engine is caught and answered as an error
  (`"internal": true`), so one bad request no longer ends a `pt api` process or a Python session. Prescriptions are
  checked against their schema before any command edits them; five commands that could panic on malformed input
  (eye box, grating efficiency, illumination design, measured-data simulation, form birefringence) now refuse it.
- **The JavaScript engine checks request shapes as the Rust engine does**: wrong-typed or missing prescription,
  coating and material fields get a "bad <cmd> request: <path>: expected …" error instead of a TypeError deep in a
  trace; any remaining internal TypeError is reported as a bad field. Numeric options given as null or text fall
  back to their defaults, as in Rust.
- **Limits and refusals agree**: a coating that expands to more than 100 000 layers is refused (a nested Repeat
  once froze the app); a grating with a period of zero is refused instead of silently dropping rays. New
  conformance requests check that both engines refuse these with the same message.
- **Verify tab fixed**: it stopped with an error on the newest conformance cases; it now runs all of them, and each
  case carries its own tolerance from `conformance.mjs`, so the app and the command line can no longer disagree on
  which cases are compared at 1e-4.
- **Fully offline**: the app no longer asks Google Fonts for its typefaces (they were already embedded).
- **Python**: an error answer marked `internal` is raised as `PolartraceError`; a batch with an unencodable value
  (NaN) fails before anything is sent, so the `pt api` process stays in step; the engine's stderr goes to a file
  rather than a pipe nobody reads, which could block a long session.
- **Command line**: missing or unreadable files and bad numbers give a one-line message and exit status 2 instead
  of a panic.
- **Clean-up**: `cargo clippy` is clean apart from deliberate house style (documented at the top of each crate);
  dead functions removed from both engines; `tools/fuzz_requests.mjs` mutates every conformance request and runs it
  through both engines (it found the issues above).
- **UI testing pass** (scripted clicks on every control of every tab, edge-case values in every field, canvas
  gestures on every view, degenerate designs, phone layout, keyboard, file and share round trips):
  - the status bar named `?` as the shortcut list, but `?` opens Help; it now shows the real shortcut-list key, and
    the header and status-bar hints follow re-bound shortcuts;
  - "Back focal length" in Specs and the metrics API reported the paraxial focus's distance from the image plane
    (0.00005 mm for the coated doublet); it is now measured from the last optical vertex, like the Lens tab tile;
  - the command palette finds tabs by everyday words ("spot diagram", "stray light", "athermal"), and any query
    whose words start words of a command;
  - keyboard focus was invisible on the surface list, list buttons and menu items; the focus ring is back;
  - pupil maps showed round-off as 1.132e-16 and clipped long colour-bar labels; round-off reads 0 and the bar
    makes room for its labels;
  - wording: "not defined (a pure polarizer)" instead of "undefined"; grating fields say their allowed range; a bad
    share code or a non-JSON file gets a plain message; "Already at best focus" instead of moving the image by
    7.7e-7 mm (in the display unit); the Board explains that table views are kept with CSV; the tolerance histogram
    has a placeholder; "an achromat", "Cooke triplet"; theme names capitalised; segmented controls wrap on phones;
  - the design assistant's Cooke triplet took 9 s in the browser; geometric traces no longer build the polarization
    transform and the 3 × 3 products are written out, so it takes 3 s (all conformance results unchanged).
- Validation: 373 cases; 545 conformance requests agree between the engines (395 replayed on the device).

## Changes in 0.36.0: glass map, footprints, ISO 10110 and cost

- **Glass map** (Materials tab → Glass map, or G then M): about 1,660 optical glasses from SCHOTT, OHARA, HIKARI, CDGM, HOYA, SUMITA and LZOS plotted as nd (or partial dispersion PgF, with the normal line) against Abbe number, the design's glasses labelled. Click a glass for its numbers and its ten nearest equivalents from every maker (matched on nd, Vd and PgF); add it to the library or put it on a surface in one step (undoable). The catalogue numbers are computed once and kept in the browser.
- **Footprints and vignetting** (Analysis): one grid trace through every surface shows the beam's footprint on any surface against its semi-diameter, how full each surface is, and the fraction of the entrance pupil reaching the image at each field, with a curve of vignetting against field.
- **ISO 10110 callouts** (Elements): commercial, precision and high-precision grades set centre-thickness and diameter tolerances, 3/ power and irregularity, 4/ wedge, 5/ surface imperfections and the material codes 0/ 1/ 2/; every value can be overridden and the callouts appear in the drawing's table and SVG.
- **Cost estimate** (Elements): blank, surfacing (aspheres cost more), centring and edging, coating and set-up spread over the lot, per element at 1, 10, 100 or 1,000 off; a rough comparative model, labelled as such.
- Fix: optional children left out of a panel no longer show the text "null" (for example beside the dispersion legend).

## Changes in 0.35.0: housing, STEP solids and working conditions

- **Housing** on the Elements tab: a barrel with stepped bores (loaded from the end that needs fewer sleeves), spacers that touch each lens between its clear aperture and chamfer and clear the glass elsewhere by 0.1 mm, centring sleeves for narrow lenses, a stop diaphragm in a spacer, a shoulder lip and a retaining ring. Parts table with masses (six materials), checks, an assembly half-section drawing, housing STL and STEP.
- **STEP solids** (File → Export CAD: STEP solids, and the Elements tab): every element with its mechanical features, and the housing, as valid B-rep solids: planes, cylinders, cones and spheres exactly, aspheres as surfaces of revolution of a cubic B-spline. Checked in Open CASCADE: all solids valid, volumes equal to the profile's.
- **Recent designs** (File → Recent designs, Shift+O, the palette) and **drag-and-drop** of .ptdesign.json, .zmx and shortcut files anywhere on the page.
- **Units and number format** (File → Units): lengths in mm or inches across length fields, tiles, status bar, surface list, scale bar and drawings; decimal point or comma, with either accepted in fields and semicolon CSVs for commas. Designs stay in mm.
- **Background runs**: spots and the ghost and stray-light searches join tolerancing, Monte Carlo and the analyses in the worker pool; the status bar shows the elapsed time and a Stop button (Ctrl+.) that terminates the runs.
- **Phone layout**: a bottom bar of the tab groups and search, tab sheets, full-screen dialogs, 40 px touch targets.
- **Accessibility**: high-contrast theme (also from the system setting), reduced-motion setting, skip link, tab panels, generated text descriptions of charts and maps, focus kept in and returned from dialogs (File → Accessibility).
- Fixes: an invisible toast with a button no longer blocks clicks; the Elements tab refreshes the layout when an example is loaded on it.

## Changes in 0.34.0 — the element designer

A new **Elements** tab (Build group) turns every lens and mirror in the design into a manufacturable part.

- **3D views with three render modes**: *Glass* (solid and transparent, with Fresnel edge glow and frosted ground edges), *Opaque* (solid shaded) and *Wireframe*. Orbit, pan (right- or Shift-drag), zoom (wheel or pinch), double-click to fit, Front/Side/Top/Iso views, orthographic or perspective, ground grid with its spacing, axis triad, edge lines and clear-aperture circles.
- **Section view** cuts a quarter away and caps the cut faces, so the inside of the part is visible.
- **Assembly mode** shows every element in its place (tilts and decentres from the layout), with the traced rays and an explode slider; click a part to select it.
- **Mechanical features** per element: outer diameter, clear apertures, flat or continued faces outside them, protective chamfers (size and angle), front and back mounting steps, a centre bore (defaults to an annular aperture's inner radius), and for mirrors a substrate (thickness, flat or contoured back, material). Stored with the design, so they are saved, undone and shared.
- **Measurements and checks**: centre and edge thickness, mass and volume (glass densities built in), and manufacturability warnings for thin edges, D/t ratio, margin outside the clear aperture, steep surfaces and crossing surfaces.
- **Engineering drawing**: a dimensioned full section with hatching, centreline, Ø, CT, ET, chamfer callout and a data table; a measure tool that snaps to corners.
- **Exports**: STL and OBJ of the part, an STL of all elements in place, the profile as DXF (to revolve in any CAD program) and the drawing as SVG. The STLs are closed, consistently wound solids.

- **Keyboard shortcuts and a shortcut editor** (Ctrl+/ or ⌘/, File → Keyboard shortcuts): one registry of commands with up to two shortcuts each, two-key sequences (G then a letter jumps to a tab, with a hint of the choices), tab-specific keys (1–4 views, M render mode, X section, B assembly on the Elements tab; 1–3 on the Lens tab; Ctrl+Enter runs the optimizer), panel keys for the panel under the pointer (Shift+F expand, Shift+P pin). The editor records new keys, warns about conflicts and offers to move the shortcut, refuses keys the browser keeps (Ctrl+W, Ctrl+T, …), resets one or all, exports and imports a JSON file, and prints a cheat sheet. Bound keys show in the palette, the File menu and button tooltips.
- The header shows "Preview" instead of a version number.

## Changes in 0.33.0 — the Board

- **Board** (Tools group): every picture has a **Pin** button that copies it, with the numbers shown beside it and a copy of the design, to the Board. Pin views from different examples or versions, drag to reorder, make tiles wide, add notes, filter by design or text, tick two or more to compare them full size with their numbers in one table, reopen a pinned design, and export the board as one HTML page. The board is kept in the browser (IndexedDB), apart from any design.
- **Docs from the app**: File → Workflow tutorials and Technical reference, and links at the top of the help guide. The tutorials are now a separate document, one tab per tutorial, with the release checklist.
- **Website**: dark theme throughout, screenshots retaken in the app's dark theme, a "What's new" section with the Board, and tutorial cards that open each tutorial's own tab.

## Changes in 0.32.0 — specify, stress-test, hand over

- **Liquid-crystal cells** (`lc_cell`; Polarization view *Liquid-crystal cell*): TN, STN, ECB and VA presets; the director from the Oseen–Frank energy at constant voltage (banded Newton), Fréedericksz thresholds, transmittance and colour against voltage, director profiles, and the viewing cone (contrast against angle).
- **Polarimeter design and calibration** (`polarimeter`): rotating-retarder, dual-rotating-retarder and two-LCVR instruments; condition number and equally weighted variance, optimised settings, measurement by least squares, calibration of retardances, offsets and analyzer angle from reference samples with 1σ, noisy simulation.
- **Form birefringence and metasurfaces** (`form_birefringence`): sub-wavelength lamellar gratings by zeroth- and second-order EMT and Rytov's exact equations; retardance, quarter- and half-wave depths, geometric-phase efficiency.
- **Mueller imaging maps** (`mueller_data`, mode `map`): imaging-polarimeter exports as maps of retardance, axes, diattenuation, depolarization and negativity, with a Zernike fit of the retardance vector.
- **Fit the whole design to measurements** (`mueller_data`, modes `fit_design`, `simulate_design`): any prescription value (coating layers, thicknesses, tilts, crystal angles) fitted to measured Mueller matrices by polarization ray tracing the chief ray, with 1σ; apply the result to the design.
- **Polarization in the optimiser**: the `state_error` operand drives every ray's output state to a point on the Poincaré sphere; new `tilt`, `decenter` and `crystal_euler` variables (Optimize: Output polarization state; Tilt, Decentre, Crystal φ columns).
- **Thermal sweep** (`thermal_sweep`; tab *Thermal & laser*): EFL, focus change, spots and stress retardance against soak temperature with the mount's expansion, mount stress and gradients; depth of focus and an athermal test.
- **Laser ghost focus** (`ghost_focus`): Gaussian-beam ABCD through every two-surface ghost; where each focuses (inside glass flagged), its concentration, peak fluence and damage margin.
- **Requirements and comparison** (`metrics`, `compare`; tab *Specs*): requirements kept in the design and checked after every edit (status bar), a margin chart, and comparison with a saved version or a file (metric changes and prescription differences). The design report gains *Requirements* and *Comments* sections.
- **Notebook** (Script tab): text and code cells run in one scope, live re-run after edits, HTML export. **Comments** on the design, surfaces and views, saved with it.
- Validation: 373 cases (LC-1 to LC-5, PMT-1 to PMT-4, FB-1 to FB-3, MEA-8, MEA-9, SYN-14, TSW-1 to TSW-3, GF-1, GF-2, REQ-1, REQ-2 new); 542 conformance requests agree between the engines.

## Changes in 0.31.0 — from the solver to the bench

- **Polarization tolerancing** (`pol_synth`, mode `tolerance`; Polarization synthesis view, *Tolerance the selected solution*): Monte Carlo of a waveplate / LCVR / rotator sequence under axis and retardance errors (normal or uniform, per-element tolerances, optional band), yield against a pass limit, percentiles, histogram, a first-order error budget with each source's share, re-alignment of chosen elements on the bench, and the outputs drawn as a cloud on the Poincaré sphere.
- **Measured Mueller data** (`mueller_data`; Polarization view *Measured Mueller data: import and fit*): reads polarimeter exports by column name (Axometrics AxoScan / AxoStep text exports, other instruments, spreadsheets, 4 × 4 blocks; UTF-8 or UTF-16), with options for the instrument's S₃ handedness and x axis; checks every matrix for physical realizability (Cloude), shows the nearest physical matrix, decomposes it (Lu–Chipman, slow axis, retardance in nm); fits a biaxial retardation film (R₀, R_th, slow axis; extended Jones method with Fresnel faces) to tilt scans or a sequence of retarders and rotators to spectral scans, with 1σ uncertainties; `simulate` writes model data as AxoScan-style CSV.
- **Sharing**: File → Share this design… gives a compressed link (`#s=…`, reopening on the current view) and a `PT1:` code; paste a code anywhere, or File → Open a shared design….
- Validation: 351 cases in 58 groups (SYN-11 to SYN-13, MEA-1 to MEA-7 new); 497 conformance requests agree between the engines.

## Changes in 0.30.0 — a redesigned workbench

The app's shell was redesigned. The engines did not change; all 341 physics
checks and all 476 conformance requests give the same results as in 0.29.

* **Look.**
  * IBM Plex Sans (variable weight and width, Latin and Greek) and IBM Plex
    Mono are now embedded in the page, so it looks the same on every machine,
    offline.
  * New neutral light and dark palettes.
  * One accent is kept for orientation: a thin line in the interference-colour
    (Michel-Lévy) sequence. It marks the active tab, underlines the command
    palette, and sweeps under the header while background work is running.
  * Headings are in sentence case, focus rings are clearer, and motion is
    switched off when the system asks for reduced motion.
* **Header.**
  * One row holds the design name, undo/redo and the actions: search, File,
    Examples, Assistant, theme and help.
  * The tabs below are grouped by purpose: Build (Lens, Rays, Materials,
    Coatings, Gratings), Analyse (Spots, Analysis, Polarization, Ghosts),
    Improve (Optimize, Tolerance) and Tools (Script, Verify). With the tab bar
    focused, ← and → move between tabs.
* **Command palette** (Ctrl/⌘ K or /):
  * jumps to any tab, any Analysis or Polarization view and any of the 46
    examples, and runs the File actions, undo/redo, theme, engine settings and
    the assistant;
  * ranks matches as you type and remembers recent commands.
* **Examples gallery:** a searchable grid grouped by the tab each example
  opens on, with a one-line description of each. It works from the keyboard
  (type, arrows, Enter).
* **File menu:** a real menu with icons and shortcuts. Ctrl/⌘ S saves and
  Ctrl/⌘ O opens.
* **Resizable panels:** drag the bar between a picture and its editor.
  Double-click resets it, and the arrow keys work when the bar is focused.
  Widths are remembered per tab.
* **Expand:** every picture panel can fill the window (Esc returns).
* **Number fields:** ↑ and ↓ nudge the last digit typed (Shift ×10, Alt ÷10).
  The change applies after a short pause, so holding the key does not trace on
  every step.
* **Status bar:**
  * whether the design is saved in the browser or edited;
  * live EFL, f-number, surface count and wavelengths after every edit;
  * the engine (click for parallel settings);
  * "Working…" while background work runs.
* **Spot diagrams** now fill their panel: one large diagram for one field, a
  2 × 2 or 3-wide grid for more.
* **Welcome:** three ways to start (open an example, start from a
  specification, import Zemax) plus the shortcuts worth knowing. The full
  guide, with a keyboard section, stays under Help (?).
* **Theme:** follows the system by default, or can be fixed to light or dark
  (header button or palette). The choice is remembered.
* **Phones:** the header collapses to icons, and the tab bar scrolls to keep
  the active tab in view.

## Changes in 0.29.0 — polarization synthesis on the Poincaré sphere

New API command `pol_synth` (`crates/pt-api/src/polsynth.rs`, mirrored in
`web/engine.js`) and a new Polarization-tab view, **Polarization synthesis:
retarder solver**. It answers the inverse questions of polarization design:
which waveplates, variable retarders (LCVRs) and rotators, at which angles,
produce a wanted state or a wanted retarder.

### Model

* A non-depolarizing, non-diattenuating element is a rotation R of the
  normalised Stokes vector (an element of SO(3), i.e. SU(2) up to phase).
* **Linear retarder** (fast axis θ, retardance δ): R = Rot(f̂, −δ),
  f̂ = (cos 2θ, sin 2θ, 0). Jones J = e^{−iδ/2} ûûᵀ + e^{+iδ/2} v̂v̂ᵀ.
* **Rotator** by ρ: R = Rot(ŝ₃, 2ρ).
* A sequence in light order is Rₙ⋯R₁. Conventions are the engine's
  (exp[i(kz − ωt)], S₃ > 0 for right circular), so the Lu–Chipman fast axis of
  every element is f̂ (validation SYN-1).

### Modes

* **`decompose`** — an operator given as `jones`, `mueller` (its Lu–Chipman
  retarder), `retarder` {retardance_deg, fast_axis | azimuth_deg,
  ellipticity_deg}, `rotation_deg` or `sequence`, optionally `invert` (to
  design a compensator). It is reported as an elliptical retarder (retardance,
  fast-axis Stokes vector and ellipse, linear retardance + rotation) and
  solved for every element sequence. The default sequences are:
  * QWP → HWP → QWP and QWP → QWP → HWP (Simon–Mukunda universal gadgets);
  * LCVR@0° → LCVR@45° → LCVR@0° and LCVR@45° → LCVR@0° → LCVR@45°: Euler
    X–Y–X angles on the sphere;
  * linear retarder + rotator, a single linear retarder, and two half-wave
    plates (a rotator only).
* **`connect`** — `from` → `to` states: names (H, V, D, A, R, L), [s₁, s₂, s₃],
  [S₀…S₃] or {azimuth_deg, ellipticity_deg}. Default sequences: a free linear
  retarder, a QWP, a HWP, an LCVR at 0° or 45°, a rotator, QWP+HWP, HWP+QWP,
  QWP+QWP and the two LCVR pairs.
* **`achromat`** — N plates fitted to a target retarder across a `band`, by
  least squares over `band_points` wavelengths. Plate retardances are given at
  λ₀. The retardance scales as λ₀/λ (zero order), with an `order` for
  multi-order plates, or with a crystal's own Δn(λ) via `plate: {no, ne}`.
  The single-plate reference is reported alongside.
* **`compensate`** — with a normal trace request:
  * the chief-ray Jones matrix of the design (from `jones_pupil`) is cancelled
    (R_comp R_sys = I), or a `preserve` state is restored;
  * every solution reports the residual retardance (and state error) over the
    whole pupil, before and after.
* **`geometric_phase`** — solid angle Ω and Pancharatnam phase −Ω/2 of the
  closed geodesic loop through `states`.

### Element sequences

`templates` is a list of sequences. An element is one of:

* a name: `QWP`, `HWP`, `plate:δ`, `LCVR0`, `LCVR45`, `LCVR@θ`, `retarder`
  (both free) or `rotator`;
* an object `{type: linear | rotator, retardance_deg, axis_deg,
  rotation_deg, min_deg, max_deg, label}`, where any value may be `"free"`.
  `min_deg`/`max_deg` bound a variable retarder's range.

### Solver

* **Search:** free angles are found by Levenberg–Marquardt from deterministic
  Halton starts.
  * Problems whose minimum is not zero (closest settings, achromats) are
    finished by a Newton polish (Hessian by differences of the 2Jᵀr gradient).
  * Solutions are put in canonical ranges and de-duplicated.
* **Families:** the Jacobian rank gives `family_dim`. A continuous family (for
  example QWP@135° + any HWP for H → R) is sampled at round values (15° steps)
  of the angles that carry it, so the samples are reproducible in both engines.
* **Unreachable targets:** these give the closest setting and its error.

### Each solution

* Settings, error, Jones and Mueller matrices (and the check between them).
* The path of the state on the sphere and its length.
* Axis sensitivity (° on the sphere per ° of axis error) and retardance
  sensitivity (° per 1 %).
* With `band`, the error across the band.
* In `connect`, the geometric phase of the loop closed back to the start.
* Solutions are ranked by element count, then band error, then sensitivity;
  `best` lists the overall leaders.

### App, scripts, Python

* **Polarization tab → Polarization synthesis.** Choose the task, states or
  target, the band and the element sequences (one per line, e.g.
  `QWP HWP QWP` or `LCVR0 LCVR45`).
  * The sphere draws the selected solution: each element's arc in its own
    colour, with its fast axis marked.
  * Achromat runs also plot the error across the band against one plate.
  * Click a row of the table to draw that solution.
* **Script tab:** examples *Q-H-Q settings for every polarization state* and
  *Achromatic half-wave plate: error against the number of plates*.
* **Python:** `eng.pol_synth(...)`; see `python/examples/polarization_synthesis.py`.

### Validation SYN-1…10 (341 cases in all, all passing)

* **SYN-1:** element Mueller from Jones = solver rotation; Lu–Chipman fast
  axis and retardance.
* **SYN-2 and SYN-3:** H → R needs a QWP at exactly 45°, and a HWP at θ turns
  H to 2θ.
* **SYN-4 and SYN-5:** 20 random retarders, all reached by Q-H-Q and by the
  LCVR 0/45/0 Euler sequence.
* **SYN-6:** the retarder + rotator form agrees with Lu–Chipman.
* **SYN-7:** the octant H → D → R has phase −45°.
* **SYN-8:** the three-plate Pancharatnam achromatic HWP is symmetric and cuts
  the worst error over 450–650 nm from 40° to 8.7°.
* **SYN-9:** QWP+HWP reaches 40 states spread over the sphere.
* **SYN-10:** a Q-H-Q compensator makes a silver fold in a collimated beam
  retardance-free over the whole pupil.

Conformance: 476 requests, Rust = JavaScript. `pol_synth` is compared at 1e-4,
like the optimiser, because its finite-difference solver amplifies round-off.

## Changes in 0.28.0 — embedded material database, parallel runs, faster Monte Carlo, design assistant, scripting, version history

### Material database (refractiveindex.info)

* **The whole database, built in.** All 3 576 pages of refractiveindex.info's
  `catalog-nk.yml` are embedded in both engines: glasses of every supplier
  (SCHOTT, OHARA, HOYA, CDGM, HIKARI, …), crystals, metals, semiconductors,
  liquids and polymers. Data is from commit e6d15e3 of
  github.com/polyanskiy/refractiveindex.info-database (CC0).
  * **Storage:** 3.3 million tabulated values and 2 289 dispersion formulas,
    in 5.4 MB.
    * Tables are stored losslessly as exact decimal mantissa/exponent pairs,
      varint-coded and deflated.
    * Formula coefficients are kept as their source text.
    * `tools/riidb_build.py` rebuilds `data/riidb-*.bin` from a clone and
      checks every value against the YAML.
  * **Loading:** both engines inflate the data on first use. A page is decoded
    once and cached inside the material, so tracing takes no locks.
  * **App size:** the single-file app grows to about 11.7 MB.
* **Materials and commands.** Use the material
  `{"RiiDb": {"page": "shelf/book/page"}}` anywhere a material goes.
  * `rii_catalog` searches by words over shelf, book, page and group names, or
    lists the catalogue.
  * `rii_page` returns a page: references, comments, conditions, range, blocks,
    and optionally its data and n, k at given wavelengths.
  * `material` now accepts `wavelengths`.
* **Warnings and errors.**
  * Using a page outside its data range gives a warning (tables are held at
    their ends, formulas extrapolated).
  * A published k < 0 gives a warning; it is used as published.
  * Pages that give only k are refused for refraction, with an error saying so.
  * n ≤ 0 is refused, with an error naming the value (negative-index
    metamaterials, formulas used beyond their fit).
* **App:** Materials → Material database.
  * Search, or browse by shelf, book and page.
  * Plot a page and read its references (links kept).
  * "Add to the design's materials".
  * Example: *Material database: achromat in OHARA S-BSL7 / S-TIM2*.
* **Zemax import** resolves glasses that are neither loaded nor built in from
  the supplier pages. When several suppliers share a name, it takes the one
  whose n_d matches the GLAS line.
* **Fixed along the way:**
  * The YAML importer interpolated tables that are not in wavelength order
    (17 in the database) wrongly; tables are now sorted.
  * serde_json is built with `float_roundtrip`, so JSON numbers are parsed
    exactly (they were occasionally 1 ulp off).
  * JS table interpolation is now a binary search.
* **Validation:**
  * **RII-1:** the whole database decodes, its tables are in wavelength order,
    and the index is finite across every page's range.
  * **RII-2:** standard indices to their published digits: fused silica
    (Malitson), CaF₂, sapphire o/e, water (Hale & Querry), N-BK7.
  * **RII-3:** the database SCHOTT glasses equal the built-ins (2e-16).
  * **RII-4:** silver from Johnson & Christy through the thin-film solver
    against the Fresnel formula.
  * **RII-5:** the unsorted dolomite table.
  * **RII-6:** range warnings and errors.
  * **RII-7:** Zemax import of OHARA, SCHOTT and CDGM glasses.
  * Both engines agree with the YAML importer on every page.

### Parallel runs

* **Rust (`pt_core::par`).** Every loop over independent work is parallel:
  * rays;
  * Jacobian columns of the optimiser;
  * tolerance sensitivity runs and Monte Carlo trials;
  * pupil samples;
  * PSF cores of the image simulation;
  * eye-box positions;
  * field-map points;
  * stock-lens candidates;
  * glass-substitution candidates;
  * coating-scan points;
  * source points of partial coherence;
  * non-sequential rays.
* **Modes:** the request fields `parallel` (`"auto"`, the default, `"on"`,
  `"off"`) and `threads` set the mode.
  * **Auto** times the first item of a loop and predicts the serial total. It
    goes parallel only when the predicted saving beats the thread start-up
    cost (measured once) by 20 % and 0.2 ms.
  * A loop already on a worker thread stays serial.
  * With `parallel` given, the response carries a `parallel` report: loops
    and items run each way, predicted times and elapsed time.
* **Determinism.** Results are bit-identical in every mode:
  * items are collected in order;
  * every random draw comes from a per-item stream,
    `item_seed(seed, k)` in both engines.

  This changes Monte Carlo tolerancing and non-sequential results from 0.27
  for the same seed (statistically equivalent).
* **App (JavaScript engine).** A pool of Web Workers replaces the single
  worker.
  * Separate requests spread over the pool; grating scans now issue all their
    points at once.
  * Heavy requests are split into parts (engine `planParts`; parts are ordinary
    engine calls with `_part`, and the combining call takes `_parts_in`):
    tolerancing (sensitivities and trials), non-sequential Monte Carlo (in
    fixed chunks of 4 096 rays), stock-lens matching, eye box and field maps.
  * A split run gives exactly the unsplit result.
  * Auto predicts the run time from the request's size and this device's
    measured speed, learnt per command, and splits when that saves time.
  * Click the engine chip to set auto, always or never, and the number of
    workers, and to see the last decision.
* **Validation:**
  * **PAR-1:** six request types, serial against forced-parallel, are
    byte-identical.
  * **PAR-2:** the auto rule.

### Faster Monte Carlo

* **Faster compensators.** Compensated tolerancing and every optimisation are
  faster without changing a digit. When no operand needs polarization, the
  optimiser's Jacobian columns and trial steps trace geometrically, and one
  full trace at the end gives the polarization diagnostics. A compensated
  Monte Carlo runs about 1.5× faster on one core, before parallelism; trials
  and sensitivities then also run in parallel.

### Design assistant (Assistant button)

* **`design_start`** builds a starting design from a focal length, f-number,
  half field and band:
  * **Singlet:** best form, Coddington shape factor K = 2(n² − 1)/(n + 2).
  * **Achromat:** cemented, thin-lens powers φa = φV₁/(V₁ − V₂) and
    φb = −φV₂/(V₁ − V₂), crown equiconvex to start.
  * **Triplet:** the classic SK16/F2 Cooke triplet scaled, with the stop sized
    for the f-number.
  * **Paraboloid.**

  It then:
  * sets thicknesses by an edge rule;
  * optimises the curvatures (and a triplet's air spaces) and the image
    distance for RMS spot over the field, with f held;
  * sets the clear apertures from the paraxial ray heights.
* **`design_review`** lists findings, each with a severity, and a one-click fix
  where there is one. It covers:
  * focus against the best RMS focus;
  * f-number;
  * the diffraction limit;
  * vignetting;
  * the two dominant blur aberrations against the Airy radius, with what
    usually cures them and the surface contributing most (balanced designs are
    not scolded);
  * distortion;
  * field curvature against the depth of focus;
  * edge and centre thickness;
  * intersecting surfaces;
  * apertures beyond a surface;
  * uncoated surfaces reflecting > 1 %.
* **Validation:**
  * **AST-1:** the best-form K minimises S_I (Welford §12.2).
  * **AST-2:** the thin-lens achromat's F–C focal difference.
  * **AST-3:** the paraboloid on axis.
  * **AST-4:** the review flags what is wrong and stays quiet on a good design.

### Scripting (Script tab)

* **In-app scripts.** JavaScript runs in a sandboxed worker with the engine:
  * `pt.call(request)`, and `pt.req(cmd, extra)` for a request on the current
    design;
  * `print`, `table` and `plot`;
  * `pt.progress`;
  * `pt.setDesign(prescription)`, which offers a design to adopt.
* **Controls:** Stop ends a script at once. The script is saved with the
  design.
* **Examples:**
  * a bending sweep;
  * chromatic focal shift;
  * a custom Monte Carlo;
  * a glass search in the database;
  * a ray table as CSV;
  * a re-optimisation.

### Version history (File → Version history…)

* **Versions.** Named versions and automatic checkpoints are kept in the design
  and saved with it, up to 40. Checkpoints are taken before an optimisation, a
  global search, an assistant fix, a stock-lens substitution, a script's
  design and a restore.
* **Actions:** restore, delete, and compare with now (row-by-row differences,
  focal length and RMS spot).
* **Undo:** undo does not touch the version list.

## Changes in 0.27.0 — validation review and numerical robustness, ultrafast pulses, partially coherent imaging, camera sensors, STOP analysis, cost-aware tolerancing, stock-lens matching

### Review of the physics validation suite

The suite was reviewed case by case. Two new groups were added: **Robustness**
(ROB-1…12) tests edge cases, and **Classics** (CLS-1…11) tests closed-form
results from the literature. The suite now has 318 cases, all passing, and the
JavaScript port agrees on 444 conformance requests (worst 6.8e-9). The review
found and fixed these problems:

* **Grazing incidence.** At exactly 90°, the p admittance N²/cos θ divided by
  zero. A floor |q| ≥ 1e-12 now applies at every admittance site, in both the
  isotropic and anisotropic solvers. R → 1, T → 0, and everything stays finite
  (ROB-1, ROB-2).
* **Near-degenerate anisotropic modes.** The quartic for the four
  partial-wave q values in a film has a near-double root when the film is
  nearly isotropic or its optic axis is normal or in-plane. The two
  eigenvectors then came from an ill-conditioned matrix. A new solver fixes
  this: it finds the near-null space of M(q̄) (Jacobi on MᴴM) and solves a
  reduced 2×2 eigenproblem, then refines each root by adjugate inverse
  iteration and a Rayleigh-functional Newton step. Energy is conserved to
  rounding from 0 to 1e-6° and 0 to 90° (ROB-3).
* **Conic intersection.** The quadratic for a ray–conic intersection lost
  digits by cancellation on near-flat surfaces and near-tangent rays. It now
  uses the stable form q = −(b + sign b·√disc)/2 with the roots c/q and q/a
  (ROB-8, CLS-1…4).
* **Square roots of round-off.** Refraction, grating diffraction and crystal
  refraction took √(1 − sin²) of values that rounding pushed slightly below
  zero, at the critical angle, at the tangent ray and at Rayleigh anomalies.
  These cases are now guarded: the flux factor is finite, and a tangent or
  grazing ray carries no power (ROB-5, ROB-8). A crystal ray with zero
  incident normal component now returns early instead of dividing by zero. The
  Lu–Chipman retardance clamps its arccos argument, so a half-wave retarder
  gives exactly 180° (ROB-12).
* **Gratings and dispersion.** An incidence angle of 90° or more on a grating
  is now a clear error. A Sellmeier formula used outside its range, where it
  can give n² < 0, now raises an error that names the material and
  wavelength, instead of producing NaN rays (ROB-9). The coating scan no
  longer reports round-off as a phase jump or as a tiny negative absorptance.
* **Physical optics propagation (limitation, now quantified).** The far-zone
  representation has a relative error of about 1/(k|s|) = (θ²/2)(z_R/z). POP
  now reports this estimate and warns when it exceeds 1e-3. ROB-11 checks the
  estimate against the exact angular-spectrum result.
* **Sweeps and transforms (ROB-6, 7, 10).** Four systems were moved rigidly in
  global coordinates: a doublet, a biaxial plate, an RCWA grating and an
  off-axis paraboloid. Path, transmission, diattenuation, retardance, and exit
  point and direction were unchanged. The PRT matrix is continuous through
  normal incidence from every azimuth. A calcite plate's path follows
  n_e(θ) through a full 180° turn of the optic axis.
* **Classics (CLS).**
  * Imaging: aplanatic points of a sphere; Descartes' ellipsoid and hyperboloid
    lenses; an exact meridional trace.
  * Interfaces and stacks: Stokes relations; reciprocity of an absorbing stack;
    Helmholtz reciprocity through a tilted, decentred singlet; Kretschmann
    surface-plasmon resonance against the three-layer Airy formula.
  * Polarization and interference: Pancharatnam–Berry phase of a rotating
    half-wave film; Malus's law; the Fabry–Pérot Airy function.

### New features

Each feature works in both engines and has validation cases, conformance
requests, an app view and an example.

* **Ultrafast pulses** (`pulse`; `pulse.rs`):
  * **Outputs:** group delay, GDD and TOD along the chief ray, from the traced
    phase; the pulse-front delay across the pupil, relative to the chief ray
    (Bor 1988); and the focal pulse of a Gaussian or sech² input with any GDD
    pre-compensation.
  * **Validation:** PUL-1…4 cover fused-silica GDD from the Sellmeier formula,
    chirped-pulse broadening, Bor's lens pulse-front delay and a
    dispersion-free mirror.
  * **App and example:** Analysis → Ultrafast pulse; example *Ultrafast*.
* **Partially coherent imaging** (`partial_coherence`; `pcoh.rs`):
  * **Method:** Abbe summation over disk, annular or dipole sources, for bar,
    sine and edge objects, with a contrast-versus-frequency sweep.
  * **Validation:** PCI-1…4 cover Hopkins' weak-object transfer (the
    source–pupil overlap), the σ = 1 incoherent limit, the three-beam coherent
    cutoff and the coherent edge response.
* **Camera sensor** (`sensor`; `sensor.rs`):
  * **Model:** pixel sampling with fill factor, QE, full well, Poisson shot
    noise, read noise, dark current and ADC bits.
  * **Polarization camera:** an optional division-of-focal-plane camera
    (0/45/90/135° micro-polarizers with a finite extinction ratio) with Stokes
    reconstruction.
  * **Validation:** SEN-1…4 cover photo-electrons, photon transfer, pixel MTF
    and DoFP reconstruction.
* **STOP analysis** (`fit_deformation`, `stop_analysis`; `stop.rs`):
  * **Input:** a surface deformation as Fringe Zernike terms, which can be
    fitted to FEA nodal displacements with piston and tilt removed.
  * **Tracing:** the deformation is traced exactly, by Newton iteration on the
    base sag plus the deformation. The load case can also include rigid-body
    decentre, tilt and axial shift, and a soak temperature.
  * **Outputs:** RMS spot, boresight, focus shift, wavefront and Strehl,
    compared with the nominal design. Prescription rows accept a
    `deformation`.
  * **Validation:** STOP-1…4.
* **Cost-aware tolerancing and assembly simulation** (`tolerance_cost`;
  `tolcost.rs`):
  * **Allocation:** tolerances are allocated to minimise a reciprocal cost
    model subject to an RSS budget, using the Lagrange solution
    tᵢ ∝ (bᵢ/sᵢ²)^{1/3} with an active set at the manufacturable limits.
  * **Assembly simulation:** Monte Carlo of the allocated tolerances, with
    compensators that snap to a spacer kit.
  * **Per-row tolerances:** `tolerance` gains `per_row` overrides and
    compensator `steps`.
  * **Validation:** COST-1, COST-2, ASM-1.
* **Stock-lens matching** (`stock_catalog`, `stock_match`; `stock.rs`):
  * **Catalogue:** a generic, formula-generated set of 252 lenses: N-BK7
    plano-convex, biconvex and plano-concave singlets, and cemented
    N-BK7/N-SF11 achromats, D 6–50.8 mm.
  * **Matching:** a user catalogue can be added. Candidates are filtered by
    focal length and by a diameter envelope, and tried in both orientations.
    For each, the neighbouring air spaces are re-optimised for RMS spot with
    the system EFL held. Results are ranked by RMS spot, first among those that
    keep the system EFL within a tolerance.
  * **App and example:** Analysis → Stock-lens matching, with “Use” to
    substitute a lens; example *Stock lens*.
  * **Validation:** SLM-1, SLM-2.

## Changes in 0.26.0 — colour and photometry, schematic eye and eye box, diffractive surfaces and metasurfaces, measured light sources, inverse illumination design

* **Colour** (`colour`/`color`, `coating_colour`; `crates/pt-api/src/colour.rs`):
  CIE 1931 2° observer and D65 / A illuminants (380–780 nm, 5 nm), XYZ, xy,
  u′v′, sRGB (with an in-gamut flag) and McCamy CCT of a reflectance,
  transmittance or emission spectrum; `coating_colour` gives the colour of a
  coating's unpolarized R and T at a list of angles, in its environment. App:
  Coatings → Colour (CIE diagram and swatches).
* **Photometry in `nsc_trace`**: each detector reports luminous flux (lm per
  W launched, 683 lm/W × ȳ), an illuminance map and peak (lux) and the colour
  of the detected light; the far field adds candela. App: luminous flux, peak
  lux and colour tiles; Map → Illuminance.
* **Schematic eye and eye box** (`eye_rows`, `eyebox`; `eye.rs`): the
  Escudero-Sanz–Navarro wide-angle eye (aspheric cornea and lens, Cauchy
  media, accommodation 0–10 D, 60.42 D unaccommodated). `eyebox` places it
  behind the instrument and moves it over a grid of pupil positions: per
  position and field, brightness, retinal blur (arcmin), perceived direction,
  pupil swim and uniformity. App: Analysis → Eye box; example *Eye box: 4×
  Kepler telescope seen by an eye*.
* **Diffractive surfaces and metasurfaces** (`grating.phase`; `rcwa.rs`,
  `system.rs`): a phase profile `radial` (Zemax Binary 2 polynomial),
  `hyperbolic` (ideal metalens, `focal_mm` at `design_um`) or `linear`; each ray
  diffracts with the local period 2π/|∇φ| and orientation and gains m·φλ/2π of
  optical path; efficiency `ideal`, scalar `kinoform` sinc²(m_b λ₀/λ − m), or
  RCWA solved locally. Examples *Hybrid achromat: refractive + diffractive* and
  *Metalens: hyperbolic phase, f = 20 mm*.
* **Measured light sources** (`parse_ies`, `parse_ldt`, `parse_rays`;
  `luminaire.rs`): IES LM-63 (type C, TILT, multipliers, all symmetries) and
  EULUMDAT files become candela tables with total lumens; `nsc_trace` sources
  `luminaire` (sampled from the table's flux CDF, optionally from an emitter
  disk) and `rays` (ray files x y z l m n power wl). The angular far field
  (`far_field: {kind: "angular"}`) bins escaping light into a candela table
  and writes it out as an LM-63-2002 file. App: Load .ies / .ldt…, Load ray
  file…, Far field → Candela table, Download .ies.
* **Inverse illumination design** (`illum_design`; `illum.rs`): for a
  Lambertian, isotropic or measured source and a uniform, Gaussian, ring or
  tabulated target on a disk, a rotationally symmetric freeform lens (inner
  sphere about the source, freeform outer face) or aluminium reflector by
  energy mapping, an RK4 integration of Snell's law in polar form and a
  least-squares fit to a paraboloid plus even asphere; `verify_rays` traces
  the result with the Monte Carlo and returns the radial irradiance and its
  uniformity. App: Lens → Non-sequential → *Design an illumination optic…*
  with *Use this design*; example *LED spotlight: freeform lens for a uniform
  disk (inverse design)*.
* **Fix: ray–conic intersection** (`conic_roots`, both engines): the roots of
  the conic quadratic are now computed in the cancellation-free form
  (q = −(b + sign b √Δ)/2, t = c/q and q/a). For a ray starting on a surface
  the far root used to be lost to rounding, which could produce a spurious hit
  near a sphere's centre in non-sequential traces.
* Validation: 274 cases (new groups Colour and photometry, Schematic eye and
  eye box, Diffractive surfaces and metasurfaces, Measured sources, Inverse
  illumination design). Conformance: 420 requests agree to 1e-8.

## Changes in 0.25.0 — non-sequential sources and stray light, surface modes, physical optics, merit function editor, coating environment and laser damage, design reports

* **Surface modes** (row `surface_mode`: `auto`, `refract`, `reflect`, `split`,
  `absorb`, `pass`; `pt_core::surface::Behaviour`): `reflect` makes a row a
  mirror, `refract`/`reflect` keep only that wave in ray splitting and the
  non-sequential tracer (total internal reflection is kept), `absorb` stops
  rays (status `absorbed`, counted in `split` totals), `pass` makes a row a
  dummy that both tracers ignore. App: Mode in the surface editor.
* **Non-sequential Monte Carlo with sources and detectors** (`nsc_trace`,
  `crates/pt-api/src/nsc.rs`, `PreparedScene::walk`): sources `collimated`,
  `point` (cone), `lambertian` (disk), `sphere` (lamp) and `gaussian`
  (FWHM angles, waist), with power, ray count, wavelengths and polarization;
  at every interface one child (reflected or transmitted wave, crystal mode,
  grating order, scattered direction) is chosen with probability proportional
  to its power and carries the power of all of them, with Russian roulette
  below `threshold`. Detector rows bin irradiance maps, split into direct,
  ghost and scattered light; escaping light goes into a far-field intensity
  map; per-surface absorbed power and sample paths are returned. Both engines
  draw the same mulberry32 random numbers, so results agree to rounding.
* **Non-sequential mode in the Lens view**: Sequential / Non-sequential at the
  top of the layout; sources and detectors editor, ray paths drawn in the
  layout, irradiance and stray-light maps (linear or log), detected / absorbed
  / escaped tiles. Example *AR waveguide: polarization-grating couplers
  (non-sequential)*: an N-SF11 plate with liquid-crystal polarization-grating
  in- and out-couplers (anisotropic RCWA, period 0.44 µm) carries right-circular
  532 nm light by total internal reflection to an eye-box detector (about 19 %
  of the light, against 0.5 % for left-circular).
* **Physical optics propagation** (`pop`, `crates/pt-api/src/pop.rs`): a
  complex field on an N × N grid (64–2048) carried with a Gaussian pilot beam:
  angular spectrum near a focus, and far from it a direction-cosine grid
  against an exact spherical reference (one FFT between waist and far zone).
  Each surface is crossed by local rays (exact refraction or reflection, sag
  and obliquity in the optical path, ray-tube Jacobian, aperture, coating or
  Fresnel amplitude). Gaussian, top-hat and fibre-mode beams; per-plane power,
  D4σ radii, peak and axis irradiance; image irradiance map (auto-zoomed,
  `out_span`) and exact fibre-mode coupling. App: Analysis → Physical optics
  propagation.
* **Merit function editor** (`operands.custom` in `optimize`,
  `global_optimize` and tolerance compensators): each operand runs any
  analysis command on the design being optimised, picks numbers from its
  output by a path (`planes[-1].power`, `curves[*].tangential`, negative
  indices, `*` wildcards), reduces them (`mean`, `max`, `min`, `sum`, `rms`,
  `maxabs`) and adds a target, `min` or `max` residual with a weight
  (identical requests run once per evaluation). App: Optimize → Operands, with
  presets (EFL, paraxial focus, distortion, field curvature, Seidel terms,
  axial and lateral colour, MTF at a frequency) and custom requests; values
  now/before are shown.
* **Coating environment** (`environment` in `coating_scan` and
  `coating_field`): per layer `n_e = √(n² + (1 − P)·RH·(n_w² − 1)) +
  (dn/dT)·ΔT` and `d_e = d·(1 + α·ΔT)` with packing density P, thermo-optic
  coefficient and film expansion for high- and low-index layers (or per
  layer). **Standing-wave field and laser damage** (`coating_field`,
  `crates/pt-api/src/coatfield.rs`): |E|² through the stack (s, p with the
  normal component, or unpolarized) relative to the incident wave, per-layer
  peaks and absorbed fractions, and a damage threshold from intrinsic layer
  and substrate thresholds (F/|E|²_peak, scaled by √(τ/τ_ref)). App:
  Coatings → Environment (shifted curve over the reference) and E-field
  (shaded layers, peak, front-surface field, damage estimate).
* **Design reports** (`report`, `crates/pt-api/src/report.rs`): a
  self-contained printable HTML report — summary, layout, prescription, spot
  diagrams, MTF, Seidel aberrations, field curvature and distortion,
  polarization across the pupil, tolerancing and element drawings; sections
  that cannot be computed say why. Both engines produce the same document,
  byte for byte. App: File → Design report…; Python `polartrace.report(engine,
  request, "report.html")`; CLI `pt report request.json --out report.html`.
* Validation 254/254 (new: MODE-1/2, NSC-1…4, POP-1…4, OPT-7, CF-1…4).
  Conformance 398/398 Rust ↔ JS.

## Changes in 0.24.0 — whole-field imaging, thermal, scatter, freeforms, beams and fibres, global search, native Python, drawings and CAD

* **Whole-field image simulation** (`image_sim` with `mode: "field"`): Mueller
  PSFs at a grid of field nodes (`field_grid` nx, ny, x_max, y_max) and
  wavelengths (`wl_weights`), each shifted by its chief-ray displacement from
  the ideal (f·tanθ, or m·h for a point source) mapping, splatted onto the
  scene grid and convolved by FFT, then blended with bilinear field weights.
  Options `extent_um`, `center`, `pixels` (32–1024), scene `cycles`. Nodes
  report distortion, Strehl and transmission; `undersampled` warns when the
  PSF grid is coarser than the scene. App: Image simulation → Area: whole field.
* **Thermal effects**: `Material::Thermal` with the Schott dn/dT formula
  from AGF `TD`/`ED` data (built in for N-BK7); `Prescription.thermal`
  (`temperature_c`, `reference_c`, `mount_cte`) rescales glass thicknesses
  (glass CTE), air gaps (mount CTE), radii, apertures and aspheric terms; rows
  without thermal data keep their index. Row `thermal_gradient` (`delta_k`,
  `radius`, `youngs_gpa`, `stress_optic`, `cte`) adds the radial stress
  birefringence of a parabolic temperature profile. App: Lens → Temperature;
  stress pattern "thermal gradient".
* **Scatter in ghost analysis** (`pt_core::scatter`, row `scatter`): Lambertian,
  Gaussian and Harvey (ABg-style) BSDFs with a total integrated scatter, side
  (reflect/transmit/both) and a depolarized fraction, sampled on a polar grid
  of directions; `ghosts` and `split` follow scattered branches up to
  `max_scatter` events (signatures carry `~`, branches report `depolarized`).
  App: Scatter section in the surface editor; example *Stray light: scatter
  from a dusty doublet*.
* **Freeform surfaces**: `kind: "zernike"` (Fringe 37 terms or Standard/Noll,
  `zernike`, `zernike_set`, `norm_radius`) and `kind: "qcon"` (Forbes Q-con,
  `qcon`), both on a conic base, in both engines (`pt_core::freeform`).
  Optimiser variables `zernike`, `qcon` and `poly` with a `term` index; the
  thermal model scales them. Zemax import reads FZERNSAG, SZERNSAG and
  XPOLYNOM extra data (XDAT) with a warning to check the sag. App: surface
  types Zernike freeform and Q-con asphere, coefficient lists, Optimize →
  Freeform terms column; example *Freeform: Q-con singlet at f/2*.
* **Gaussian beams and fibre coupling** (`crates/pt-api/src/gauss.rs`):
  `gaussian_beam` carries an elliptical, M² Gaussian beam through the system
  with q-parameters and real-ray ABCD matrices (x and y; tilts and folds
  allowed), reporting radius, wavefront radius, waist and its distance and
  Rayleigh range after every surface and a beam-radius profile.
  `fiber_coupling` samples the beam as rays, traces them with full
  polarization and overlaps the field just after the last lens with the
  fibre mode (exact spherical wavefront); single-mode or PM (`slow_axis_deg`,
  slow/fast power and PER), offset, defocus, tilt, through-focus scan.
  App: Analysis → Gaussian beam and Fibre coupling; example *Fibre coupling:
  asphere into SMF-28 at 1550 nm*.
* **Global optimisation** (`global_optimize`, `crates/pt-api/src/global.rs`):
  local DLS, then glass substitution (every candidate glass on the listed rows,
  re-optimised, best kept; `passes`), then random multi-starts (`starts`,
  `spread`, `seed`) around the best design. **Tolerance compensators**:
  `compensators` (optimiser variables re-optimised for every perturbation and
  Monte Carlo trial, `compensator_iter`, `compensator_rays`; their moves are
  reported). App: Optimize → Global search; Tolerance → compensator
  "Re-optimise the Optimize tab's variables".
* **Native Python module** (`crates/pt-py`, pyo3, abi3): `pip install ./python`
  (maturin) links the engine into Python as `polartrace._native`; `Engine()`
  uses it when present (no process, GIL released) and falls back to `pt api`.
  `Engine(backend="native" | "process")`.
* **Element drawings and CAD export** (`crates/pt-api/src/cad.rs`): `drawing`
  returns an SVG drawing of one element (section with centre/edge thickness and
  diameter, surface data, ISO 10110 codes from `tolerances`) and the data of
  all elements (thicknesses, sags, volume); `cad_export` writes STEP AP214
  (exact spherical, flat and cylindrical faces) or ASCII STL (any surface) in
  global coordinates, with `edge_margin` and `mirror_thickness`. Both engines
  write identical text. App: File → Export CAD, Analysis → Element drawings.
* Validation 239/239 (new: IMG-4/5, THM-1…3, SCT-1…3, FF-1…5, GB-1/2,
  FC-1…4, GO-1…3, CAD-1…3). Conformance 378/378 Rust ↔ JS.

## Changes in 0.23.0 — polarized image simulation, Python interface

* **Polarized image simulation** (`image_sim`, `crates/pt-api/src/imagesim.rs`):
  a scene is imaged through the Mueller PSF of the first field (primary
  wavelength, assumed isoplanatic over the scene), with the request's input
  polarization (else unpolarized) and an `analyzer` (`none`, `linear`
  `angle_deg`, `circular` `handedness`): S_out,k = Σⱼ MPSF_kj ⊗ (scene·S_in,j),
  I = a·S_out, by FFT on the MPSF grid (circular convolution; normalised so a
  uniform unpolarized scene gives the pupil-averaged transmission). Scenes:
  `bars`, `sine`, `checker` (`period_um` or `period_airy`, `angle_deg`), `star`
  (`spokes`), `edge`, `point`, `image` (`data` rows 0…1, `pixel_um`). Returns
  the scene, image and four Stokes images (cropped to ±`crop` pixels), the same
  scene through the aberration-free non-polarizing pupil of the same shape
  (`reference`), Michelson contrast of both in a central circle and their
  ratio, means, pixel size and Airy radius. `psf::psf_core` now holds the
  Jones-pupil → ARM → MPSF step shared by `psf_matrix` and `image_sim`.
  App: Polarization → Image simulation (scene, analyzer, image vs
  aberration-free, scene vs image or Stokes images, shared or per-panel
  brightness, Load picture… converts a PNG/JPEG to grey levels); example
  *Image simulation: Cassegrain between crossed polarizers*.
* **Python package** (`python/`, `pip install -e python`): `polartrace.Engine`
  keeps one `pt api` process and exposes every engine command as a method
  (`eng.trace(...)`, `eng.image_sim(...)`, …) plus pipelined `call_many`;
  engine errors raise `PolartraceError`. Builders for materials, coatings,
  rows, prescriptions, sources and polarization states; `load_request` reads
  designs saved by the workbench's new **File → Export for Python/CLI**;
  `polartrace.arrays` gives NumPy views of images, Stokes images, Mueller PSFs
  and complex matrices. Examples: overcoat sweep, image contrast through a
  Cassegrain, Monte Carlo on retardance. Tests: `python -m pytest python/tests`.
* Validation 214/214: IMG-1 (sine-target contrast of an aberration-free f/5
  mirror = the circular-pupil diffraction MTF at three frequencies, within
  the 63 × 63 pupil sampling), IMG-2 (stress-birefringent window between
  crossed polarizers passes sin²(δ/2)), IMG-3 (crossed + parallel analyzer
  images add up to the unanalyzed image, 1e-12).
* Conformance 343/343 Rust ↔ JS; the Verify tab replays 218 cases.

## Changes in 0.22.0 — stress birefringence, polarization tolerancing, glass catalogues

* **Stress birefringence** (`pt_core::stress`, row field `stress`): a weak,
  spatially varying linear birefringence in the glass after a row, given in
  nm/cm (Δn = b·10⁻⁷) with its slow axis in the row's local x–y plane:
  `{"kind": "uniform", "nm_per_cm", "angle_deg"}` or
  `{"kind": "radial", "nm_per_cm", "radius", "power"}` (b = b₀(r/R)^p, slow
  axis radial for b₀ > 0, tangential for b₀ < 0). Each ray segment in that
  medium gets the retarder k kᵀ + e^{iδ/2} a aᵀ + e^{−iδ/2} b bᵀ, integrated
  in 8 steps (1 for uniform); it is folded into the PRT and Jones matrix of the
  surface that ends the segment, so every polarization analysis sees it. OPL
  is unchanged. Not applied inside crystals or by the non-sequential
  splitter. App: Stress birefringence section in the surface editor, "stressed"
  tag; example *Stress birefringence: edge-clamped window*.
* **Polarization in tolerancing**: every evaluation reports RMS spot, RMS
  retardance, mean diattenuation, mean cross-polarized leak and mean
  transmission (`nominal_metrics`, per-perturbation `metrics_plus`/`_minus`,
  Monte Carlo `metrics` with mean, σ, min, p10, p50, p90, max). `criterion`
  chooses which one ranks the table and drives the RSS and Monte Carlo
  summary (`transmission_mean`: a fall counts as worse). New perturbations:
  `coating_frac` (every layer of a surface's coating scaled by 1 ± f; default
  1 %) and `stress_nm_per_cm` (uniform stress in each glass element; ±45° in
  the table, random azimuth in the Monte Carlo; default off). `optimize` and
  `tolerance` share one per-ray polarization routine (`optimize::ray_pol`).
  App: Tolerance tab criterion, coating and stress fields, Δ retardance / Δ
  leak columns and nominal + Monte Carlo 90 % tiles for the other figures.
* **Zemax glass catalogues**: `parse_agf {text}` reads an `.agf` catalogue
  (decode UTF-16 first; the app does) into `Material::Zemax {name, formula,
  coeffs, k_wl, k}` — all 13 Zemax dispersion formulas (`material::zemax_formula`)
  and an extinction coefficient from the `IT` internal-transmittance lines,
  κ = −λ ln τ/(4πd), interpolated in λ. `import_zmx` accepts `glasses:
  [{name, material}]` and uses them before the built-in catalogue. App:
  Materials → Import glass catalogue (.agf) (skips obsolete glasses by
  default); later Zemax imports use the loaded glasses. Sample catalogue:
  `data/agf/sample_catalog.agf`.
* Validation 211/211: STR-1…4 (uniform plate retardance and fast axis, sign
  against a birefringent thin film, radial patterns of both signs, OPL
  unchanged), TOL-P1 (stress tolerance → δ = 360°·b·L/λ), TOL-P2 (coating
  thickness tolerance → single-layer AR transmission, spot unchanged), AGF-1…4
  (catalogue N-BK7/N-SF11 = built-in Sellmeier to 1e-15, Schott power-series
  BK7 n_d, IT round trip, Zemax import with the catalogue).
* Conformance 336/336 Rust ↔ JS; the Verify tab replays 209 cases.

## Changes in 0.21.0 — grating ghosts, multi-configuration optimization, coating designer

* **Gratings in non-sequential ray splitting** (`ghosts` and `split`): at a
  grating surface every propagating diffraction order becomes a branch —
  reflected orders only on mirror rows, reflected and transmitted orders on
  transmission gratings, the one configured order for the ideal model. Each
  branch carries the RCWA Jones matrix of its order (same solver and cache as
  the sequential tracer, keyed by surface and side of incidence; grooves without
  a given medium are filled with the surface's front medium), the order's flux
  factor Re k_z,m/k_z,0 and, in `split`, the order's phase m·(λ/Λ)·x in the OPL.
  Labels: ghost signatures read `0T(m=+1)`, ghost `steps` gain the order as a
  third element (`[0, "T", 1]`), split steps report `mode: "m=+1"`.
  `pt_core::system::grating_order_m` gives any order of a grating; the
  sequential `grating_order` is unchanged (bit-identical results).
* **Optimization across configurations**: `optimize` takes
  `configs: [{prescription, operands?, weight?}]`; the merit is the sum over
  configurations of weight × merit, each traced with the request's source.
  Variables gain `config: k` (vary in configuration k only); without it they are
  shared. The response adds per-configuration `configs: [{start, now}]` and
  `active` (whose diagnostics fill `start`/`now`). App: Optimize → Configurations
  "All N configurations together": ticked variables on configuration parameters
  (thickness, radius, conic) become one variable per configuration, the rest
  are shared; a table sets each configuration's weight and EFL target
  ("Targets from current EFLs"); one tile per configuration shows its RMS spot
  and EFL. Results are written back to every configuration.
* **Thin-film coating designer**: new command `coating_optimize` (coating,
  incident and exit media, targets, layer variables). Targets on `R`, `T`, `A`,
  `Rs`, `Rp`, `Ts`, `Tp`, `retardance_r` (arg r_p − arg r_s + 180°),
  `retardance_t`, `diattenuation_r`/`_t` ((s − p)/(s + p)), each at one
  wavelength and angle or over a band (`wl`/`aoi_deg` as `[from, to]`,
  `points` samples), with `kind` `eq`, `max` or `min` and a weight;
  retardance residuals count in units of 100°. Damped least squares on the
  physical thicknesses of top-level layers (≥ 0, optional bounds); with
  `remove_below_nm`, layers that thin below the limit are deleted, equal
  neighbours merged, and the run restarts (`source` maps output items to input
  items). App: Coatings → Designer (targets table, layers to vary, removal
  limit) applies the result to the coating in place (Undo restores it) and
  reports RMS and worst errors per target before and after.
* Examples: *Binary phase grating: every order as a ghost branch* and
  *Coating designer: broadband AR at 0–30°*.
* Validation 201/201: GRT-10 (split branches of a lossless grating in air =
  RCWA efficiencies of every order, powers sum to 1 within 1e-12), OPT-5
  (multi-configuration optimiser with one configuration = plain run, exactly),
  OPT-6 (conflicting EFL targets on a shared variable meet at the weighted mean,
  1:1 and 1:3), CDS-1 (single √n_s layer converges to the quarter-wave
  thickness), CDS-2 (a 3 nm layer between two equal layers is removed and its
  neighbours merged into one quarter-wave layer), CDS-3 (overcoated silver
  tuned to zero retardance at 45°, checked independently with `coating_scan`).
* Conformance 318/318 Rust ↔ JS; the Verify tab replays 201 cases.
* Split output: the azimuth ψ of a branch is reported only when its linear
  part exceeds 10⁻⁹ of S₀ (circular branches of polarization gratings made it
  ill-conditioned). Ghost paths of equal power within 1e-9 are ordered by
  signature in both engines.

## Changes in 0.20.0 — anisotropic gratings

* **Birefringent gratings**: `grating.ridge_medium` / `groove_medium` take any
  thin-film `Medium` (isotropic, biaxial with Z-Y-Z Euler angles, or an explicit
  tensor), axes in the grating frame (x along the grating vector, y along the
  grooves, z the normal). An anisotropic layer is solved as the first-order
  system d[eₓ, e_y, hₓ, h_y]/dz = M[…] (4·(2N+1) modes, split into forward
  and backward by Im q, or by Re q when real) with the permittivity blocks of
  Li's factorization rule for general tensors (L. Li, J. Opt. A 5, 345 (2003)):
  the nine functions 1/εxx, εxy/εxx, …, εzz − εzx εxz/εxx, each continuous-
  times-discontinuous, then E_xx = ⟦1/εxx⟧⁻¹ etc. The boundary solution is the
  0.19 one generalised to unpaired forward/backward modes. Isotropic gratings
  keep the faster 2M×2M path (results unchanged).
* **Liquid-crystal polarization gratings**: `profile: "polarization"` fills the
  layer with the ridge medium turned about z by π·x/Λ (Fourier coefficients
  from 512 samples per period). Circular polarizations go to opposite first
  orders.
* `grating_efficiency` also reports circular-input efficiencies
  (`r_rcp`, `r_lcp`, `t_rcp`, `t_lcp`; rcp = S₃ > 0, the engine's convention).
* App: profile (binary / polarization grating), birefringent ridge (n_o, n_e,
  optic-axis tilt and azimuth) in the surface editor and the Gratings tab;
  "circular" toggle in the Gratings plot and table; liquid-crystal materials;
  example *Liquid-crystal polarization grating: circular beam splitter*.
* Validation 195/195: GRT-7 (uniform tilted biaxial layer as a grating =
  anisotropic thin-film solver, 4e-15), GRT-8 (energy conservation of
  birefringent lamellar and polarization gratings, conical), GRT-9
  (polarization grating vs thin-grating theory η₀ = cos²(πΔn·d/λ), circular
  light into a single first order).
* Conformance 306/306 Rust ↔ JS; the Verify tab replays 192 cases.

## Changes in 0.19.0 — gratings, polarization optimization, field maps, configurations, undo

* **Gratings (RCWA)**: new `pt_core::rcwa` — rigorous coupled-wave analysis
  (Fourier modal method) of a lamellar grating under conical incidence:
  Laurent's rule for the components tangential to the ridge walls, Li's
  inverse rule for Ex; layer modes from the eigenvectors of PQ (Householder
  → Hessenberg, shifted complex QR, back substitution, all written out so both
  engines agree to rounding); stable boundary solution with backward modes
  referred to the far interface. Command `grating_efficiency` (efficiency of
  every order, TE and TM, reflected and transmitted, angles, sums).
* **Grating surfaces**: any row can carry `grating {period_um, depth_um, fill,
  angle_deg, order, ridge, groove, model: rcwa|ideal, harmonics, t_pass,
  t_block}`. The ray continues in the chosen order (grating equation with the
  ruling's gradient projected into the tangent plane; evanescent orders stop
  the ray), with the order's full (s, p) → (s′, p′) Jones matrix, the flux
  factor Re k_z′/k_z and the ruling phase added to the optical path. Mirror
  rows are reflection gratings. `ideal` gives a perfect polarizer/grating.
  RCWA solutions are cached per surface and incidence. Not yet in
  non-sequential ray splitting.
* **Gratings tab**: efficiency of each order against angle, wavelength,
  height, period or fill (linear or log), table of orders at the working
  point, energy totals, extinction ratios; works on a grating surface of the
  design or a stand-alone grating. Examples: *Grating spectrometer (600
  lines/mm, RCWA)*, *Wire-grid polarizer in a fast cone*.
* **Polarization optimization**: operands `retardance`, `diattenuation`,
  `leak` (field orthogonal to the input carried by the non-polarizing
  transport Q), `transmission_min`, one residual per ray; variable
  `layer_nm` (coating layer thickness, ≥ 0, quarter-waves converted; `tied`
  pairs keep a coating shared by several surfaces identical); diagnostics
  `ret_rms_deg`, `dia_mean`, `leak_mean`, `t_mean`. Optimize tab: polarization
  targets, coating-layer variables, spot weight 0 allowed. Example: *Fold
  mirror: tune the overcoat to cancel retardance* (30° → 0.3° in 9 steps).
* **Field maps** (`field_map`): one Jones pupil per point of a field grid (or
  object-point grid), summarised by the Lu–Chipman decomposition of the
  pupil-summed Mueller matrix, pupil means and maxima, chief ray, leak,
  depolarization index, Strehl, RMS wavefront. Polarization → *Across the
  field* with fast-axis / transmission-axis lines.
* **Multiple configurations** (app): per-configuration values of chosen
  surface parameters (thickness, radius, conic, aperture, decenters, tilts,
  material, coating, mirror), switcher in the header, other configurations
  drawn in the layout, comparison table. Example: *Telephoto zoom: three
  configurations*.
* **Undo / redo** of every edit (↶ ↷, Ctrl+Z / Ctrl+Shift+Z), loads and whole
  optimizer runs as single steps.
* Fixes: a function declared twice in each engine silently replaced the
  first (`focusSums` in the JS engine; the Rays-tab renderer hid the Lens
  tab's ray-source panel in 0.18); the build now refuses duplicate
  declarations. Field-map orientations are kept on (−90°, 90°].
* Validation 192/192: GRT-1 (energy conservation, conical, 1e-10), GRT-2
  (uniform layer as a grating = thin-film solver, transmission and
  reflection, 1e-12), GRT-3 (zero depth = Fresnel), GRT-4 (grating equation),
  GRT-5 (reciprocity of a lossy metal grating), GRT-6 (wire-grid convergence
  with Li's rule; extinction ≈ 16 000:1).
* Conformance 300/300 Rust ↔ JS; the Verify tab replays 190 cases.

## Changes in 0.18.0 — ray data table, tracked-data toggles, per-surface views

* **Rays tab**: every ray at every surface (or the last surface each ray
  reached, or one chosen surface) as a spreadsheet: sticky header and first
  column, tap a heading to sort, filter to rays that got through or were
  stopped, select a row and open that ray in the Lens tab's inspector.
  Virtual scrolling keeps 100 000+ rows smooth. **CSV export** writes every
  row in the current order and filter at full precision (UTF-8 with BOM, so
  spreadsheets read λ, ψ, χ and ° correctly). Rays come from the Lens-tab
  source or a square pupil grid (11…81 across); row limit 10k/100k/500k.
* **Tracked ray data toggles** (positions, directions and angles, path
  lengths, polarization, Jones matrices), saved with the design in
  `.ptdesign.json` files and share links (`design.track`). Switching
  polarization off traces geometry only: no coating evaluation, PRT, Jones or
  Mueller matrices outside crystals. It applies to the table and the Lens
  trace (whose transmission tile then reads "off").
* **Engine**: new `ray_table` command (columnar: `columns`, `rows`, `rays`,
  `truncated`, `geometric`; options `surface` = `"all"` | `"last"` | index,
  `track`, `max_rows`); `trace` and `spots` accept `track.polarization = false`;
  `spots` and `pupil` accept `surface` (spot diagram and pupil maps on any
  sequential surface; values cumulative up to it). `PreparedSystem::trace_geometric`
  in Rust, `trace(…, geo)` in JS. Ray aiming at the stop now traces geometry
  only: same rays, about 3× faster with coated lenses.
* **Surface pickers**: Spots (any surface; Airy disk and best focus are
  hidden away from the image), Polarization → pupil maps (any surface),
  Poincaré sphere ("Up to surface" cuts the trajectory). Surfaces are counted
  from 1 everywhere, including the Poincaré table and labels.
* **Design name** in the header (tap to rename; "edited" until saved), also in
  the browser tab title. **Loading an example keeps you on the current tab**;
  its notes say where it looks best, with a "Show me" button.
* Fix: `imageSurf` in the JS engine no longer recurses on a system with no
  sequential surface.
* Validation 186/186: RAY-1 (Brewster: table throughput T_p = 1, T_s against
  Fresnel to 1e-12), RAY-2 (geometry-only tracing moves no ray: 0 difference),
  RAY-3 (explicit image surface = default spot), RAY-4 (spot on the first
  surface ≈ a/√2 of the filled pupil).
* Conformance 284/284 Rust ↔ JS; the Verify tab replays 186 cases.

## Changes in 0.17.0 — demo release: lens-design analyses, files, tolerancing

* **Ray and OPD fans** (`fans`): tangential and sagittal fans per field and
  wavelength; transverse aberration relative to the primary chief ray, OPD on
  each wavelength's reference sphere.
* **Field curvature and distortion** (`field_curves`): Coddington T/S foci from
  close ray pairs about the chief ray, and distortion against the paraxial
  height, versus field angle.
* **Seidel sums** (`seidel`): S_I…S_V, C_I, C_II per surface (conics and a₄
  included, mirrors handled), wavefront coefficients, marginal transverse and
  longitudinal aberrations; signs and factors checked against real rays.
* **MTF, through-focus MTF, encircled energy** (`mtf`): unpolarized PSF
  (polarization and depolarization included), all wavelengths on one reference
  sphere so colour counts, weighted complex OTM sum, diffraction-limited
  reference; through focus by re-referencing the stored pupil (no retrace);
  encircled energy exactly from the OTM (`r Σ OTM J₁(2πr|ν|)/|ν| Δν²`) and from
  ray landing points. The Jones pupil now accepts a field index, wavelength
  and reference sphere.
* **Zemax import** (`import_zmx`): units, ENPD (aimed at the stop), wavelengths,
  fields (angle or object height), STANDARD / EVENASPH / COORDBRK surfaces,
  catalog glasses or a Cauchy model from n_d/V_d, mirrors; warnings for
  anything not read. Example: `data/zmx/achromat_example.zmx`.
* **Tolerancing** (`tolerance`): sensitivity table (radius, thickness, decentre,
  tilt, index per surface, both signs), RSS estimate, Monte Carlo (uniform or
  normal, seeded mulberry32 so both engines agree) with a refocus compensator;
  criterion RMS spot over fields; heavily vignetted trials counted as lost.
  New material variant `Offset {base, dn}`.
* **App**: File menu (New, Open, Save `.ptdesign.json`, Import Zemax, Share link
  with the design inside the URL), Help / getting-started dialog (shown on the
  first visit), PNG and CSV export buttons on every panel, new **Analysis** and
  **Tolerance** tabs, refreshed Verify text; version 0.17 everywhere.
* Lu–Chipman half-wave retarder rotation fix (0.16) carried; Jones-pupil OPD now
  uses one reference-sphere routine for the chief ray and the pupil rays.
* Validation 182/182: ANA-1…10 (paraboloid S_I = 0; real-ray spherical,
  sagittal/tangential foci and distortion against Seidel; axial colour against
  paraxial foci; OPD fan of a defocused paraboloid; diffraction MTF and Airy
  encircled energy; symmetric through-focus), ZMX-1…3 (import against native
  entry, inch units, model glass), TOL-1…2 (window in a collimated beam has no
  effect; a scaled paraboloid refocuses perfectly).
* Conformance 273/273 Rust ↔ JS; the Verify tab replays 176 cases.

## Changes in 0.16.0 — partially correlated depolarizers (coherent modes)

The cross-ray case of Martinez §5, so the Mueller PSF no longer has to assume
fully shared modes.

* `depolarizer.correlation = {length_mm: ℓ, mean_jones: ⟨J⟩}` (optional; absent =
  shared modes as before). Between rays meeting the surface d apart the
  covariance is `W⁽ᵐⁿ⁾ = vec⟨J⟩vec⟨J⟩† + ρ(d)(H − vec⟨J⟩vec⟨J⟩†)`,
  `ρ(d) = exp(−d²/2ℓ²)`, in the depolarizer's frame at each ray (a Gaussian
  Schell-model element). `W⁽ᵐᵐ⁾ = H`, so every single-ray result is unchanged.
  The mean is the specular part that stays coherent at any distance;
  `H − vec⟨J⟩vec⟨J⟩† ⪰ 0` is enforced. ℓ → ∞ with ⟨J⟩ = 0 is the shared-mode
  model; ℓ → 0 is spatially uncorrelated scatter (only ⟨J⟩ propagates
  coherently) — the paper's three table rows in one family.
* **Coherent-mode expansion**: W is factored exactly as the mean mode plus
  (pivoted-Cholesky columns of ρ over the intercepts) × (eigen-components of
  H − vec⟨J⟩vec⟨J⟩†); modes of several depolarizers multiply. Each mode is a
  Jones field across the pupil, traced with the same PRT chains, Fourier
  transformed, and the Mueller PSF is Σ_modes M(ARM_k) (accumulated as a
  coherency sum). Unresolved fluctuation power (Cholesky residual, ≤ 1e-8, or
  the mode cap of 1536) is reported. The field is linear in the inserted Jones
  matrix, so four basis traces per ray serve every mode; zero FFT rows are
  skipped — the 31 × 31 example went from 116 s to 12 s in the browser.
* New `coherence` command: two rays from one coherent source, through the
  depolarizers, summed — intensities, cross term `Σ tr(P_A Φ_AB P_B†)`, fringe
  visibility and I(φ) (the paper's §6 two-ray test, for any model).
* `psf_matrix` also reports `m00_total` (full-field sum) and, with correlated
  depolarizers, `correlation` (modes, Cholesky rank, unresolved fraction).
* Lu–Chipman: a half-wave linear retarder (where the rotator/linear-retarder
  split is not unique) is now taken with zero rotation instead of an
  ill-conditioned angle.
* App: surface → Depolarization → "Correlation across the pupil" (full, or
  Gaussian with ℓ and a specular amplitude μ, ⟨J⟩ = μI, with the largest μ the
  matrix allows); Mueller PSF tile with the number of coherent modes and any
  unresolved power; the one-ray depolarization view adds the fringe visibility
  with a second ray; example "Partially correlated diffuser (Mueller PSF)".
* Validation COR-1…6 (167/167 pass): ℓ → ∞ equals the shared-mode PSF to 1e-12;
  ℓ → 0 gives a flat halo m₀₀/N; the full-field energy is ℓ-independent
  (Parseval) to 1e-11; ℓ → 0 with ⟨J⟩ = 0.6 I gives M(⟨J⟩) + (M_d − M(⟨J⟩))/N at
  the centre; two rays with ρ = 0.5 and μ = 0.6 have visibility
  μ² + ρ(1 − μ²) = 0.68 exactly; uncorrelated zero-mean rays have V = 0.
* Conformance: 248 Rust ↔ JS requests agree.

## Changes in 0.15.0 — depolarizing surfaces (spectral decomposition)

Implements L. Martinez, "Polarization ray tracing of depolarizing elements via
spectral decomposition" (2026), after Cloude (1986), Gil & San José (2019),
Yun–Crabtree–Chipman PRT and Zhang et al.'s 3-D coherency matrix.

* `depolarizer` on any row (`pt-core::depol`, mirrored in `web/engine.js`):
  `{mueller: 4 × 4, combine: "after" | "replace", frame: "sp" | "global"}`.
  * **Decompose**: coherency matrix `H₍ac₎₍bd₎ = (A⁻¹MA)₍ab₎₍cd₎`
    (= ½ Σ m_kl σ_k ⊗ σ_l*, with σ₃ = [[0, i], [−i, 0]] for this engine's
    S₃ > 0 = (1, −i)/√2 convention; tr H = 2m₀₀), diagonalised by a cyclic
    complex Jacobi solver written identically in both engines (same
    eigenvectors also for degenerate H); `Jᵢ = √λᵢ unvec(cᵢ)`. Negative
    eigenvalues are clipped (Cloude filtering) and reported.
  * **Embed**: `after` applies the depolarizer after the surface's own
    Fresnel/coating/crystal response, in the outgoing frame
    (`P = O′ Ĵᵢ O′ᵀ · P_surface`); `replace` makes M the whole radiometric
    in→out response (`P = O_out Ĵᵢ O_inᵀ`). `frame: "sp"` is the paper's local
    (s, p) frame; `"global"` the transverse x′ = global x ⟂ k, y′ = k × x′.
  * **Trace**: every combination of components (≤ 4ᴷ, limit 256) follows the
    same geometric ray; **recombine** incoherently as Φ_out = Σ P Φ P†, the 9 × 9
    `Z = Σ P ⊗ P*`, or `M_tot = Σ M(J_tot,i)`.
* New `depolarize` command: one ray, every step reported (H, eigenvalues,
  components, component PRTs, M_tot, Mueller calculus along the same path,
  Φ_in/Φ_out, Z, Stokes in/out, DOP, Lu–Chipman of M_tot). Input may be a Jones
  vector or a partially polarized `polarization.stokes`.
* Depolarization flows through the analyses: `inspect` (summary block),
  `pupil` (transmission = m₀₀, `depolarization_index`, `dop`, output ψ/χ from
  M_tot·S), `jones_pupil` (Mueller pupil = Σ components), `pupil_decompose`
  (Lu–Chipman keeps depolarization power/index), `psf_matrix` (MPSF = Σᵢ
  M(ARMᵢ), OTM from it, depolarization map in the decomposition), `poincare`
  (states move inside the sphere; a depolarizer is drawn as a chord),
  `mueller_decompose` (coherency eigenvalues, `physical`, number of components).
* **Cross-ray model.** Coherent sums across the pupil (Mueller PSF/OTM) use one
  decomposition per surface and the same component at every sample — the
  paper's *shared-mode* case (a spatially uniform element fluctuating in time,
  wavelength or angle). In the global frame and for an aberration-free pupil
  the PSF centre reproduces M exactly; given in each ray's (s, p) frame the
  same matrix gives a very different centre, because the Mueller matrix does
  not fix how its modes are correlated from ray to ray (paper §5). Rough-surface
  or volume scatter (uncorrelated from ray to ray) is not modelled.
* App: Lens → surface → **Depolarization** (none, ideal, partial diag(1, a, a, b),
  measured 4 × 4; acts after / replaces; frame) with a live realizability check;
  Polarization view **"Depolarization: one ray"** (component weights, input and
  output ellipses scaled by DOP, all matrices); depolarization index / DOP in
  the pupil maps, depolarization index and power in the pupil decomposition, a
  "depolarization at centre" tile on the Mueller PSF, a summary in the ray
  inspector; example "Depolarizing mirror (Mueller PSF)".
* Validation DEP-1…14 (161/161 pass): Pauli vs reshuffle H; Hermitian with
  tr H = 2m₀₀; Jacobi residual; Σ M(Jᵢ) = M; one ray through five tilted surfaces:
  M_tot = M_A M_d M_B to 1e-15 relative, Z vs Σ PΦP†, Φ_out transverse, Stokes
  from Φ = M_tot S; two depolarizers vs Mueller calculus; ideal depolarizer gives
  DOP 0, diag(1, .6, .6, .6) gives DOP 0.6 on a window; frame independence of a
  rotation-invariant M; Cloude filtering of a non-physical M; Mueller PSF centre
  of a depolarizing paraboloid equals M.
* Conformance: 237 Rust ↔ JS requests agree (incl. degenerate H: ideal
  depolarizer, diag(1, a, a, b)); the Verify tab replays 146.

## Changes in 0.14.0 — non-sequential polarization ray splitting

* New `split` command (`crates/pt-api/src/split.rs`, mirrored in
  `web/engine.js`): every interface spawns **every** propagating reflected and
  transmitted wave — both o and e (or slow and fast) modes in a crystal, TIR
  labelled — each carrying its own 3 × 3 PRT matrix, flux factor and optical
  path. In a crystal the branch follows the Poynting vector. Branches that miss
  every surface are recorded as escaping (drawn for `escape` mm, default a third
  of the scene). Output per ray: branches sorted by power with a path signature
  (`1T:o 2TIR:o 5T out`), the steps, points, Jones matrix, Stokes vector, DOP,
  ψ and χ; plus paths aggregated over rays and totals detected / escaped /
  dropped (below `threshold`, default 1e-4). Limits: 64 input rays,
  `max_hits` 40, `max_nodes` 20000.
* **Non-sequential rows**: `nonsequential: true` on a row keeps it out of the
  sequential trace (it does not move the axis; the image surface is the last
  sequential row) but adds it to the splitting scene. Its media come from
  `front_medium_of` / `front_material` / ambient (−z side) and
  `back_medium_of` / the row itself (+z side); "medium of row k" copies a
  crystal with its axes. This is how a prism's side faces are declared, so the
  rejected beam of a Glan-Taylor leaves through the side as in the real part.
* Scene building (`pt-core::nonseq`) now carries crystal media on either side
  of a physical surface; the crystal interface code exposes all outgoing waves
  (`crystal::children`).
* App: Ghosts tab → Search "Polarization ray splitting": tiles for detected /
  escaped / below-threshold power and the balance, paths listed strongest first
  with ψ, χ and DOP, branches drawn with weight ∝ log power, and the selected
  path's polarization ellipse and Stokes vector. Surface editor: "Non-sequential
  only (a side face for ray splitting)" with the media on each side. The
  Glan-Taylor example now has its side face.
* Validation SPL-1…6: uncoated plate with every reflection followed gives
  (1−R)/(1+R) at the detector and 2R/(1+R) back; Glan-Taylor with side face
  conserves energy, its direct e-path equals the sequential ray-doubling
  transmission, and the rejected o-ray leaves the side face with ψ = 0;
  Wollaston beams are orthogonally polarized (ŝ₁·ŝ₂ = −1). 147/147 cases pass.
* Conformance: 218 Rust ↔ JS requests agree (split on plates, Glan-Taylor with
  and without side face, Wollaston, coated biaxial plate, quartz round trip;
  non-sequential rows in trace, ghosts and layout). Equal-power branches are
  ordered by path so both engines list them identically.

## Changes in 0.13.0 — crystal faces, polarizing prisms, optical activity

* `crystal.rs` (mirrored in `web/engine.js`):
  * **Coatings at crystal faces**: the 4 × 4 tangential-field problem now runs
    through the stack with Berreman layer matrices
    `ψ(top) = Ψ diag(e^{−i k₀ q d}) Ψ⁻¹ ψ(bottom)`; isotropic and anisotropic
    films, in the surface's tangent frame and order, on either side of a crystal.
  * **Reflection and TIR**: at a mirror, or when every transmitted mode is
    evanescent, the traced wave reflects into the incident medium — in a crystal
    into the mode named by the row's new `reflect_mode` (default: same label).
    Mirrors inside crystals, Glan-type TIR and TIR into isotropic media work.
  * **Optical activity**: `rotation_deg_per_mm` (positive = dextrorotatory) and
    `rotation_wl_um` (Biot λ⁻²) add gyration ε + i g [k̂]×, g = ρnλ/π, with k̂ per
    mode family so the effect reverses with direction (reciprocal).
  * `frame: "global"` gives the optic axis / Euler angles in global
    coordinates (convenient for tilted faces of the same crystal).
* `birefringence` (ray doubling) also branches on the reflected mode wherever a
  surface is met from inside a crystal, merges combinations that realize the
  same decisions, and recombines only branches that reach the detector with
  power (`branches_used`).
* Angles of incidence and exit use atan2 (well conditioned at normal incidence).
* App: crystal "Axes given in" (surface / global frame), optical rotation and
  its wavelength; "Mode after a reflection here" on surfaces met from inside a
  crystal; examples Glan-Taylor polarizer, Wollaston prism and quartz 90°
  rotator.
* Validation CRF-1…8, ACT-1…3: Glan-Taylor D = 1 with the transmission axis on
  the optic axis, lossless TIR of the o-ray and energy balance of the e-ray at
  the gap; Wollaston split angle against exact Snell (7.131° for 20° wedges at 632.8 nm);
  aluminium mirror inside and MgF₂ AR coatings on a degenerate crystal equal to
  the isotropic tracer to 1e-12; energy balance through a coating on a biaxial
  face; 1 mm right-handed quartz rotates −21.72° with no linear retardance, and
  the rotation cancels on reflection (reciprocity).
