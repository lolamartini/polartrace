# Polartrace: technical reference

Lola Rosa Martinez · 21 November 2026

> **Looking for step-by-step workflows?** The ten tutorials and the release checklist are separate pages: [Polartrace workflow tutorials](tutorials/README.md). This document is the reference behind them: every algorithm and assumption, with its formulas, validation cases, and references.

Polartrace traces rays with full polarization (3×3 polarization ray-tracing matrices) through lenses, mirrors, thin films, crystals, and gratings. Two engines (Rust and a line-for-line JavaScript port) implement every algorithm below and are checked against each other. This tab states every model, formula, and assumption; the second tab (Workflow tutorials) shows how an optical engineer uses them.

## Contents

1. [Conventions, units, and the request model](#1-conventions-units-and-the-request-model)
2. [Materials](#2-materials)
3. [Surfaces and geometry](#3-surfaces-and-geometry)
4. [Geometric ray tracing](#4-geometric-ray-tracing)
5. [Polarization ray tracing](#5-polarization-ray-tracing)
6. [Thin films](#6-thin-films)
7. [Birefringent, optically active, and stressed media](#7-birefringent-optically-active-and-stressed-media)
8. [Gratings and diffractive surfaces](#8-gratings-and-diffractive-surfaces)
9. [Image-quality analysis](#9-image-quality-analysis)
10. [Beams and physical optics](#10-beams-and-physical-optics)
11. [Non-sequential tracing, scatter, illumination, and color](#11-non-sequential-tracing-scatter-illumination-and-color)
12. [Ultrafast pulses, partial coherence, and sensors](#12-ultrafast-pulses-partial-coherence-and-sensors)
13. [Optimization](#13-optimization)
14. [Tolerancing](#14-tolerancing)
15. [Numerical robustness, parallel execution, and determinism](#15-numerical-robustness-parallel-execution-and-determinism)
16. [Verification](#16-verification)
17. [Assumptions and limitations](#17-assumptions-and-limitations)
18. [References](#18-references)

The workflow tutorials are in the second tab.

## 1. Conventions, units, and the request model

Every calculation uses the same units and sign conventions in both engines, so a number in one place means the same thing everywhere.

| Quantity | Unit or convention |
| --- | --- |
| Lengths (radii, thicknesses, positions, spot sizes) | mm (spot and wavefront results also given in µm and waves) |
| Wavelength in the engine | µm, in vacuum (the app shows nm) |
| Angles in requests | degrees; internally radians |
| Optical axis | +z; light enters traveling toward +z |
| Radius sign | positive when the center of curvature lies at +z of the vertex (local frame) |
| Thickness | distance along the local z axis to the next vertex; negative after a mirror |
| Plane-wave phase | exp\[i(k·r − ωt)\] |
| Complex index | N = n + iκ, κ ≥ 0 for absorption |
| Transverse basis at an interface | ŝ = k̂ × η̂ / \|k̂ × η̂\|, p̂ = k̂ × ŝ (η̂ = surface normal) |
| Complex numbers in JSON | \[re, im\] |
| Jones vector of an input state | \[\[Ex re, Ex im\], \[Ey re, Ey im\]\] in the source's transverse frame |

### Geometry of a prescription

A design is an ordered list of rows. Each row is a surface plus the medium after it. A running frame starts at the global origin with axes x, y, z. At each row:

1. The frame is decentered by (dx, dy) and then rotated by R = Rx·Ry·Rz (tilts about local x, y, z).
2. The surface sits at the frame's origin, with its local z along the frame's z.
3. `follow` decides how the running axis continues: `None` (default: only this surface is moved; later vertices stay on the old axis), `Tilt` (a coordinate break: later rows live in the moved frame) or `Fold` (the tilt is applied twice, as for a fold mirror or a TIR face; thicknesses after it are negative).
4. The vertex of the next row lies `thickness` along the running z.

A row with `global` pose ignores this chain and places the vertex at an absolute origin and rotation. The last row is the image surface.

### The request model

The app, the command-line program `pt`, and the Python package all speak one JSON API. A request names `cmd` and carries the prescription, `wl` (the primary wavelength), optional `wavelengths`, `source`, and `polarization`. The response is a JSON object, or `{"error": …}`.

- **Sources:** `collimated` (field angles in degrees, beam radius) or `point` (object points); a `list` of explicit rays; `aim: "stop"` iterates each ray to the requested pupil coordinate on the aperture stop.
- **Pupil sampling:** `pattern` `grid` (n × n points, those inside the pupil circle), `fan_y` (the default), `fan_x`, or `cross`.
- **Unpolarized light** is the average over two orthogonal input states.
- **Material checks:** every material is evaluated at every request wavelength before any work starts. A non-finite index, n ≤ 0, or a database page without n raises an error naming the row. A database page used outside its data range adds a warning.
- **Parallel options:** `parallel` (`auto`, `on`, `off`) and `threads` (section 15); with `parallel` given, the response reports what ran in parallel.

## 2. Materials

A material returns one complex index N(λ) = n + iκ at a vacuum wavelength λ in µm. Media are linear, homogeneous between surfaces, and non-magnetic (μ = 1). Isotropic media are described here; crystals are in section 7.

### 2.1 Dispersion models

| Model | Formula (λ in µm) |
| --- | --- |
| Constant | N = n + iκ |
| Sellmeier | n² − 1 = Σᵢ Bᵢλ² / (λ² − Cᵢ), Cᵢ in µm² |
| Cauchy | n = A + B/λ² + C/λ⁴ |
| Built-in catalog | SCHOTT Sellmeier coefficients for N-BK7, N-SF11, N-SK16, and N-F2, plus SiO₂, MgF₂, Al₂O₃, AIR (n = 1) and calcite and quartz (o, e) |
| Zemax glass catalog (.agf) | formulas 1–13 (below); κ from the internal-transmittance lines |
| refractiveindex.info | formulas 1–9 and tables (below), one or more blocks per page |
| Offset | the base material with n + Δn (melt deviations, index tolerances) |
| Thermal | the base material at ΔT from its reference (2.3) |

The Zemax catalog formulas, with coefficients aᵢ in `CD` order:

| # | Name | n² (or n) |
| --- | --- | --- |
| 1 | Schott | a₀ + a₁λ² + a₂λ⁻² + a₃λ⁻⁴ + a₄λ⁻⁶ + a₅λ⁻⁸ |
| 2, 6, 11 | Sellmeier 1, 3, 5 | 1 + Σ Kⱼλ²/(λ² − Lⱼ), with 3, 4, or 5 terms |
| 3 | Herzberger | n = A + BL + CL² + Dλ² + Eλ⁴ + Fλ⁶, L = 1/(λ² − 0.028) |
| 4 | Sellmeier 2 | 1 + A + B₁λ²/(λ² − λ₁²) + B₂/(λ² − λ₂²) |
| 5 | Conrady | n = n₀ + A/λ + B/λ³ᐧ⁵ |
| 7 | Handbook of Optics 1 | A + B/(λ² − C) − Dλ² |
| 8 | Handbook of Optics 2 | A + Bλ²/(λ² − C) − Dλ² |
| 9 | Sellmeier 4 | A + Bλ²/(λ² − C) + Dλ²/(λ² − E) |
| 10, 12, 13 | Extended 1–3 | polynomials in even powers of λ up to λ⁻¹² (12 adds λ⁴ and λ⁶) |

The extinction coefficient of a catalog glass comes from its internal transmittance τ over a thickness d (mm), interpolated linearly in λ:

```latex
\kappa(\lambda) = -\frac{\lambda\,\ln\tau}{4\pi d}\qquad(\lambda\ \text{and}\ d\ \text{in the same unit})
```

The refractiveindex.info formulas, with coefficients C₁, C₂, …:

| # | Formula |
| --- | --- |
| 1 | n² − 1 = C₁ + Σ Cₖλ²/(λ² − Cₖ₊₁²) |
| 2 | n² − 1 = C₁ + Σ Cₖλ²/(λ² − Cₖ₊₁) |
| 3 | n² = C₁ + Σ Cₖλ^Cₖ₊₁ |
| 4 | n² = C₁ + C₂λ^C₃/(λ² − C₄^C₅) + C₆λ^C₇/(λ² − C₈^C₉) + Σ Cₖλ^Cₖ₊₁ |
| 5 | n = C₁ + Σ Cₖλ^Cₖ₊₁ |
| 6 | n − 1 = C₁ + Σ Cₖ/(Cₖ₊₁ − λ⁻²) (gases) |
| 7 | Herzberger: n = C₁ + C₂/(λ² − 0.028) + C₃/(λ² − 0.028)² + C₄λ² + C₅λ⁴ + C₆λ⁶ |
| 8 | Lorentz–Lorenz: (n² − 1)/(n² + 2) = C₁ + C₂λ²/(λ² − C₃) + C₄λ² |
| 9 | n² = C₁ + C₂/(λ² − C₃) + C₄(λ − C₅)/((λ − C₅)² + C₆) |

### 2.2 Tables and combining blocks

Tabulated n, k or (n, k) are interpolated linearly in λ and held at their end values outside the table. Tables are sorted by wavelength (stably) before use: 17 database tables are not in order in their source files. A page's blocks are evaluated in order: the last block that gives n sets n, and k comes from a table (0 when the page has none).

The data range of a page is the intersection of its blocks' ranges. Outside it, tables are clamped and formulas extrapolate, and a warning is added to the response.

### 2.3 Temperature

The absolute index change of a glass with SCHOTT thermal data (D₀, D₁, D₂, E₀, E₁, λ\_tk, reference temperature T₀) at ΔT = T − T₀ is:

```latex
\Delta n_{\mathrm{abs}}(\lambda,\Delta T) = \frac{n^2-1}{2n}\left[D_0\Delta T + D_1\Delta T^2 + D_2\Delta T^3 + \frac{E_0\Delta T + E_1\Delta T^2}{\lambda^2-\lambda_{tk}^2}\right]
```

In a thermal analysis, glass thicknesses and radii scale by (1 + αΔT) with the glass's expansion coefficient α, and air spaces scale with the mount's. Glasses without thermal data keep their index and size, and the response names them. The ambient air index is not changed with temperature.

### 2.4 The embedded refractiveindex.info database

All 3 576 pages of `catalog-nk.yml` (commit e6d15e3 of the CC0 refractiveindex.info database) are compiled into both engines: 2 910 tables with 3 328 077 values, and 2 289 formulas.

- **Index:** a JSON index (shelves, books, pages, references, comments, conditions, formula coefficients as their source text) is raw-deflated (0.39 MB).
- **Numbers:** each tabulated value is stored exactly as the decimal m·10ᵉ written in the source (trailing zeros removed). Column by column, the exponents are stored as differences, then the mantissas as differences when the exponent is unchanged, all as zigzag varints, raw-deflated (5.0 MB). A decoder parses the string "m e e", so it obtains the same double as a correctly rounded parse of the source text.
- **Checks at build time:** every value is round-tripped against the YAML. Both engines also evaluate every page identically to their own YAML importer (35 760 sample values).
- **Use:** the material `{"RiiDb": {"page": "shelf/book/page"}}`. The data is inflated on first use, and each page is decoded once and cached inside the material.
- **Refusals:** pages that give only k (19 pages) are refused as refracting media. A published k < 0 (9 pages, measurement noise) is used as published, with a warning.
- **Zemax import:** when a glass is in neither the loaded catalog nor the built-in one, the importer takes the supplier page whose name matches. When several suppliers share the name, the one whose n\_d is closest to the n\_d on the GLAS line wins.

## 3. Surfaces and geometry

Every surface is an explicit sag z = f(x, y) in its local frame (except meshes), so the same intersection and normal machinery serves all shapes.

### 3.1 Surface shapes

With r² = x² + y², curvature c = 1/R, and conic constant k:

```latex
z_{\mathrm{conic}}(r) = \frac{c\,r^2}{1+\sqrt{1-(1+k)\,c^2 r^2}},\qquad z_{\mathrm{std}} = z_{\mathrm{conic}}(r) + \sum_{i\ge 2} a_{2i}\, r^{2i}
```

| Kind | Sag added to (or replacing) the conic |
| --- | --- |
| `standard` | even asphere a₄r⁴ + a₆r⁶ + … |
| `biconic` | z = (cₓx² + c\_yy²)/(1 + √(1 − (1+kₓ)cₓ²x² − (1+k\_y)c\_y²y²)); a cylinder when one radius is flat |
| `polynomial` | Σ aᵢⱼ xⁱ yʲ on the conic base |
| Zernike | Σ aⱼ Zⱼ(ρ, θ), ρ = r/r\_norm; Fringe (37 terms, unnormalized, Z₄ = 2ρ² − 1) or Standard (Noll order and normalization) |
| Q-con (Forbes 2007) | u⁴ Σ aₘ Qₘᶜᵒⁿ(u²), u = r/r\_norm, Qₘᶜᵒⁿ(x) = Pₘ^(0,4)(2x − 1) |
| `mesh` | triangles; flat-facet normals |
| Deformation (STOP) | Fringe or Standard Zernike sag over r\_norm, added to any shape |

The normalization radius r\_norm defaults to the semi-diameter. The surface normal is η̂ = (−∂z/∂x, −∂z/∂y, 1)/|…| from the analytic derivatives.

### 3.2 Ray–surface intersection

A ray is o + t d (local frame, |d| = 1). For a conic, substituting into c(x² + y² + (1 + k)z²) − 2z = 0 gives at² + bt + c₀ = 0 with:

```latex
a = c\,(d_x^2+d_y^2+(1+k)d_z^2),\quad b = 2\left[c\,(o_xd_x+o_yd_y+(1+k)o_zd_z) - d_z\right],\quad c_0 = c\,(o_x^2+o_y^2+(1+k)o_z^2) - 2o_z
```

The roots use the cancellation-free form, so a ray starting on the surface (c₀ ≈ 0) cannot fabricate a second hit:

```latex
q = -\tfrac12\left(b + \operatorname{sign}(b)\sqrt{b^2-4ac_0}\right),\qquad t_1 = c_0/q,\quad t_2 = q/a
```

Only roots on the vertex sheet (1 − c(1 + k)z ≥ −10⁻¹²) count. The nearest root with t ≥ −10⁻⁹ wins.

For every other shape, the conic (or vertex plane) hit seeds Newton's method on F(t) = o\_z + t d\_z − f(x(t), y(t)):

```latex
t_{j+1} = t_j - \frac{F(t_j)}{d_z - f_x d_x - f_y d_y}
```

It converges when |Δt| < 10⁻¹³ mm, within 50 iterations (30 for a deformation on top of a base shape). A vanishing derivative (|∂F/∂t| < 10⁻¹⁴) or no convergence counts as a missed surface.

### 3.3 Apertures

A clear aperture is circular (the semi-diameter), annular, rectangular, or elliptical, in the surface's local x, y. Edges are inclusive with a relative tolerance of 10⁻⁹, so a ray aimed exactly at the rim of the stop is not lost to rounding. A ray outside an aperture ends there, with status `vignetted` and the surface number.

## 4. Geometric ray tracing

Rays are traced exactly (no paraxial approximation) surface by surface. Each hit records position, directions, media, optical path, the polarization matrices of section 5, and the flux factor.

### 4.1 Refraction, reflection, and total internal reflection

With unit incident direction k̂, normal η̂ oriented so that k̂·η̂ > 0, μ = n₁/n₂ (real parts) and cos θᵢ = k̂·η̂:

```latex
\hat k_t = \mu\,\hat k + \left(\sqrt{1-\mu^2(1-\cos^2\theta_i)} - \mu\cos\theta_i\right)\hat\eta,\qquad \hat k_r = \hat k - 2(\hat k\cdot\hat\eta)\,\hat\eta
```

When the square root's argument is negative, the ray is totally internally reflected and continues along k̂\_r (interaction `tir`). A mirror always reflects. A non-sequential surface can refract, reflect, do both (ray splitting), absorb, or pass (section 11).

### 4.2 Flux factor and transmission

Power through an interface needs, besides |t|², the change of beam cross-section and impedance:

```latex
F = \frac{n_2\cos\theta_t}{n_1\cos\theta_i}\ \text{(refraction)},\qquad F = 1\ \text{(reflection)},\qquad T_{\mathrm{unpol}} = \tfrac12\,\mathrm{tr}\!\left(J_{\mathrm{cum}}^{\dagger}J_{\mathrm{cum}}\right)\prod_j F_j
```

A ray exactly tangent to a surface (cos θᵢ = 0) carries no power: F = 0, the limit of |t|²F.

### 4.3 Optical path

The optical path length accumulates n·L over each segment, with n the real index of the medium the ray is in. A grating or phase surface adds its phase as an optical path (section 8). OPD is measured against a reference sphere (section 9.2).

Bulk absorption is applied along every straight path inside a medium: a segment of length L in a medium of index n + iκ multiplies the ray's flux by the internal transmittance exp(−4πκL/λ) (Beer–Lambert, α = 4πκ/λ). It enters `flux_factor`, so transmission, PSFs, polarization maps, and the illumination tools all include it. κ comes from the material: tabulated n,k data, Zemax glass catalogs (their `IT` lines) or a constant index; the built-in Sellmeier glasses have κ = 0. Non-sequential runs report losses at absorbing surfaces, coatings, and evanescent orders.

### 4.4 Launching rays and aiming at the stop

A launch is parameterized by the point (x, y) where the straight, unrefracted ray crosses z = 0. A collimated launch at field angles (θₓ, θ\_y) starts a fixed distance back along its direction; a point source launches from the object point toward (x, y, 0).

With `aim: "stop"`, each ray is iterated so that it meets the stop at its requested pupil coordinate:

1. Trace a copy of the system up to the stop with all apertures removed (vignetting is applied afterward by the full trace).
2. Run Newton's method on (x, y) with a forward-difference Jacobian (step h = 10⁻⁶(1 + max|x|,|y|)), halving the step up to 12 times when a trial ray fails.
3. Converged means the residual at the stop is below 10⁻¹⁰ mm, within 40 iterations. Each ray reports `aimed: true/false`.

Each field and wavelength is one aiming problem. With fewer than 512 targets, every target takes exactly the steps above. With more, a first guess saves most of them. Up to 144 seed targets spread over the others are aimed as above: the targets fall into a 12 × 12 grid of cells with equal counts along x and along y (so a stray far target does not crowd the rest into one cell), and each cell gives the target nearest its center. A polynomial map from target to launch point, of total degree up to 10 with at most half as many coefficients as converged seeds, is fitted to the seeds by least squares (modified Gram–Schmidt applied twice; a monomial the seeds cannot tell apart from the others, as when they lie on a line, is left out), in coordinates scaled to the seeds' bounding box. Every other target starts at the fitted point and steps with the fit's own derivative G = ∂x/∂t, x ← x + G(t − f(x)), as long as each step shrinks the miss fourfold: up to three steps, aiming for 10⁻¹² mm. A target still above 10⁻¹⁰ mm then continues by Newton as above, and a target that fails on this path (a trial ray that misses, no convergence in 40 iterations) is aimed again from its own position as above, so it ends exactly as it would alone. On a triplet the fitted start lies 10⁻⁹–10⁻¹¹ mm from the solution and one step lands within 10⁻¹⁵ mm: a target costs about two traced rays instead of about ten. The launch points differ from target-by-target aiming only within its 10⁻¹⁰ mm tolerance, the warm-started ones lying closer to the exact solution. On the CPU each target is solved to its end inside a parallel loop over blocks of targets; with a tracer that takes batches (the GPU), the targets advance in lockstep rounds, each round's trial rays traced as one batch. Either way a target takes the same steps, and the result does not depend on the number of threads. Only the ray's position at the stop is needed, so when the system up to the stop has only surfaces the batch tracer takes, the trial rays go through the batch tracer of section 15.4 in f64, which follows the full tracer's path to rounding without building its polarization records. Other systems use the full tracer. The aimed launch points depend only on the system up to the stop, its indices, the launches, and the targets, so they are kept for the last few such inputs and reused. An optimizer's candidates that change only surfaces after the stop share the nominal system's aim.

With `backend: "gpu"` and `gpu_aim: true`, the trial rays are traced by the GPU batch tracer in df64, which places a ray to about 10⁻¹² mm, well inside the 10⁻¹⁰ mm tolerance; f32 could not reach it. The optimizer aims all the candidates of a step together, so each Newton round of a whole Jacobian is one launch. A round with fewer than 4096 rays (the tail of rays that converge late or never) is traced on the CPU, since a launch costs more than tracing so few rays. The seeds' rounds are small and stay on the CPU; the other targets take two or three rounds. GPU aiming is off by default: every round is a round trip to the GPU, and for a typical lens the CPU's f64 aim finishes first. A GPU aim is kept apart from a CPU aim in the cache, so a CPU request always gets the f64 aim above.

### 4.5 First-order quantities

First-order data comes from two real rays very close to the axis, not from a separate paraxial model. An axial ray and a parallel ray at height h = 10⁻⁴ mm are traced; u is the exit slope of the second relative to the first, in the exit frame:

```latex
f = -\frac{h}{u},\qquad \mathrm{BFL} = -\frac{w_0\cdot\hat y_{\mathrm{exit}}}{u}
```

Here w₀ is the transverse offset between the two rays at the plane through the axial ray's end. BFL is measured from the last surface (the image plane), so the paraxial focus lies BFL beyond it. The image of an on-axis object point comes from a near-axis ray at slope 10⁻⁵.

The entrance pupil (object at infinity) comes from real rays aimed at the stop. Its diameter is 2y₁/10⁻³, where y₁ is the launch height of an axial ray aimed at 0.1 % of the stop height. Its axial position is where a chief ray at 10⁻⁴ rad, aimed at the stop center, crosses the axis in object space. f/# = f/EPD.

In spot diagrams the image-space NA is n\_image × the largest sin of the angle between a ray and the reference direction. The Airy radius quoted beside every spot is 0.61λ/NA at the primary wavelength.

## 5. Polarization ray tracing

Polarization is carried by 3×3 polarization ray-tracing (PRT) matrices in global coordinates (Yun, Crabtree, and Chipman 2011). They compose by plain multiplication along a ray, never need a choice of local frame between surfaces, and reduce to Jones matrices at the entrance and exit.

### 5.1 Local bases and the PRT matrix of one interaction

At each interaction the incident basis is (ŝ, p̂, k̂) with ŝ = k̂ × η̂/|k̂ × η̂| (any perpendicular at exactly normal incidence) and p̂ = k̂ × ŝ. The exiting basis keeps ŝ and uses the new direction: p̂′ = k̂′ × ŝ. With O = \[ŝ p̂ k̂\] (columns) and the interface's s/p Jones matrix J (Fresnel, thin film, crystal, or grating amplitudes):

```latex
P = O_{\mathrm{out}}\begin{pmatrix} J_{ss} & J_{sp} & 0\\ J_{ps} & J_{pp} & 0\\ 0 & 0 & 1\end{pmatrix}O_{\mathrm{in}}^{T},\qquad P_{\mathrm{cum}} = P_N\cdots P_2P_1
```

The Jones matrix of the whole path, between the entrance basis (first surface) and the exit basis (last surface), is the upper-left 2×2 block of O\_outᵀ P\_cum O\_in. The amplitudes in J are field amplitudes; power uses the flux factor of section 4.2.

### 5.2 Geometric transformation (parallel transport)

A perfectly non-polarizing interaction still rotates the polarization frame. Its matrix Q is the PRT matrix with J = I in transmission and J = diag(1, −1) in reflection (a real orthogonal matrix). Retardance reported along a ray removes that geometric rotation:

```latex
J_{\mathrm{ret}} = O_{\mathrm{in}}^{T}\,\left(Q_{\mathrm{cum}}^{T}P_{\mathrm{cum}}\right)O_{\mathrm{in}}\ \text{(upper-left 2\times2)}
```

This is what makes "retardance" of a fold mirror or a fast lens mean physical retardance, not coordinate rotation.

### 5.3 Diattenuation, retardance, and transmission of a Jones matrix

With H = J†J:

```latex
D = \frac{\sqrt{(H_{00}-H_{11})^2 + 4|H_{01}|^2}}{H_{00}+H_{11}},\qquad T_{\mathrm{mean}} = \tfrac12\sum_{ij}|J_{ij}|^2
```

Retardance comes from the unitary factor U of the polar decomposition J = U·√(J†J), using the closed-form square root of a 2×2 Hermitian matrix: √A = (A + √(det A) I)/√(tr A + 2√(det A)). With V = U/√(det U) = \[\[a, b\], \[−b\*, a\*\]\]:

```latex
\delta = 2\,\operatorname{atan2}\!\left(\sqrt{(\operatorname{Im}a)^2 + |b|^2},\ |\operatorname{Re}a|\right)
```

The atan2 form stays accurate near 0 and 180°, where an arccos would amplify rounding. Retardance is undefined (reported as null) for an ideal polarizer, 1 − D < 10⁻⁹.

### 5.4 Mueller matrices and the Lu–Chipman decomposition

A Jones matrix maps to a Mueller matrix by M = A(J ⊗ J\*)A⁻¹, with A the standard Stokes matrix. Mueller matrices are factored as M = M\_Δ M\_R M\_D (depolarizer, retarder, diattenuator; Lu and Chipman 1996). The retardance there is taken from the arccos of (tr M\_R − 1)/2, clamped to \[−1, 1\] before the arccos so rounding cannot leave the domain. The analysis returns diattenuation and its axis, retardance with fast axis (orientation and ellipticity), linear retardance, and the depolarization index.

### 5.5 Unpolarized light, input states, and leak

Unpolarized results average the two orthogonal input states (equivalently the trace of J†J). For a polarized input Eᵢₙ, the output field is J Eᵢₙ. The cross-polarized leak is the fraction of output power orthogonal to the input state carried without polarization aberrations.

**Stokes vectors and handedness.** For a Jones vector (E\_s, E\_p), or (E\_x, E\_y) in a source frame:

```latex
S=\begin{pmatrix}|E_s|^2+|E_p|^2\\ |E_s|^2-|E_p|^2\\ 2\,\mathrm{Re}(E_sE_p^{*})\\ 2\,\mathrm{Im}(E_sE_p^{*})\end{pmatrix},\qquad \mathrm{DOP}=\frac{\sqrt{S_1^2+S_2^2+S_3^2}}{S_0},\qquad \psi=\tfrac12\operatorname{atan2}(S_2,S_1),\qquad \chi=\tfrac12\arcsin\frac{S_3}{\sqrt{S_1^2+S_2^2+S_3^2}}
```

- **Handedness.** With the exp\[i(k·r − ωt)\] time dependence, (1, −i)/√2 gives S₃ = +1 and is called right circular: seen by an observer facing the oncoming light, the field turns clockwise (the Born & Wolf convention). Some texts, and some instruments, use the opposite sign, so state the convention when comparing.
- **Azimuth and ellipticity.** ψ is measured from the first basis vector (ŝ, or x). tan χ is the ratio of the ellipse's axes, with the sign of S₃.
- **Poincaré sphere.** (S₁, S₂, S₃)/S₀ are the sphere's coordinates: longitude 2ψ and latitude 2χ. A retarder rotates the sphere by its retardance, about the axis through the point of its fast-axis state (§ 5.8).

### 5.6 Depolarizing surfaces

- **Depolarizer at a surface:** a measured or modeled Mueller matrix is converted to its coherency matrix H (Cloude). H's spectral decomposition H = Σ λₖ vₖvₖ† (λₖ ≥ 0, tr H = 2m₀₀) gives up to four Jones matrices (coherent modes), each traced as its own branch with weight λₖ.
- **Partially correlated surface:** two rays meeting the surface a distance d apart share

```latex
W(d) = \mathrm{vec}\langle J\rangle\,\mathrm{vec}\langle J\rangle^{\dagger} + e^{-d^2/2\ell^2}\left(H - \mathrm{vec}\langle J\rangle\,\mathrm{vec}\langle J\rangle^{\dagger}\right)
```

The mean ⟨J⟩ = μI is the specular part that stays coherent at any distance; the rest decorrelates over the correlation length ℓ. Single-ray results are unchanged. The Mueller PSF is built from coherent modes of W.

### 5.7 The Poincaré sphere

Poincaré trajectories follow one ray surface by surface. The state after each surface is the normalized Stokes vector of J\_cum Eᵢₙ in that surface's exit basis, with the geometric rotation removed as in 5.2.

### 5.8 Polarization synthesis: solving for retarders

The command `pol_synth` inverts the calculus above: it finds waveplate, variable-retarder (LCVR) and rotator settings that produce a wanted state or a wanted operator. A non-depolarizing, non-diattenuating element is a rotation R ∈ SO(3) of the normalized Stokes vector s. With this engine's conventions:

```latex
R_{\text{lin}}(\theta,\delta) = \mathrm{Rot}\big(\hat f,\,-\delta\big),\quad \hat f=(\cos2\theta,\sin2\theta,0);\qquad R_{\text{rot}}(\rho)=\mathrm{Rot}(\hat s_3,\,2\rho);\qquad R=R_n\cdots R_1
```

Here Rot(â, t) = I cos t + (1 − cos t) ââᵀ + sin t \[â\]ₓ is the right-handed Rodrigues rotation. The Jones matrices are

```latex
J_{\text{lin}} = e^{-i\delta/2}\,\hat u\hat u^{\mathsf T} + e^{+i\delta/2}\,\hat v\hat v^{\mathsf T},\quad \hat u=(\cos\theta,\sin\theta),\ \hat v\perp\hat u;\qquad J_{\text{rot}}=\begin{pmatrix}\cos\rho&-\sin\rho\\ \sin\rho&\cos\rho\end{pmatrix}
```

The Lu–Chipman fast axis of R\_lin is then +f̂ (validation SYN-1).

**Problems.**

- **Connect:** R s\_in = s\_out.
- **Decompose:** R = R\_t, the retarder part of a given Jones or Mueller matrix (with `invert`, R\_tᵀ, a compensator).
- **Achromat:** R(λ) = R\_t at K wavelengths, with linear retardances scaled by λ₀/λ (zero order), by (δ + 360°m)λ₀/λ (order m), or by a crystal's Δn(λ)λ₀/(Δn(λ₀)λ).
- **Compensate:** the same as decompose, with R\_t taken from the chief ray of the design's Jones pupil. The residual over the whole pupil is then reported.

The residual is r = R s\_in − s\_out (three components) or the nine entries of R − R\_t, stacked over wavelengths for an achromat.

**Element sequences** fix or free each angle. Their universality follows from SU(2) group theory:

- QWP–HWP–QWP and QWP–QWP–HWP with free azimuths reach every retarder (Simon & Mukunda 1990).
- Variable retarders at 0°, 45°, 0° are Euler X–Y–X angles, R = R₁(a)R₂(b)R₁(c), and also reach every retarder.
- A linear retarder followed by a rotator is the polar form of any retarder; it equals Lu–Chipman's linear-retardance / rotation split (SYN-6).
- A QWP then a HWP takes any state to any other (SYN-9).

**Solver.**

1. **Search:** Levenberg–Marquardt (§13.2) from Halton starts, with a central-difference Jacobian, h = 10⁻⁶°.
2. **Exact solutions:** Σr² ≤ 10⁻¹⁸. They are reduced to canonical ranges (axes mod 180°, rotations mod 180°, free retardances mod 360° within their bounds) and de-duplicated.
3. **Families:** the Jacobian rank r at a solution gives the family dimension n − r. A family is sampled reproducibly: the parameters that can carry its free directions (the columns removable without lowering the rank) are pinned to a 15° grid, and the rest re-solved.
4. **Unreachable targets:** the closest setting is found by finishing LM with Newton steps on Σr². The gradient is g = 2Jᵀr and the Hessian is taken by central differences of g, because Gauss–Newton converges slowly when the residual is not zero.

**Figures of merit per solution.**

```latex
\varepsilon=\angle(R s_{\text{in}},s_{\text{out}})\ \text{or}\ \varepsilon=\arccos\frac{\operatorname{tr}(R R_t^{\mathsf T})-1}{2},\qquad L=\sum_k |\delta_k|\sqrt{1-(\hat a_k\!\cdot\! s_{k-1})^2},\qquad \phi_g=-\tfrac12\Omega
```

- **Error ε:** the angle between the output and the target state, or the rotation angle between R and R\_t.
- **Path length L** on the sphere.
- **Sensitivities:** the output movement for 1° of axis error and for 1 % of retardance error, root-sum-square over the elements.
- **Band error:** ε(λ) for zero-order plates; rotators are treated as achromatic.
- **Geometric phase φ\_g:** for connect solutions, the Pancharatnam phase of the loop closed by the geodesic from s\_out back to s\_in. Ω comes from the Van Oosterom–Strackee triangle formula, tan(Ωᵢ/2) = a·(b × c)/(1 + a·b + b·c + c·a), summed over a fan of the sampled path.

The octant H → D → R gives Ω = π/2 and φ\_g = −45° (SYN-7). The three-plate Pancharatnam half-wave plate cuts the worst error across 450–650 nm from 40° to 8.7° (SYN-8).

### 5.9 Monte Carlo tolerancing of a retarder sequence (`pol_synth`, mode `tolerance`)

A fixed sequence of linear retarders (retardance δₖ, fast axis θₖ) and rotators (ρₖ) acts on the Poincaré sphere as R = Rₙ⋯R₁ (§ polarization synthesis). Trial t perturbs every element in light order:

- θₖ → θₖ + ε tₐ,ₖ (rotators: ρₖ → ρₖ + ε tₐ,ₖ);
- δₖ → δₖ (1 + ε′ t\_r,ₖ / 100),

with ε, ε′ standard normal (Box–Muller, √(−2 ln(1 − u₁)) cos 2πu₂) or uniform on \[−1, 1\], drawn from mulberry32 seeded by item\_seed(seed, t), so every trial is reproducible and identical in both engines. With `adjust`, the named axes (or retardances) are then re-optimized by Levenberg–Marquardt to the goal, as on a bench with a rotation mount.

The error of a trial is

- for a state goal (from s₀ to sₜ): e = ∠(R s₀, sₜ), the angle on the sphere;
- for an operator goal (target Rₜ): e = |ω|, the rotation angle of R Rₜᵀ, i.e., the retardance of the residual;
- with a band, the worst of e over K wavelengths, zero-order plates scaled by λ₀/λ, rotators achromatic.

Reported: mean, RMS, nearest-rank percentiles (the ⌈pN⌉-th smallest), the yield P(e ≤ e\_spec), a 30-bin histogram, and the outputs of the first 400 trials.

**First-order budget.** For small errors e is linear in the perturbations xₖ (axes in degrees, retardances in percent). With gₖ = |∂s\_out/∂xₖ| (state goal) or gₖ = √(½ Σ\_p |∂(R p)/∂xₖ|²) over the probes p = ŝ₁, ŝ₂, ŝ₃ (operator goal; for a small rotation ω, Σ\_p |ω × p|² = 2|ω|²), each in degrees on the sphere per unit error by central differences (h = 10⁻⁴), the contribution of error source k is

σₖ = gₖ tₖ s, s = 1 (normal) or 1/√3 (uniform),

and e\_RMS ≈ √(Σₖ σₖ²); the share of source k is σₖ² / Σ σ². The budget is evaluated before any re-alignment.

**Checks.** SYN-11: a quarter-wave plate at 45° taking H to R moves the output 2° per degree of axis error, so with σ = 0.5° the RMS error is 1° and the mean 2σ√(2/π). SYN-12: a retardance error moves the output along the great circle by Δδ, so a uniform ±1 % error gives RMS 0.9°/√3. SYN-13: Monte Carlo against the first-order budget for small errors (agreement 0.6 %), and re-alignment lowering the RMS.

### 5.10 Importing measured Mueller matrices (`mueller_data`, mode `parse`)

Exports are read by column name, not by a fixed layout (Axometrics does not publish the AxoScan export format). The first line with at least nine Mueller-element names (M11…M44, m00…m33, MM11, M12/M11, units in brackets ignored) is the header; other columns are recognized as wavelength, angle of incidence (tilt), plane of incidence (or tilt axis, plane = axis + 90°), sample rotation, x, y, and transmittance; every other numeric column is kept as reported. Without a header, 4 × 4 blocks or 16-number lines are matrices, preceded by optional `key: value` variables. Then, per matrix:

1. transpose (column-major exports, `transpose`);
2. M ← M / m₁₁ (the original m₁₁, or a transmittance column, is kept as m₀₀);
3. `circular_sign` = −1: row 4 and column 4 change sign (an instrument with the opposite S₃ convention);
4. `frame_rotation_deg` a: M ← P M Pᵀ, P rotating (S₁, S₂) by 2a;
5. a negative angle of incidence θ becomes |θ| in the plane φ + 180°.

**Realizability.** Cloude's coherency matrix H (§ depolarization) of the normalized matrix has eigenvalues λᵢ normalized to Σλ = 1. M is physical (a convex sum of non-depolarizing Mueller matrices) when λ\_min ≥ −τ (τ = `physical_tol`, default 0.005, for measurement noise); negativity = max(0, −λ\_min). When some λ < 0 the nearest physical matrix sets those eigenvalues to zero and renormalizes (Cloude filtering). Example: diag(1, a, a, a) has λ = (1 + 3a)/4 and three of (1 − a)/4, so a gain error a = 1.04 gives negativity 0.01 (MEA-5).

**Decomposition.** Lu–Chipman per point; the slow axis is the linear fast axis + 90° (instruments for retardation films usually report the slow axis); with a wavelength the linear retardance is also given in nm, Γ = δ\_lin λ / 360°.

### 5.11 Models fitted to measured data (`mueller_data`, modes `fit` and `simulate`)

**Sequence.** Elements in `pol_synth` syntax with free parameters, R(λ) = Rₙ⋯R₁ with linear retardances scaled λ₀/λ (zero-order plates) or constant; a sample rotation adds to every linear axis; normal incidence.

**Retardation film (extended Jones method).** A biaxial film of thickness d with principal indices nₓ (slow, in the film plane at azimuth ψ), n\_y, and n\_z (normal), parametrized by

R₀ = (nₓ − n\_y) d, R\_th = ((nₓ + n\_y)/2 − n\_z) d, n̄ = (nₓ + n\_y + n\_z)/3,

so n\_z = n̄ − ⅔ R\_th/d and nₓ, n\_y = n̄ + ⅓ R\_th/d ± ½ R₀/d. For light incident from air at θ in the plane at azimuth φ (sample frame), the film tensor is written in the plane frame (in-plane angle ψ′ = ψ + rotation − φ):

εₓₓ = nₓ²cos²ψ′ + n\_y²sin²ψ′, ε\_yy = nₓ²sin²ψ′ + n\_y²cos²ψ′, εₓ\_y = (nₓ² − n\_y²) cosψ′ sinψ′, ε\_zz = n\_z².

With k = (α, 0, q), α = sin θ, the wave equation det(ε − |k|²I + kkᵀ) = 0 has only even powers of q because z is a principal axis; in Q = q² it is the quadratic

ε\_zz Q² − (Z(A + B) + α²B) Q + Z(AB − εₓ\_y²) = 0, A = εₓₓ, B = ε\_yy − α², Z = ε\_zz − α²,

solved in the cancellation-free form. Each root ±qⱼ gives a mode: Eⱼ the null vector of the wave matrix (largest of the cross products of its rows; p and s when the roots coincide), Hⱼ = k × Eⱼ. At the entrance face the tangential (Eₓ, E\_y, Hₓ, H\_y) of the incident wave plus the reflected p and s waves equal those of the two forward modes; at the exit face the forward modes equal the transmitted p and s waves plus the two backward modes, which leave (single pass: a thick film's echoes add incoherently and are second order in the reflectance). Two real 4 × 4 solves per face give T\_in and T\_out, and

J = R(φ) T\_out diag(e^{+iΔ/2}, e^{−iΔ/2}) T\_in R(φ)ᵀ, Δ = 2π d (q₁ − q₂)/λ,

in the (p, s) basis, R(φ) the rotation into the lab frame; M = jones\_to\_mueller(J)/m₁₁. The faces' Fresnel diattenuation is included. At normal incidence the model is a linear retarder of 360° R₀/λ (MEA-1); a negative C-plate tilted by θ gives the exact o/e phase 2πd(√(n\_o² − sin²θ) − (n\_o/n\_e)√(n\_e² − sin²θ))/λ (MEA-2); an isotropic film at 60° has the two faces' Fresnel diattenuation (T\_p² − T\_s²)/(T\_p² + T\_s²), T = t\_in t\_out (MEA-7).

**Fit.** Residuals r = M\_model − M\_data over all 15 normalized elements (or the 9 of the retarder block) of every point; Levenberg–Marquardt with central differences of step 10⁻⁵ max(1, |x|) (the film model differences nearly equal wave numbers, so absolute steps of 10⁻⁶ would be dominated by round-off), stopping when a step lowers Σr² by less than 10⁻¹⁴ of it. Starts: for the film, R₀ from the most normal point's Lu–Chipman retardance and its order neighbors λ − R₀, λ + R₀, times R\_th ∈ {0, ±100, ±300} nm, slow axis from the same point; for a sequence, 12 + 4P Halton starts. The lowest cost wins (ties broken by the smaller parameters). Uncertainties: σᵢ = √(s² \[(JᵀJ)⁻¹\]ᵢᵢ), s² = Σr²/(N − P), valid for uncorrelated noise. MEA-4 recovers R₀, R\_th, and the slow axis of a simulated noisy tilt scan within 1.1σ; MEA-6 the retardance and axis of a zero-order plate from a spectral scan.

**Simulate.** The model at given points, with Gaussian noise σ on every normalized element except m₁₁ (mulberry32, `seed`), as JSON or as CSV in the AxoScan layout (title, tilt-axis line, wavelength and tilt columns, M11…M44 to six decimals).

### 5.12 Sharing a design

The design (without its version history) is serialized as JSON, compressed with raw DEFLATE (the browser's CompressionStream) where available and base64url-encoded, prefixed `z` (compressed) or `j` (plain). It travels as `#s=<code>&view=…` in a link or as `PT1:<code>`; the older `#design=<base64url JSON>` links still open. Nothing is sent to a server.

### 5.13 Liquid-crystal cells (`lc_cell`)

The director n = (cos θ cos φ, cos θ sin φ, sin θ) through a nematic layer of thickness d minimizes the Oseen–Frank energy at constant applied voltage V. The layer is cut into N slices (default 40; the validation uses 200) with tilt θᵢ and twist φᵢ, the boundary values fixed by the pretilt and rubbing directions.

```latex
F = \int_0^d \Big[\tfrac12 f(\theta)\,\theta'^2 + \tfrac12 g(\theta)\,\varphi'^2 - q_0\,h(\theta)\,\varphi'\Big]dz \; - \; \tfrac12 \frac{\varepsilon_0 V^2}{\int_0^d dz/\varepsilon_{zz}(\theta)}
```

Here f = k₁₁cos²θ + k₃₃sin²θ, g = cos²θ(k₂₂cos²θ + k₃₃sin²θ), h = k₂₂cos²θ, q₀ = 2π/p for a chiral dopant, and ε\_zz = ε⊥ + Δε sin²θ. The field term is the electrostatic energy at fixed voltage, so the field is not assumed uniform.

- **Solver.** Newton's method on (θᵢ, φᵢ) with a banded Hessian (half-width 3) assembled by finite differences in 2w + 1 color groups, a banded Cholesky factorization, Levenberg damping, and a backtracking line search. Voltages are solved in order of |V|, each from the previous solution; the first starts from a 0.02 sin(πz/d) bump so the symmetric state is not a false minimum.
- **Thresholds.** Fréedericksz: V\_s = π√(k₁₁/ε₀Δε) (splay), V\_b with k₃₃ (bend) and the twisted-cell value V\_th = π√((k₁₁ + (k₃₃ − 2k₂₂)(φ\_t/π)²)/ε₀Δε).
- **Optics.** Each slice is a uniaxial plate with the axis along n; ordinary and extraordinary modes in closed form (extended Jones matrices), so oblique light is exact for a stack of plates. Ideal O-type polarizers sit in glass of index n\_g; transmittance is relative to parallel polarizers, with CIE x, y under D65 when `colour` is on.
- **Viewing cone.** For the bright and dark voltages the stack is traced at each angle of incidence and azimuth in the glass; contrast = T\_bright/T\_dark, optionally photopic-weighted.

Checks: LC-1 Gooch–Tarry (the off-state of a 90° TN cell at d = 2, 4, 5, and 7.5 µm against its closed form; slicing error 3.5e-5), LC-2 the mid-plane tilt just below and above the Fréedericksz threshold, LC-3 a homeotropic VA cell dark at 0 V, LC-4 a planar cell at 45° between crossed polarizers (sin²(πΔnd/λ)), LC-5 a planar cell at 40° incidence in the plane of its director.

### 5.14 Polarimeter design and calibration (`polarimeter`)

A polarimeter takes intensities I = W s (Stokes) or I = W m (Mueller, m the 16 elements). Each row of W is the analyzer's first Mueller row (and, for Mueller instruments, the generator's first column). The noise of the recovered vector, for unit-variance intensity noise, is the diagonal of (WᵀW)⁻¹.

```latex
\kappa = \sqrt{\lambda_{\max}/\lambda_{\min}}\ (W^{\mathsf T}W), \qquad \mathrm{EWV} = \operatorname{tr}\,(W^{\mathsf T}W)^{-1}
```

- **Instruments.** `rotating_retarder`: retarder δ at angles θₖ before a fixed analyzer (Stokes). `drr`: dual rotating retarders turning in a ratio (default 1 : 5) between a fixed polarizer and analyzer (Mueller; N ≥ 25 needed, default 36). `lcvr`: two liquid-crystal retarders at fixed axes with variable retardances (Stokes).
- **Design.** κ and EWV from the eigenvalues of WᵀW (Jacobi). With `optimize`, the settings move by Nelder–Mead from Halton starts to minimize κ. The best a four-state Stokes polarimeter can reach is κ = √3, at δ ≈ 132° and the angles ±15.1°, ±51.7°.
- **Measure.** s = W⁺ I by least squares; refused when κ ≥ 1e8.
- **Calibrate.** Reference samples (air, polarizers at 0° and 45°, a known retarder) give intensities; Levenberg–Marquardt fits the system parameters (retardances, retarder offsets, analyzer angle, polarizer angle, a retardance scale) and the source intensity, with 1σ from the Jacobian.
- **Simulate.** Intensities with Gaussian noise from a seeded generator; `trials` gives Monte Carlo spread to compare with the predicted variances.

Checks: PMT-1 κ = √3 for the optimized four-state rotating retarder, PMT-2 the spread of Stokes estimates from 20 000 noisy measurements against the predicted variances, PMT-3 an arbitrary Mueller matrix recovered by a 1 : 5 dual rotating retarder (Azzam 1978), PMT-4 a calibration recovering known retardance, offset, and analyzer errors.

### 5.15 Form birefringence and geometric-phase elements (`form_birefringence`)

A lamellar grating of period Λ ≪ λ, fill f of index n₁ in n₂, acts as a negative uniaxial crystal with its axis across the ridges. With ε = n²:

```latex
\varepsilon_{TE}^{(0)} = f\varepsilon_1 + (1-f)\varepsilon_2, \qquad \frac{1}{\varepsilon_{TM}^{(0)}} = \frac{f}{\varepsilon_1} + \frac{1-f}{\varepsilon_2}
```

```latex
\varepsilon_{TE}^{(2)} = \varepsilon_{TE}^{(0)} + \tfrac13\big(\tfrac{\pi\Lambda}{\lambda}\big)^2 f^2(1-f)^2(\varepsilon_1-\varepsilon_2)^2
```

and the TM form with (1/ε₁ − 1/ε₂)² ε\_TE ε\_TM³. The exact model (Rytov) is the fundamental Bloch mode of the infinite lamellar medium, k\_j = 2π√(ε\_j − n²)/λ:

```latex
k_1\tan\!\big(\tfrac{k_1 f\Lambda}{2}\big) = -k_2\tan\!\big(\tfrac{k_2(1-f)\Lambda}{2}\big) \quad (\text{TE; TM with } k_j/\varepsilon_j)
```

written in sine/cosine form so it is continuous, bracketed between n₂ and n₁ by a scan and solved by bisection. A layer of depth h retards by δ = 2π(n\_TE − n\_TM)h/λ (slow axis along the ridges; interface reflections neglected). A geometric-phase element of local half-wave cells turned by θ(x, y) converts circular light with efficiency sin²(δ/2) and imprints the phase ±2θ. The output also gives the quarter- and half-wave depths and warns when Λ exceeds λ/n (higher orders propagate).

Checks: FB-1 Rytov → EMT0 as Λ/λ → 0 and the EMT2 error falling as (Λ/λ)⁴ (order 4.0 ± 0.3), FB-2 the exact indices put back into Rytov's equations, FB-3 a geometric-phase element at the half-wave depth converting with efficiency 1.

### 5.16 Mueller imaging maps (`mueller_data`, mode `map`)

Points with x and y (mm) and a Mueller matrix each, from an imaging polarimeter export or a list, are placed on the grid of their distinct x and y values. Every point is checked (Cloude) and decomposed (Lu–Chipman), giving maps of retardance, fast and slow axis, diattenuation, depolarization index, and negativity.

The linear retardance is fitted as a vector, R(cos 2θ, sin 2θ), with Fringe Zernike terms over the circle that holds the points (center and radius reported): each term has a cos 2θ part and a sin 2θ part, so radial stress birefringence reads as defocus with astigmatism Z5, Z6 and a wedge as tilt. Statistics: mean, RMS, min, max, PV, and the mean fast axis from the doubled-angle resultant (null when the resultant is below 1e-9 of Σ|g|, since no common direction exists).

Check: MEA-8, a simulated 15 × 15 image of a disc under radial stress (retardance 40°·r²/R², fast axis radial) whose maps and Zernike terms come back exactly.

### 5.17 Fitting a design to measurements (`mueller_data`, modes `fit_design`, `simulate_design`)

Variables are paths into the prescription (`rows/1/coating/items/0/Layer/thickness/Nm`, `rows/2/tilt/0`, `rows/0/crystal/euler/0`). For a point at angle of incidence α in the plane at azimuth ψ, the source field is α(cos ψ, sin ψ) and the model is the chief ray of a 3 × 3 Jones pupil of the whole design (polarization ray tracing through every coating, interface, and crystal), as a Mueller matrix normalized by m₀₀.

Levenberg–Marquardt minimizes the element residuals (all 15 normalized elements, or the retarder block) from the start values, with relative finite-difference Jacobians, and reports each value with 1σ = √(diag (JᵀJ)⁻¹ · χ²/(n − p)), the RMS residual before and after, and the fitted prescription. Collimated sources only. A normalized Mueller matrix of a lens near normal incidence carries little information; mirrors, crystals, and oblique coatings are well determined.

Check: MEA-9, the overcoat of a protected-silver fold mirror recovered from nine noisy simulated measurements (−8° … 8°, 633 nm, noise 0.0005) within its 1σ of the true 93 nm.

## 6. Thin films

A coating at a surface replaces the bare Fresnel coefficients by those of its stack, computed in the tangent plane at the ray's hit point. Layers are flat, parallel, laterally infinite, and homogeneous; their thickness is far smaller than the beam (no lateral walk inside the film).

### 6.1 Isotropic stacks (characteristic matrices)

The tangential index α = n₀ sin θ₀ is conserved. In each medium (Macleod, ch. 2, in the exp\[i(k·r − ωt)\] convention):

```latex
q = N\cos\theta = \sqrt{N^2-\alpha^2},\qquad \eta_s = q,\qquad \eta_p = \frac{N^2}{q},\qquad \delta = \frac{2\pi q d}{\lambda}
```

```latex
\begin{pmatrix}B\\ C\end{pmatrix} = \prod_j\begin{pmatrix}\cos\delta_j & -i\sin\delta_j/\eta_j\\ -i\eta_j\sin\delta_j & \cos\delta_j\end{pmatrix}\begin{pmatrix}1\\ \eta_{\mathrm{sub}}\end{pmatrix},\qquad \rho = \frac{\eta_0B - C}{\eta_0B + C},\quad \tau = \frac{2\eta_0}{\eta_0B + C}
```

ρ and τ are ratios of tangential fields. They become the field amplitudes used in the PRT matrices by r\_s = ρ\_s, t\_s = τ\_s, r\_p = −ρ\_p, and t\_p = τ\_p cos θ₀ / cos θ\_sub. The square root takes the branch with Im q ≥ 0 (decaying or forward-propagating waves). |q| is floored at 10⁻¹², so η\_p stays finite at grazing incidence and at a critical angle (R → 1, T → 0, continuous).

**The bare interface.** With no layers, B = 1 and C = η\_sub, and the expressions reduce to the Fresnel equations. With q₁ = n₁cos θ₁ and q₂ = N₂cos θ₂:

```latex
r_s=\frac{q_1-q_2}{q_1+q_2},\qquad t_s=\frac{2q_1}{q_1+q_2},\qquad r_p=\frac{N_2^2q_1-n_1^2q_2}{N_2^2q_1+n_1^2q_2},\qquad t_p=\frac{2n_1N_2\,q_1}{N_2^2q_1+n_1^2q_2}
```

- **Sign of r\_p.** r\_p follows the field convention of § 5.1: p̂ = k̂ × ŝ on both sides of the interface. At normal incidence that makes r\_p = −r\_s, the usual convention (Born & Wolf, Chipman).
- **Brewster angle.** For real indices r\_p vanishes at tan θ\_B = n₂/n₁: 56.6° from air into n = 1.517.
- **Total internal reflection.** Past sin θ\_c = n₂/n₁, q₂ is imaginary. Then |r\_s| = |r\_p| = 1, and the phase difference between them reaches its largest value at an intermediate angle. A Fresnel rhomb uses 45° of it, twice.
- **Metals.** For a metal, N₂ = n + iκ makes both coefficients complex at every angle. At the principal angle the phase difference passes through 90°, and close to it |r\_p| goes through a minimum (the pseudo-Brewster angle).

Layer thicknesses are given as physical nm, or as optical thicknesses (QWOT or waves at a design wavelength, resolved with the layer's index there). An uncoated interface is the zero-layer case, so the bare Fresnel equations are exactly the same code.

### 6.2 Anisotropic stacks (4×4 field method)

Layers with a dielectric tensor ε (uniaxial or biaxial films, liquid crystals) follow Mansuripur (1990), mirrored so light travels toward +z:

1. In every layer (kₓ, k\_y) = k₀(α, β) is conserved. The normal component q = k\_z/k₀ solves the quartic det\[(k̃/k₀)² + ε\] = 0; two roots go forward and two backward (sorted by power flow, or by decay for evanescent roots).
2. Each root's field is the null vector of (k̃/k₀)² + ε, with H = (k/k₀) × E.
3. With tangential E and H of the forward and backward pairs in 2×2 matrices A\_f, B\_f, A\_b, and B\_b, a reflection matrix is recursed from the substrate (R = 0) upward:

```latex
F = H_{n+1}E_{n+1}^{-1},\qquad R_n = \left(F A_b - B_b\right)^{-1}\left(B_f - F A_f\right)
```

Amplitudes in each layer are referenced to the interface where that wave is largest, so every exponential decays and thick absorbing layers stay stable. In isotropic media the two degenerate modes are chosen as s and p, so the ambient reflection matrix is directly the s/p Jones matrix.

**Near-degenerate roots.** When the film is nearly isotropic, or its optic axis is normal or in-plane, two roots of the quartic nearly coincide and their null vectors are ill-conditioned. The solver then:

- takes the near-null space of M(q̄) at the root pair's mean, from a Jacobi eigen-decomposition of M†M;
- solves the reduced 2×2 eigenproblem inside it;
- refines each root by adjugate inverse iteration and a Rayleigh-functional Newton step, q ← q − eᵀMe/eᵀM′e.

Energy is conserved to rounding from 0 to 10⁻⁶° and 0 to 90° (validation ROB-3).

### 6.3 Environment: temperature and humidity

For isotropic layers with packing density P, relative humidity w = RH/100 (pores fill with water, n\_w = 1.333), thermo-optic coefficient dn/dT, and expansion coefficient α:

```latex
n_e = \sqrt{n^2 + (1-P)\,w\,(n_w^2-1)} + \frac{dn}{dT}\Delta T,\qquad d_e = d\,(1+\alpha\Delta T)
```

Properties come from a high- or low-index set, split at n = 1.8 by default, or per layer. Anisotropic coatings are not changed.

### 6.4 Standing-wave field and laser damage

Tangential E and H are carried through the stack with the same characteristic matrices, from the substrate (forward wave only) to the incident medium. At every depth, with forward and backward tangential amplitudes a and b:

```latex
|E|^2_s = |a+b|^2,\qquad |E|^2_p = |a+b|^2 + \left|\frac{\alpha}{q}\right|^2|a-b|^2
```

The field is normalized to the incident wave. Each layer reports its peak |E|² and absorbed fraction (the drop in Re(E·H\*) across it over the incident flux). With intrinsic damage thresholds F, the coating fails first where F/|E|²\_peak is smallest; the threshold scales as √(τ/τ\_ref) with pulse length.

### 6.5 Coating thickness across a surface

Deposited films are thinner where a curved surface slopes away from the source. A row's `coating_taper` scales every layer of its coating at each intercept by

```latex
f(\theta) = |\cos\theta|^{p}\,\bigl(1 + a_2\sin^2\theta + a_4\sin^4\theta\bigr)
```

where θ is the angle between the local surface normal and the row's z axis (the deposition direction). p = 1 is the usual first approximation for a source far away on the axis; the polynomial fits a measured profile. The stack is then solved at the local angle of incidence as usual, so the reflectance, retardance, and diattenuation at a steep lens edge change with both the angle and the thinner film.

## 7. Birefringent, optically active, and stressed media

Crystals are traced exactly: a ray in a crystal carries a wave vector (phase), a separate ray (Poynting) direction and one eigenmode field. Weak stress birefringence is treated as a retarder accumulated along an otherwise isotropic path.

### 7.1 Dielectric tensor

The medium after a row can be a crystal with relative dielectric tensor ε (μ = 1):

```latex
\varepsilon_{\mathrm{uniaxial}} = n_o^2 I + (n_e^2-n_o^2)\,\hat c\hat c^{T},\qquad \varepsilon_{\mathrm{biaxial}} = R\,\mathrm{diag}(n_x^2,n_y^2,n_z^2)\,R^{T}
```

The optic axis ĉ is given in the surface's local frame. Biaxial axes are rotated from it by Z–Y–Z Euler angles R. Indices may be dispersive materials.

### 7.2 Refraction into and out of crystals

At an interface the tangential wave vector is conserved. Both media's four modes come from the same quartic and null-vector solver as the anisotropic films (section 6.2). Continuity of tangential E and H gives a 4×4 system for the two reflected and two transmitted amplitudes. The PRT matrix acts on the actual mode field:

```latex
P_{\mathrm{iso\to cry}} = E_{\mathrm{out}}(\hat s)\hat s^{T} + E_{\mathrm{out}}(\hat p)\hat p^{T} + \hat k_{\mathrm{out}}\hat k_{\mathrm{in}}^{T},\qquad P_{\mathrm{cry}} = E_{\mathrm{out}}(\hat e_{\mathrm{in}})\,\hat e_{\mathrm{in}}^{\dagger} + \hat k_{\mathrm{out}}\hat w^{\dagger}\quad(\hat w\perp\hat e_{\mathrm{in}})
```

- **Flux factor:** the ratio of normal Poynting components per unit field, Re(E × H\*)·η̂, so |PE|² × flux is the power fraction.
- **Optical path inside a crystal:** k·Δr (phase index times the path projected on k̂).
- **Walk-off:** the ray advances along the Poynting vector, which differs from k̂ by the walk-off angle; for a uniaxial e-wave this reproduces n\_e(θ) = (cos²θ/n\_o² + sin²θ/n\_e²)^(−1/2) (validation ROB-10, BIR-1…13).
- **Modes:** sequential tracing follows one mode per crystal space (o/e, or slow/fast); `birefringence` enumerates every mode (ray doubling) and non-sequential runs split them.
- **Faces:** coatings between two media enter the same boundary problem through Berreman layer matrices. At a mirror, or when every transmitted mode is evanescent (TIR), the reflected mode chosen by `reflect_mode` continues.

### 7.3 Optical activity

Gyration adds ε → ε + i g \[k̂\]×, with g set from the rotatory power (degrees per mm at a reference wavelength, Biot's law ρ ∝ λ⁻²). It is exact along the optic axis of a uniaxial crystal. k̂ is taken per mode family from the non-gyrotropic solution, so the rotation reverses with propagation direction and cancels on a round trip, as it must.

### 7.4 Stress birefringence

The glass after a row stays isotropic for ray directions; along each segment the polarization picks up a linear retarder. The birefringence b is given in nm/cm, so Δn = b·10⁻⁷.

- `uniform`: b everywhere, slow axis at a given angle from local x.
- `radial`: b(r) = b₀ (r/R)^power, slow axis radial for b > 0 and tangential for b < 0 (an annealed or edge-clamped disc).
- A thermal gradient Δ between center and edge is converted to a radial pattern with b = −K·10⁻¹² · (αEΔ/2)·10⁷, from the glass's expansion α, Young's modulus E (82 GPa default) and stress-optic coefficient K (2.77×10⁻¹² Pa⁻¹ default).

A segment of length L is cut into 8 parts. Each is the 3×3 retarder below, at the part's midpoint, and the parts multiply in order. The mean phase is unchanged, so the optical path is too.

```latex
P = \hat k\hat k^{T} + e^{i\delta/2}\,\hat a\hat a^{T} + e^{-i\delta/2}\,\hat b\hat b^{T},\qquad \delta = \frac{2\pi\,\Delta n\,\ell}{\lambda},\quad \hat b = \hat k\times\hat a
```

Here â is the slow axis projected transverse to the ray.

### 7.5 Gradient-index media

A row's `grin` makes the medium after it a gradient-index glass, in the row's local frame (r² = x² + y², z from its vertex):

```latex
n(x,y,z) = n_0 + n_{r2} r^2 + n_{r4} r^4 + n_{r6} r^6 + n_{z1} z + n_{z2} z^2 + n_{z3} z^3
```

n₀ is the base material's index at the wavelength, so the base glass sets the dispersion (Zemax's Gradient 1 and 5 forms without their wavelength terms). Rays follow the ray equation d²R/dt² = n∇n, with T = n dR/ds and dt = ds/n, integrated with the fourth-order Runge–Kutta scheme of Sharma, Kumar, and Ghatak (Appl. Opt. 21, 984, 1982) at a fixed step (`step_mm`, default 0.05 mm of path). The step that crosses the next surface is bisected until its chord meets the surface. Each chord adds its length to the path and ∫n ds (Simpson's rule) to the optical path. Refraction into and out of the medium uses the local index at the intercept. The polarization is parallel-transported: each step contributes the smallest rotation from the old ray direction to the new one, applied to the PRT matrix and to Q, so a GRIN medium adds no retardance or diattenuation of its own. Bulk absorption uses the base material's κ.

First-order properties come from real rays, so they include the gradient. Seidel sums do not and refuse a GRIN row; Zemax export writes the base index with a warning.

## 8. Gratings and diffractive surfaces

A grating surface sends a ray into one chosen diffraction order. The direction follows the grating equation; the amplitude and polarization come from a rigorous coupled-wave solution (or an ideal or scalar model) of the local grating at the hit point.

### 8.1 Grating equation

The ruling is the phase 2πm(x cos a + y sin a)/Λ in the surface's local x–y plane; its gradient, projected into the tangent plane, is the grating vector G. For order m, with tangential components of N̂k̂ written k∥:

```latex
n_2\,\hat k_{t,\parallel} = n_1\,\hat k_{i,\parallel} + m\,\frac{\lambda}{\Lambda}\,\hat G,\qquad k_{\perp} = \sqrt{n_2^2 - |n_2\hat k_{t,\parallel}|^2}
```

An order whose k⊥ is imaginary is evanescent: the ray ends with status `evanescent` (non-sequential runs count its power as lost). A mirror row is a reflection grating. The flux factor is the ratio of the normal wave-vector components, k⊥,out/k⊥,in.

### 8.2 Rigorous coupled-wave analysis (Fourier modal method)

The lamellar layer (period Λ, ridge ε\_r of width fill·Λ, grooves ε\_g, depth d) is solved under conical incidence (Moharam et al. 1995). Orders m = −N…N (N = 10 by default, at most 40) have kₓ,ₘ = kₓ₀ + mλ/Λ and share k\_y. With tangential E and H′ = iη₀H:

```latex
\frac{dE}{dz} = PH',\quad \frac{dH'}{dz} = QE,\quad P = \begin{pmatrix}K_xZK_y & I-K_xZK_x\\ K_yZK_y-I & -K_yZK_x\end{pmatrix},\quad Q = \begin{pmatrix}K_xK_y & [\![\varepsilon]\!]-K_x^2\\ K_y^2-\varepsilon_{xx} & -K_yK_x\end{pmatrix}
```

Here Z = \[\[ε\]\]⁻¹ (Laurent's rule for field components tangential to the ridge walls) and εₓₓ = \[\[1/ε\]\]⁻¹ (Li's inverse rule for Eₓ, normal to them; Li 1996). \[\[·\]\] is the Toeplitz matrix of Fourier coefficients.

- **Modes:** the layer's modes are the eigenvectors W of PQ with eigenvalues −q² (Im q > 0, or q > 0 when real), and V = −iQWq⁻¹.
- **Stable boundary solve:** backward modes are referred to z = d, so only e^{iqd} (|·| ≤ 1) appears and thick gratings are stable.
- **Same arithmetic in both engines:** Householder reduction to Hessenberg form, shifted QR (Wilkinson shift) to Schur form, eigenvectors by back substitution, and Gaussian elimination with partial pivoting, all written out on (re, im) pairs in the same operation order.
- **Birefringent ridges and liquid-crystal polarization gratings:** these use the tensor form of the factorization rules. For a polarization grating, the director rotates with x.
- **Groove profiles:** `blazed` (sawtooth), `sinusoidal`, and `slanted` gratings are cut into `slices` lamellar layers (default 16), a staircase approximation of the profile. Slice j (u = (j + ½)/S from the tip) has ridge fraction u against the wall at x = −Λ/2 for a sawtooth, arccos(1 − 2u)/π for a sinusoid, and for slanted ridges the fill with its center moved by (½ − u)·h·tan(slant). A ridge moved by sΛ has Fourier coefficients c_m e^{−2πims}. The slices are joined by the enhanced transmittance-matrix recursion (Moharam et al., JOSA A 12, 1077, 1995): from the substrate up, the admittance Y below each layer gives its backward-to-forward ratio r = (V + YW)⁻¹(V − YW)X and the fields at its top F = W(I + Xr), G = V(I − Xr), then Y = GF⁻¹; the incident side is solved as for one layer and the forward amplitudes carried down, c_{l+1} = F_{l+1}⁻¹W_l(X_l + r_l)c_l. Only e^{iqd} with |·| ≤ 1 appears, so deep profiles stay stable. Sliced profiles need isotropic media. Validation GRT-11 to GRT-13: a uniformly sliced grating reproduces the single layer to 10⁻¹⁵, a 20 µm sawtooth matches scalar blaze theory to O(λ/Λ), and power is conserved.
- **Energy check:** for a lossless grating each polarization's efficiencies sum to 1; the Rayleigh anomalies (an order exactly grazing) are guarded (validation ROB-5).

Efficiency of order m in reflection or transmission is the ratio of the order's normal Poynting flux to the incident one. Each traced ray gets the order's s/p Jones matrix (field amplitudes divided by √flux), so polarization and power follow the PRT calculus of section 5. Solutions are cached per surface and incidence.

### 8.3 Diffractive phase surfaces and metasurfaces

A phase profile φ(x, y) (radians at any wavelength, as Zemax's Binary 2) bends the traced order m by mλ/(2π)·∇φ in the tangential direction cosines, and adds mφλ/(2π) of optical path:

| Profile | φ(x, y) |
| --- | --- |
| `radial` | Σ aᵢ ρ^{2i}, ρ = r/r\_norm |
| `hyperbolic` (ideal metalens) | −(2π/λ₀)(√(r² + f²) − f) |
| `linear` | 2π(x cos θ + y sin θ)/Λ |

Efficiency models: `ideal` (100 % into the traced order), `kinoform` (scalar blazed relief, η = sinc²(m\_bλ₀/λ − m)) or `rcwa` (the local grating solved rigorously at every ray: the locally periodic approximation).

## 9. Image-quality analysis

Every image-quality figure starts from real rays traced at normalized pupil coordinates (pₓ, p\_y) ∈ \[−1, 1\]². These coordinates lie on the stop when ray aiming is on, and on the first vertex plane otherwise.

### 9.1 Spot diagrams and best focus

The RMS radius is taken about the centroid of the transmitted rays: r\_rms² = (1/n)Σ|rᵢ − r̄|². On a flat image surface shifted by dz along its normal, a ray lands at a + b·dz relative to the centroid, so the RMS is an exact quadratic in dz (FocusSums). The best focus is its minimum, with no search needed:

```latex
\mathrm{RMS}^2(dz) = \frac{A + 2B\,dz + C\,dz^2}{n},\qquad A=\sum|a_i|^2,\; B=\sum a_i\!\cdot b_i,\; C=\sum|b_i|^2,\qquad dz^* = -B/C
```

Sums from separate ray batches simply add, which is how the parallel workers merge (section 15). The Airy radius drawn on spot diagrams is r\_A = 0.61λ/NA, with NA the image-space marginal-ray direction sine (× n′).

### 9.2 Ray fans, OPD, and the reference sphere

Transverse aberration (εₓ, ε\_y) is the landing point minus that of the primary-wavelength chief ray, so lateral color appears as an offset. OPD is the optical path to a reference sphere minus the chief ray's. The sphere is centered on the chief ray's image point and passes through the exit pupil. The exit pupil sits where the chief ray crosses the chief ray of a slightly displaced field; if the two are parallel (telecentric), the radius is set to 10⁵ mm. The path from a ray's end point p along k̂ to the sphere (center c, radius |s|) takes the root nearer the exit-pupil side:

```latex
t = -\,(\mathbf p-\mathbf c)\!\cdot\!\hat k \;-\; \operatorname{sgn}(s)\sqrt{\big((\mathbf p-\mathbf c)\!\cdot\!\hat k\big)^2 - |\mathbf p-\mathbf c|^2 + s^2},\qquad \mathrm{OPD} = \big(\mathrm{OPL} + n' t\big) - \big(\mathrm{OPL} + n' t\big)_{\text{chief}}
```

Through-focus scans move the center by dz along the chief ray (radius s − dz) and recompute OPD from the stored ray ends, without tracing again.

### 9.3 Third-order (Seidel) sums

These sums apply to coaxial systems only (Welford 1986, chs. 7–8). They use paraxial marginal (y, u) and chief (ȳ, ū) rays, with A = n(u + yc), Ā = n(ū + ȳc) and the Lagrange invariant H = n(ūy − uȳ):

```latex
S_I=-A^2y\,\Delta\!\left(\tfrac{u}{n}\right),\; S_{II}=-A\bar A y\,\Delta\!\left(\tfrac{u}{n}\right),\; S_{III}=-\bar A^2y\,\Delta\!\left(\tfrac{u}{n}\right),\; S_{IV}=-H^2c\,\Delta\!\left(\tfrac1n\right),\; S_V=\tfrac{\bar A}{A}(S_{III}+S_{IV})
```

- **Aspheric terms:** with b = κc³/8 + a₄, δS\_I = 8by⁴Δn, and δS\_II, δS\_III, δS\_V scale by ȳ/y, (ȳ/y)², (ȳ/y)³.
- **Chromatic terms:** C\_I = AyΔ(δn/n) and C\_II = ĀyΔ(δn/n), with δn taken between the extreme wavelengths. Mirrors flip the index sign.
- **Wavefront coefficients:** W₀₄₀ = S\_I/8, W₁₃₁ = S\_II/2, W₂₂₂ = S\_III/2, W₂₂₀ = S\_IV/4, and W₃₁₁ = S\_V/2.
- **Transverse aberrations:** with this engine's sign (n′u′ < 0 for a converging beam), ε = S/(2n′u′). Multiply by 3 for tangential coma and by 2 for astigmatism and color.
- **Foci and distortion:** the S and T foci sit −(S\_III + S\_IV)/(2n′u′²) and −(3S\_III + S\_IV)/(2n′u′²) from the paraxial image, and edge distortion is −S\_V/(2H).

The validation suite checks all of these against real rays.

### 9.4 Field curves and distortion

Tangential and sagittal foci come from two rays either side of the chief ray (the Coddington limit), using their landing points y± and slopes s± = k\_y/k\_z: Δz\_T = −(y₊ − y₋)/(s₊ − s₋), and the same in x for S. Distortion is (y\_chief − y\_ref)/y\_ref, with y\_ref = y\_chief(θ₀)·tanθ/tanθ₀ from a field 10⁻⁴ of the maximum.

### 9.5 Jones pupil, polarized PSF, and transfer functions

The approach follows Chipman, Lam & Young (2018), chs. 15–17, and McGuire & Chipman (1994). For each pupil sample, J = \[x̂′ₒ ŷ′ₒ\]ᵀ·P·\[x̂′ᵢ ŷ′ᵢ\]·√(flux)·e^{i2π·OPD/λ}. The basis vectors are global x projected perpendicular to k, and k × x̂′.

The n × n pupil is zero-padded to m × m (a power of two) and transformed one element at a time:

```latex
\mathrm{ARM}(\mathbf x)=\frac1N\sum_{\mathbf p} J(\mathbf p)\,e^{+2\pi i\,\mathbf x\cdot\mathbf p/m},\qquad \Delta x=\frac{\lambda}{n_{\text{img}}\,m\,\Delta\alpha},\qquad \mathrm{MPSF}=\mathcal M(\mathrm{ARM}),\qquad \mathrm{OTM}=\frac{\mathcal F\{\mathrm{MPSF}\}}{\mathrm{OTM}_{00}(0)}
```

Here N is the number of transmitted samples, so a perfect, lossless pupil gives ARM = I at the center. Δα is the image-space direction-cosine step per pupil sample, fitted from the rays. ℳ(·) is the Jones-to-Mueller map M = A(J ⊗ J\*)A⁻¹. Depolarizing surfaces add their components incoherently.

- **Unpolarized PSF and Strehl:** the unpolarized PSF is m₀₀ = ½Σ|ARMᵢⱼ|². The Strehl ratio is |Σ aᵢe^{iφᵢ}|²/(Σaᵢ)² over the samples. Pure defocus checks against \[sin(πw)/(πw)\]² (PSF-9).
- **Polychromatic MTF:** each wavelength is traced against the primary wavelength's reference sphere, so lateral and axial color appear as tilt and defocus. Each wavelength's OTM is resampled to a common frequency axis and combined as Σw\_λT\_λOTM\_λ / Σw\_λT\_λ, with T\_λ the pupil throughput. Tangential means frequencies along y. Along the two axes the OTM is computed as the overlap of the pupil with its shifted copy, which equals the PSF's transform (the Wiener–Khinchin theorem) and needs only the frequencies asked for. The reference curve repeats the calculation with zero wavefront. The cutoff is 2NA/λ.
- **Encircled energy:** each PSF is integrated over discs about the reference point, out to at least 5 Airy radii. The geometric curve counts power-weighted ray landings.
- **Gil–Bernabeu depolarization index:** √(Σmᵢⱼ² − m₀₀²)/(√3·m₀₀).
- **Sampling.** The image-plane step is Δx = λ/(n\_img·m·Δα), and the PSF covers m·Δx. An n-sample pupil zero-padded to m ≥ 2n samples the PSF at least at the Nyquist rate of its intensity, whose spectrum, the OTF, reaches twice the pupil's extent. Below that, the PSF aliases.
- **Reference values.** A uniform circular pupil gives the Airy pattern, I(v) = \[2J₁(v)/v\]², v = 2π·NA·r/λ. Its first zero is at 0.61λ/NA, and 83.8 % of the power falls inside it. For small wavefront errors, the Strehl ratio follows Maréchal's approximation S ≈ exp\[−(2πσ)²\], with σ the RMS wavefront in waves. S = 0.8 at σ ≈ λ/14, the usual "diffraction-limited" threshold. The engine computes S exactly from the pupil and does not use the approximation.

### 9.6 Zernike and Pauli–Zernike fits

Two bases are available:

- **Fringe:** the 37-term Fringe set, unnormalized.
- **Standard:** Noll ordering, with each term of unit RMS.

Both are fitted to the OPD at transmitted samples by least squares (normal equations). The Jones pupil is expanded on the Pauli matrices, J = Σc\_kσ\_k with c\_k = tr(Jσ\_k)/2, after the wavefront is removed. Each complex map c\_k(p) is then fitted with the same basis.

### 9.6a Full-field aberrations and nodal aberration theory (`nodal_aberrations`)

Seidel sums assume a rotationally symmetric system. Once an element is tilted or decentered, the aberration field is no longer centered on the axis: each surface's contribution is centered on its own point σ in the field. Shack and Thompson showed that, to third order, the total stays a polynomial in the normalized complex field H = (H\_x + iH\_y)/H\_max, with the zeros ("nodes") moved off axis (K. P. Thompson, JOSA A 22, 1389 (2005)).

The command measures this directly from real rays:

1. **Per-field fit.** On a grid of fields (default 5 × 5 over the source's fields), the Jones-pupil OPD (§ 9.5) is fitted with Fringe Z1–Z9 over the unit pupil.
2. **Field fits.** Astigmatism A = Z₅ + iZ₆, coma C = Z₇ + iZ₈, and focus Z₄ are fitted, by complex least squares over the field grid, to the forms nodal theory predicts:

```latex
C(H)=d_0+d_1H,\qquad A(H)=c_0+c_1H+c_2H^2,\qquad Z_4=e_0+e_xH_x+e_yH_y+e_2|H|^2
```

3. **Nodes.**
   - Coma vanishes at one node, H = −d₀/d₁.
   - Astigmatism vanishes at the two roots of the quadratic. A centered system has a double node at the origin. Tilts usually split it into two ("binodal astigmatism").
   - The image surface is a paraboloid in field whose vertex sits at −(e\_x + ie\_y)/(2e₂): a tilted, displaced Petzval surface.

Two checks link the fits to § 9.3. For a centered system, c₀ = c₁ = d₀ = 0, c₂ = −W₂₂₂/2, and d₁ = −W₁₃₁/3. The minus sign comes from the OPD convention (ray path minus reference). The checks agree to 0.03 % and 0.5 % at f/38 (NAT-1, NAT-2). At f/9.5 and 3°, coma differs from the Seidel value by 12 %, which is fifth-order coma. Turning the whole system rigidly about the stop moves every node by the same angle the other way (NAT-4).

- **Image plane at best focus.** The reference sphere is centered on the chief ray's landing point. Far from focus, the asymmetry of the cone about an oblique chief ray adds a coma-like term proportional to the defocus. In the test singlet, 4.4 mm of defocus halved the fitted coma, so fit at focus.

### 9.7 Image simulation

The isoplanatic mode convolves the scene with the Mueller PSF by FFT: S\_out,k = Σⱼ MPSF\_kⱼ ⊗ (scene·S\_in,j), and I = a·S\_out, where a is the analyzer's first Mueller row. The field mode works differently:

- PSFs are computed on an nₓ × n\_y grid of fields and wavelengths.
- Each PSF is placed at its chief ray, so distortion and lateral color shift the image.
- PSFs are splatted onto pixels while conserving energy.
- The images are blended bilinearly across the field.

Contrast is (max − min)/(max + min) near the center. Both modes compare it with an aberration-free, non-polarizing reference.

### 9.8 Interferometric null tests (`null_test`)

A concave mirror is usually tested at its center of curvature. The focus F of a Fizeau or Twyman–Green interferometer sends out a spherical wave, and light returns to F only where it meets the surface along a normal. A sphere returns all of it. An asphere returns a wavefront that departs from a sphere, and once the fringes get too dense to count, the test needs a null corrector.

**Departure.** F is placed at the center of the sphere through the vertex and the edge, and the surface point at height r is P(r). The double-pass wavefront is then

```latex
W(r)=\frac{2}{\lambda}\Big(|P(r)-F|-R_{\text{bfs}}\Big)
```

The command reports W's peak-to-valley and its steepest slope in fringes per mm. For an f/4 paraboloid 100 mm across, the departure is 3.04 µm against the third-order a⁴/(32R³) = 3.05 µm (NUL-1). That is 9.6 waves double pass at 633 nm, at up to 1.5 fringes/mm.

**CGH design.** A computer-generated hologram (a phase plate) sits on the axis at z\_C between F and the surface.

- The normal from P(r) meets the plate at height h(r).
- The ray from F reaches that point with transverse direction cosine a\_r, and must leave along the normal, b\_r.
- From the grating equation in the +1 order (§ 8.3), the plate's phase gradient is

```latex
\frac{d\varphi}{dh}=\frac{2\pi}{\lambda}\,(b_r-a_r),\qquad \varphi(h)=\sum_{i=1}^{N}c_i\left(\frac{h}{h_{\max}}\right)^{2i}
```

φ is integrated along h and fitted with N even terms (default 8), the same `radial` profile the tracer uses.

- **Normals that cross.** If the normals cross before reaching the plate (a caustic), h(r) is no longer monotonic and the command asks for the plate to move closer to the surface.
- **Line density.** The largest |dφ/dh|/2π is the plate's line density. Its inverse, the smallest period, sets how hard the CGH is to write.

**Check.** The whole test is built as a prescription: F → CGH → mirror → CGH → F, with the +1 order on both passes. It is then traced like any other design. The wavefront returning to F is the null's design residual: 2 × 10⁻⁵ waves RMS for the paraboloid (NUL-2). A sphere gives no departure and a blank plate (NUL-3).

Not covered: CGH substrate and writing errors, alignment fiducials, and the other diffraction orders that the real plate also sends out. Choose the plate's tilt or carrier frequency so that those orders do not reach F.

## 10. Beams and physical optics

### 10.1 Gaussian beams

A (possibly elliptical, M² > 1) Gaussian beam is carried with the complex beam parameter. The ABCD matrices come from real rays traced next to the beam's central ray, offset in position and in angle along each transverse direction. Tilted, decentered, and folded systems therefore work. Reduced slopes n·u keep det = 1:

```latex
\tilde q' = \frac{A\tilde q + B}{C\tilde q + D},\qquad \tilde q = q/n,\qquad q = z + i z_R,\qquad z_R = \frac{\pi n w_0^2}{M^2\lambda},\qquad \frac1q = \frac1R - \frac{i M^2\lambda}{\pi n w^2}
```

### 10.2 Fiber coupling

The beam is sampled at a start plane and traced as rays to a plane perpendicular to the fiber axis. Amplitude comes from ray density and phase from k₀·OPL. The coupling efficiency is the overlap with the fiber mode F, backed up to that plane:

```latex
\eta = \frac{\big|\sum \sqrt{I\,dA\,dA'}\,(\hat e\cdot\mathbf E)\,e^{i\varphi}F^*\big|^2}{P\int |F|^2 dA'},\qquad dA' = \left|\frac{\partial(X,Y)}{\partial(u,v)}\right| dA
```

E is the PRT field times √(flux factor). A single-mode fiber sums its two polarization modes; a polarization-maintaining fiber reports the slow and fast axes and the extinction ratio.

### 10.3 Physical optics propagation (POP)

The field lives on an N × N grid (N a power of two, 64…2048) together with a Gaussian pilot beam, whose q is carried through each surface's paraxial ABCD.

- **Near zone** (within `near` Rayleigh ranges of the pilot waist, default 1): a uniform plane grid, propagated by the angular spectrum,

```latex
U(x,y,z+d) = \mathcal F^{-1}\!\left\{\mathcal F\{U\}\,e^{\,i d\sqrt{k^2-k_x^2-k_y^2}}\right\}
```

- **Far zone:** a uniform grid of direction cosines (L, M) seen from the waist, against an exact spherical reference. The plane point is |s|(L, M)/√(1 − L² − M²), with amplitude scaled by N\_z²/|s|. Moving between the waist and the far zone takes one FFT (Fraunhofer, with a Fresnel chirp in the waist plane only), so a focus is resolved however small it is.
- **Surfaces:** each output sample finds its entrance point by 3 fixed-point steps. A local ray refracts exactly through the surface, and the field picks up:
  - its optical path, including sag and obliquity;
  - the ray-tube Jacobian √(dA\_in/dA\_out), by finite differences;
  - the aperture mask;
  - the normal-incidence transmittance of the coating.

Tilts and decenters are not supported.

**Far-zone error.** The direction-cosine form is the leading term of a stationary-phase expansion. Its next-order relative error is

```latex
\varepsilon_{\text{far}} \approx \frac{1}{k|s|} = \frac{\theta^2}{2}\,\frac{z_R}{|s|},\qquad \theta = \frac{M^2\lambda}{\pi n w_0}
```

This is negligible for slow beams but about θ²/2 just past the switch for fast ones. The run reports the largest value as `far_zone_error_est` and warns when it is significant; the remedy is a larger `near` (with larger n and width).

**Outputs:** per-plane power, D4σ radii (2√ of the second moments), peak and axis irradiance, final irradiance, and exact fiber-overlap coupling.

## 11. Non-sequential tracing, scatter, illumination, and color

### 11.1 Scene and ray splitting

A scene is the set of physical surfaces of a prescription: rows that visit the same surface twice are merged, each with the medium on either side. Rows marked `nonsequential` (prism side faces, baffles) join with their stated media. Two tracers share this scene:

- **Splitting tracer** (ghost analysis): at every interface the ray branches into reflected and transmitted children. Birefringent media give one child per crystal mode and gratings one per order. Each child carries its own cumulative PRT matrix and flux. A branch ends at the detector, on escaping, after `max_hits` (24) hits, or when its power falls below the threshold (10⁻⁶); the lost power is reported.
- **Monte Carlo walk** (`nsc_trace`): at every interface one child is chosen with probability proportional to its power. That child carries the power of all of them:

```latex
P(\text{child } j) = \frac{p_j}{\sum_k p_k},\qquad w' = w\,\sum_k p_k
```

The expected power on every detector is therefore exact, and only real losses (absorbing coatings and surfaces) lower a ray's weight. Below the threshold, Russian roulette keeps a ray with probability ½ and doubles its weight, which leaves the estimator unbiased. The noise on a detector bin with n\_b hits is about 1/√n\_b.

At a scattering surface the walk does not build every scatter cell. It draws one cell j with probability w\_j/W (W = Σw\_j, the cell weights of § 11.3) and gives that child the weight of the whole scatter lobe, TIS·W. The scattered children share the specular Jones matrix and differ only in their exit basis, which is orthonormal. They therefore carry the same power per unit weight, so the lobe's total, and with it the choice between specular and scattered light, is exact. The estimator stays unbiased, and a Harvey surface with 18 cells costs about as much as a clear one: a 360 000-ray run went from 1.9 s to 0.8 s.

### 11.2 Sources and detectors

| Source | Sampling |
| --- | --- |
| `collimated` | uniform over a disk or rectangle, one direction |
| `point` | uniform in solid angle within `cone_deg`: cosθ uniform on \[cosθ\_max, 1\] |
| `lambertian` | disk emitter, cosine-weighted: sin²θ uniform on \[0, sin²θ\_max\] |
| `sphere` | Lambertian outward from every point of a sphere |
| `gaussian` | Gaussian angles (FWHM per axis) and Gaussian positions (1/e² radii) |
| `luminaire` | IES LM-63 / EULUMDAT table I(γ, C), cells drawn ∝ mean corner intensity × solid angle |
| `rays` | a ray file (x y z l m n power wl), each launched once |

Detectors absorb and bin power into irradiance maps (power/mm²), split into three parts: direct light (the prescription's own path), ghosts (other specular paths) and scatter. The far field bins escaping rays by direction cosines (W/sr), or by polar angle and C-plane, written as an LM-63-2002 candela table. All random numbers come from the mulberry32 generator, the same in both engines, with per-ray streams (section 15).

### 11.3 Scatter models

At a surface with a `scatter` model, a fraction TIS of the specular power on the scattering side is taken from the specular branch. It is spread over a polar grid of cells in the direction-cosine plane β of the tangent frame. Each cell gets the weight BSDF·cosθ·dΩ = BSDF·dA\_β, normalized over the propagating cells (|β| < 1), so the scattered power is exactly TIS:

```latex
\text{Lambertian: } \mathrm{BSDF}=\text{const};\qquad \text{Gaussian: } \mathrm{BSDF}\propto e^{-|\beta-\beta_0|^2/2\sigma^2};\qquad \text{Harvey: } \mathrm{BSDF}\propto\Big(1+\big(|\beta-\beta_0|/l\big)^2\Big)^{s/2}
```

Here σ = sin(`sigma_deg`), s < 0 is the Harvey slope and l the roll-off (default 0.01). Scattered light keeps the specular Jones matrix. The `depolarization` value D is carried along each path (two events combine as 1 − (1 − D₁)(1 − D₂)). It does not change powers; in the split analysis the output Stokes vector keeps S₀ and scales S₁, S₂, S₃ by 1 − D, so a fraction D of the light arrives unpolarized.

- **The housing as a stray-light surface.** `nsc_trace` can trace the barrel, spacers, and retainers that the CAD export builds: each is a closed polygon in (r, z) turned about the lens axis into a 64-sided triangle mesh. Each part becomes a non-sequential absorbing surface. A fraction `reflectance` (default 0.05, typical of black paint) is scattered back in a Lambertian lobe and the rest is absorbed. Light that grazes the bore, reflects off a spacer edge, or bounces between retainers then reaches the detector as scatter, and the power each part absorbs is reported. With a black tube (R = L) and a point source at its mouth, the power reaching the far end matches 1 − L/√(L² + R²) (HSG-1).

### 11.4 Photometry and color

- **Luminous quantities:** luminous flux is 683 lm/W × ȳ(λ) (CIE 1931 2°), which gives illuminance in lux on detectors and candela in the far field.
- **Tristimulus values:** spectra are sampled at 380–780 nm in 5 nm steps. For reflectance and transmittance, X = kΣSρx̄ and so on, with k = 100/ΣSȳ under D65, A, or E.
- **Chromaticity:** x = X/(X+Y+Z) and u′ = 4X/(X+15Y+3Z); sRGB follows IEC 61966-2-1.
- **Color temperature:** McCamy's correlated color temperature, CCT = −449n³ + 3525n² − 6823.3n + 5520.33 with n = (x − 0.3320)/(y − 0.1858).

### 11.5 Inverse illumination design

A rotationally symmetric lens or reflector maps a point source's I(θ) to a target irradiance E(ρ) by energy conservation:

```latex
G(\theta)=\frac{\int_0^\theta I\sin\theta'\,d\theta'}{\int_0^{\theta_{\max}} I\sin\theta'\,d\theta'},\quad F(\rho)=\frac{\int_0^\rho E\rho'\,d\rho'}{\int_0^{\rho_{\max}} E\rho'\,d\rho'},\quad \rho(\theta)=F^{-1}(G(\theta)),\quad \frac{dr}{d\theta}=\frac{r\,(\hat u_{\text{out}}\cdot\hat e_\theta)}{m-\hat u_{\text{out}}\cdot\hat e_r}
```

A crossed mapping uses F⁻¹(1 − G) instead. In the last equation, m = n for a lens whose inner face is a sphere about the source and m = 1 for a mirror; it is integrated by RK4 from the vertex. The profile is fitted by QR least squares to a paraboloid (conic −1) plus even aspheric terms, giving an ordinary row. The fit error is reported, and the design can be verified by Monte Carlo.

## 12. Ultrafast pulses, partial coherence, and sensors

### 12.1 Pulses: GD, GDD, TOD, and pulse-front delay

The Jones pupil is computed at five frequencies ωₖ = ω₀ + kh (k = −2…2, h = 0.005ω₀), all on the central wavelength's reference sphere. At each pupil sample the spectral phase is

```latex
\varphi(\omega) = \frac{\omega L(\omega)}{c} + \varphi_J(\omega),\qquad \mathrm{GD}=\varphi',\quad \mathrm{GDD}=\varphi'',\quad \mathrm{TOD}=\varphi'''
```

L is the optical path to the sphere. φ\_J is the phase of the Jones element for the input polarization with the OPD removed (Fresnel and coating phases), so a chirped mirror contributes its GDD. The derivatives come from five-point central differences:

```latex
\varphi' \approx \frac{\varphi_{-2}-8\varphi_{-1}+8\varphi_{1}-\varphi_{2}}{12h},\quad \varphi''\approx\frac{-\varphi_{-2}+16\varphi_{-1}-30\varphi_0+16\varphi_1-\varphi_2}{12h^2},\quad \varphi'''\approx\frac{-\varphi_{-2}+2\varphi_{-1}-2\varphi_1+\varphi_2}{2h^3}
```

Units are fs, fs², and fs³, with c = 2.99792458×10⁻⁴ mm/fs. The pulse-front delay is GD − φ/ω₀ relative to the chief ray: geometric paths cancel, leaving Bor's propagation-time difference (Bor 1988).

The pulse at focus is summed coherently over the pupil:

```latex
E(\Delta)=\sum a\,S(\Delta)\,\exp i\Big[\varphi(\omega_0)-\varphi_c(\omega_0)+(\mathrm{GD}-\mathrm{GD}_c)\Delta+\tfrac12(\mathrm{GDD}+\mathrm{gdd}_{\text{in}})\Delta^2+\tfrac16\mathrm{TOD}\,\Delta^3\Big],\quad \Delta=\omega-\omega_0
```

E(t) then follows by a discrete Fourier sum. The input pulse is Gaussian or sech². The output reports the FWHM and the peak relative to the transform-limited pulse with the same pupil amplitudes.

### 12.2 Partially coherent imaging (Abbe / Hopkins)

The scalar pupil is P(p) = √(mean |J|²)·e^{i2π·OPD}. A pupil coordinate maps to the spatial frequency f = n′s\_αp/λ, so the coherent cutoff is NA/λ. Under Köhler illumination the incoherent source is a disk σ, an annulus, or a dipole, sampled on a grid. Each source point s images the object's orders O\_m coherently, and the intensities add:

```latex
I(x) = \frac{\sum_s w_s\,\Big|\sum_m O_m\,P(p_m+s)\,e^{i2\pi m x/\Lambda}\Big|^2}{\sum_s w_s |P(s)|^2},\qquad |p_m|\le 1+\sigma_{\max}
```

This is Abbe's source-point method, equivalent to Hopkins' transmission cross-coefficient. Outputs are the contrast, the edge's 10–90 % width and overshoot, and contrast against frequency.

### 12.3 Sensors and polarization cameras

A pixel's photon count is N = v̄·E·A·t·λ/(hc). The active area A has side pitch·√fill, sampled on subsample² points. The signal chain is:

```latex
e^- = \mathrm{QE}(\lambda)\,N\,(1+\mathrm{PRNU}) + \text{dark}\cdot t + \mathrm{DSNU} \;\to\; \text{Poisson shot} + \mathcal N(0,\sigma_{\text{read}}) \;\to\; \min(\cdot,\text{FW}),\qquad \mathrm{DN}=\mathrm{round}\!\left(\frac{e^-}{g}+\text{offset}\right)
```

DN is clipped to the bit depth. Shot noise is drawn exactly from a Poisson distribution below a mean of 30 e⁻ and from a normal approximation above. Fixed-pattern noise comes from a second random stream.

The polarization camera is a 2 × 2 micro-polarizer mosaic (90°, 45° / 135°, 0°) with extinction ratio ER. Writing q = 1 and r = 1/ER, the reconstruction is:

```latex
I_\theta=\tfrac12\big[(q+r)S_0+(q-r)(S_1\cos2\theta+S_2\sin2\theta)\big],\quad S_0=\frac{\sum I}{2(q+r)},\quad S_1=\frac{I_0-I_{90}}{q-r},\quad S_2=\frac{I_{45}-I_{135}}{q-r}
```

DoLP = √(S₁² + S₂²)/S₀ and AoLP = ½ atan2(S₂, S₁) are compared with the input's values.

## 13. Optimization

### 13.1 Merit function

The merit is M = Σrₖ², built from these operand types:

| Operand | Residual(s) |
| --- | --- |
| spot | per launched ray (all fields, wavelengths, pupil grid): x and y offset from its field's centroid in µm, × spot\_weight/√N, so this part equals spot\_weight²·RMS². A failed ray counts as a 1 mm offset. |
| `efl` | (EFL − target)·weight |
| `track_max` | max(0, track − limit)·weight |
| `min_center_glass`, `min_edge_glass`, `min_center_air`, `min_edge_air` | for every glass (index above 1.01) or air space, max(0, limit − thickness)·weight in mm, along the light; edges between the two surfaces at their own semi-diameters |
| `retardance`, `diattenuation` | per ray, (q − value)·weight/√N (retardance with the geometric rotation removed) |
| `leak` | √max(0, leak − value), leak = 1 − \|ê\_idealᴴe\|²/(\|e\|²\|ê\_ideal\|²), with ê\_ideal carried by the non-polarizing transport Q |
| `transmission_min` | max(0, value − T) |
| `state_error` | per ray, max(0, angle − value)·weight/√N (§13.7) |
| `custom` | any analysis command with a value picked by a path: target (v − value)w, min max(0, value − v)w, max max(0, v − value)w; 1000w if it fails or the path matches nothing (reported in `warnings`). The command inherits the request's source, wavelengths, and polarization unless it sets its own. |

Variables per row are curvature, thickness, conic, a₄ to a₂₀, a biconic surface's x curvature and conic, tilt, decenter, Zernike, Q-con, and polynomial terms, crystal orientation, and coating layer thickness (nm, optionally tied across rows), each with optional bounds. Variables are scaled by a per-kind scale s. Unknown fields in a variable or operand are errors, so a misspelled weight cannot silently drop out.

`field_weights` and `wavelength_weights` give each field and wavelength a relative weight w ≥ 0: each per-ray residual's square is multiplied by the ray's w (field × wavelength) over the mean w, and the centroids are weighted the same way. A run that ends with a thickness limit unmet, or with two surfaces crossing, says so in `warnings`.

### 13.2 Damped least squares (Levenberg–Marquardt)

The Jacobian Jᵢⱼ = ∂rᵢ/∂xⱼ comes from forward differences, or backward ones at an upper bound. Each iteration solves

```latex
\big(J^\mathsf TJ + \lambda\,\mathrm{diag}(J^\mathsf TJ)\big)\,\delta = -J^\mathsf T r
```

by Gaussian elimination with partial pivoting. If M falls, the step is accepted and λ ← λ/3. Otherwise λ ← 4λ and the step is retried. The run stops when an iteration lowers M by less than one part in 10⁷, or when no step helps. With `jacobian: "central"` the derivatives are central differences wherever both sides lie inside the bounds (twice the cost, error O(h²) instead of O(h)).

Bounds are enforced by clamping, with an active set: a variable at a bound whose gradient g = Jᵀr points outward (by more than 10⁻⁶·max|g|) is held for that step and the system is solved for the others. Without it, one variable pinned at a bound blocks the step of all the others.

The JavaScript engine performs the same operations in the same order, so both engines reach the same design.

### 13.2a Trust region (dogleg) and Nelder–Mead

`algorithm: "trust_region"` keeps a radius Δ (`radius`, default 1, in scaled variables). Each iteration computes the Gauss–Newton step p\_GN from (JᵀJ + 10⁻¹⁰·diag)p = −g and the Cauchy point p\_C = −(gᵀg / gᵀJᵀJg)·g; the step is p\_GN if it fits, the scaled Cauchy step if p\_C does not, and otherwise the point where the dogleg path p\_C → p\_GN crosses the radius. With predicted reduction pred = −(2gᵀp + pᵀJᵀJp) and actual reduction ared, ρ = ared/pred: the step is accepted when M falls; Δ then grows ×2 when ρ > 0.75 and the step reached the boundary, or shrinks to ¼ of the step when ρ < 0.25. A rejected step shrinks Δ to ¼ (up to 12 tries per iteration). It reaches the same optimum as DLS in fewer evaluations on smooth problems and moves along active bounds more readily.

`algorithm: "nelder_mead"` uses no derivatives: a simplex of n + 1 points (start, and start + `simplex`·eⱼ in scaled units, default 1) with reflection 1, expansion 2, contraction ½, and shrink ½, points clamped into the bounds, ties broken by index so the order is deterministic. It stops after max\_iter·(n + 1) evaluations, or when the merit spread falls below 10⁻¹²·M or the simplex below 10⁻¹⁰. It suits a few variables with a noisy or kinked merit.

**Several configurations:** M = Σ\_c w\_c M\_c. A variable tagged `config: k` changes only that configuration; untagged variables are shared.

### 13.3 Global search

The global search runs in three stages:

1. A local DLS optimization of the design as given.
2. Glass substitution: for each listed row in turn, every candidate glass is tried, the design is re-optimized, and the best candidate is kept if it lowers M. This repeats for `passes` passes.
3. Multi-start: each start perturbs every variable of the best design so far by spread·(2U − 1)·max(0.3|x|, s), clamps it and optimizes locally. Any improvement becomes the new center.

U comes from mulberry32, so both engines follow the same sequence.

**Differential evolution** (`strategy: "differential_evolution"`; Storn & Price 1997) replaces stage 3. A population of P members (`population`, default max(10, 5n), 4–60; member 0 is the best design so far) is spread uniformly over the box given by the bounds, or start ± spread·max(0.3|x|, s) where a bound is missing. Each generation builds every trial first (DE/rand/1/bin: v = a + F(b − c) with F = `mutation`, 0.7; binomial crossover with CR = `crossover`, 0.9, one coordinate always from v; clamped into the box), then evaluates them in parallel; a trial replaces its parent when its merit is no worse. Building all trials before any evaluation keeps the result independent of the thread count. After `generations` generations (30) the best member is polished by the local `algorithm` and replaces the best design if better. The output's `evolution` gives the best merit of every generation.

**Gorilla Troops Optimizer** (`strategy: "gorilla"`; Abdollahzadeh, Soleimanian Gharehchopogh & Mirjalili, Int. J. Intell. Syst. 36, 5887 (2021)) uses the same box, population and starting member. Each of the T generations (`generations`) draws C = (cos 2r + 1)(1 − t/T) and L = C·l with l uniform in [−1, 1], then runs two phases, each one evaluation of the whole troop; a candidate replaces its gorilla only if it is strictly better, and the silverback S is the best gorilla so far. Exploration: with probability p (`migration`, 0.03) a gorilla jumps to a uniform point of the box; otherwise, with probability ½, it moves toward another gorilla X_r as (r − C)·X_r + L·Z∘X_i with Z uniform in [−C, C] per coordinate, or else to X_i − L·(L·(X_i − X_r) + r′·(X_i − X_r)). Exploitation: while C ≥ w (`follow`, 0.8) the troop follows the silverback, L·M∘(X_i − S) + X_i with M the absolute mean of the troop per coordinate (the paper writes it (|mean|^g)^(1/g) with g = 2^L, which is the same); later the gorillas compete around it, S − (S·Q − X_i·Q)∘βE with Q = 2r − 1, β = `beta` (3) and E a standard normal vector or, with probability ½, one normal number for all coordinates. Every point is clamped to the box. To keep the two engines on the same path, cos is its Taylor series to x³⁰ (exact to rounding on [0, 2]) and a normal number is the sum of twelve uniforms minus six; both use only +, −, ×, ÷, which IEEE arithmetic rounds the same everywhere. On a five-layer pancake half mirror (R = T = 0.5 for s and p over 430–680 nm at 0° and 20°, no retardance; many local minima), 20 seeds of each search with about 6000 evaluations and a local polish reached the same best merit, 0.00857; the median was 0.00917 for differential evolution and 0.00912 for the gorilla troops. With 1200 evaluations differential evolution was the steadier (median 0.00917 against 0.01040). Population searches pay off for a handful of variables with many minima; for tens of layers a local optimization from a good start (a chirped stack) did as well as either in the same time.

**Other population searches**, in the same box with the same starting member, `population`, `generations` and `seed` (`gsearch.rs`):

- **Particle swarm** (`particle_swarm`; Kennedy & Eberhart 1995, with the constriction of Clerc & Kennedy, IEEE Trans. Evol. Comput. 6, 58 (2002)): v ← χ(v + c·r₁(p − x) + c·r₂(g − x)) with χ = `inertia` 0.7298 and c = `attraction` 1.49618, p each particle's best and g the swarm's. Speeds start uniform in ±¼ of the box and are capped at half of it; a particle stopped by a wall loses that component of its speed.
- **CMA-ES** (`cma_es`; Hansen & Ostermeier, Evol. Comput. 9, 159 (2001), with the constants of Hansen's tutorial, arXiv:1604.00772): in box units, from the mean x₀ with step σ = `sigma` (0.3), λ = `population` samples m + σ·B·D·z per generation, weighted recombination of the best μ = λ/2 (weights ln(μ + ½) − ln i), cumulative step-size adaptation, and rank-one plus rank-μ covariance updates. C = B·D²·Bᵀ comes from cyclic Jacobi rotations. A sample outside the box is clamped, and the clamped point is the one used in the update. When a run has converged (spread below 10⁻¹² of the box, or the best of a generation flat to 10⁻¹² over 10 + ⌈30n/λ⌉ generations), it restarts from a uniform point with twice the population (IPOP; Auger & Hansen, CEC 2005).
- **Basin hopping** (`basin_hopping`; Wales & Doye, J. Phys. Chem. A 101, 5111 (1997)): each of the `generations` hops displaces the current point by up to `step` (0.1 of the box) per coordinate, descends by BFGS (`local_steps` 10; a forward-difference gradient with steps of 10⁻⁵ of the box, then 8 step lengths, each as one batch), and accepts the new minimum by the Metropolis rule at a temperature of `temperature` (0.1) times the current merit.
- **Simulated annealing** (`simulated_annealing`; Kirkpatrick, Gelatt & Vecchi, Science 220, 671 (1983)): `population` independent chains (chain 0 from x₀), each proposing a move of up to `step` (0.1 of the box) per coordinate and accepting it by the Metropolis rule. The temperature falls geometrically from `temperature` (0.1) times the start merit to a thousandth of that, and the step with it.

Exponentials and logarithms are series in the same operations in both engines (e^x for x ≤ 0 from x = k·ln 2 + r and a Taylor series of e^r; ln from a mantissa in [¾, 3⁄2) and the atanh series), and sorting breaks ties by index, so every strategy follows the same path in Rust and JavaScript. Basin hopping's difference gradients magnify the engines' rounding-level merit differences, to about 10⁻⁶ in its search curve. On the pancake half mirror above (merit with retardance, as in `python/examples/pancake_coatings.py`), with about 2000 evaluations, 8 seeds each, and a polish, the medians were: CMA-ES 0.00969, simulated annealing 0.00994, basin hopping 0.00997, differential evolution 0.01037 (the local optimization's own minimum), gorilla troops 0.01233, particle swarm 0.01694. Every search but differential evolution found the best, 0.00942, at least once. Needle optimization (section 13.4) did better than all of them, 0.00450, by adding layers.

**Checks** (OPD, ALG). Every operand's merit is recomputed independently: the spot term from a separate trace (vignetted rays included), EFL from `first_order`, the polarization operands on a 45° metal fold against the closed-form Fresnel coefficients, custom operands, and all six aggregates against the command run directly. One-sided limits vanish when met, a weight acts quadratically, the parts add up, and configurations combine with their weights. Every kind of variable, written back into the prescription by hand, reproduces the reported merit under each algorithm. Each algorithm turns a sphere into the paraboloid (K = −1) and finds the best-form singlet; on a two-layer AR coating with bounds, trust region, Nelder–Mead, and differential evolution reach the limit set by the bare back surface, T = 0.957420, while DLS stops at a constrained local minimum on a bound.

### 13.4 Coating design

Targets (R, T, A, R\_s, R\_p, T\_s, T\_p, retardance, diattenuation) are given at single wavelengths and angles or sampled over bands (11 points per range). Each target is an equality, a maximum, or a minimum. Residuals are r = w(q − value)/√N, with retardance in units of 100°. Retardance on reflection is defined as arg r\_p − arg r\_s + 180°, so a bare mirror at normal incidence reads 0.

The variables are layer thicknesses (scale 10 nm, ≥ 0), solved by the same LM algorithm until ΔM < 10⁻⁹·M or M < 10⁻²⁴. Layers thinner than `remove_below_nm` are then deleted, neighbors of the same medium are merged, and the optimization restarts, for at most 10 rounds.

**Analytic derivatives.** For an isotropic stack the Jacobian is exact (`jacobian: "analytic"`, the default). With the scaled layer matrices M̃ⱼ of section 6 (cos δ and sin δ times e^(−Im δ)) and g = dδ/dd = k₀q,

dM̃ⱼ/dd = g·[[−sin δ, −i cos δ/η], [−iη cos δ, −sin δ]]·e^(−Im δ) − Im(g)·M̃ⱼ.

The vector (B, C) = M̃₁⋯M̃ₙ(1, η_sub) changes by M̃₁⋯M̃ⱼ₋₁(dM̃ⱼ)M̃ⱼ₊₁⋯M̃ₙ(1, η_sub). Only the combinations η₀B ∓ C enter ρ and τ, so two row vectors are carried forward through the stack while the column vectors are kept from the backward pass. Every layer's derivative then costs about two evaluations of the stack, not one per layer. With A = η₀B − C and D = η₀B + C, dρ = (dA − ρ·dD)/D and dτ = −τ(dD/D + Im g). The quantities follow by the chain rule: d|r|² = 2 Re(r̄·dr) and d arg r = Im(dr/r). Anisotropic stacks, and rays from behind, fall back to forward differences (h = 10⁻⁶ in the scaled variables), whose columns are computed across the threads. The output's `jacobian` says which was used. On a 60-layer edge filter (120 samples) the analytic Jacobian took 0.12 s against 0.55 s for differences on four threads, and reached a lower merit in the same 40 iterations (1.1·10⁻⁷ against 9.0·10⁻⁷), because exact derivatives keep the LM steps sharp near the minimum.

**Population searches.** With `strategy` set to one of the searches of section 13.3 (`differential_evolution`, `gorilla`, `particle_swarm`, `cma_es`, `basin_hopping`, `simulated_annealing`), a population search over the varied thicknesses runs first. It works in the box [min, max] per layer (without a maximum: up to twice the starting thickness or 100 nm more), with the starting stack as member 0. The members are evaluated across the threads, and the best is polished by the LM algorithm above.

**Needle optimization** (`strategy: "needle"`; Tikhonravov, Trubetskov & DeBell, Appl. Opt. 35, 5493 (1996); Sullivan & Dobrowolski, Appl. Opt. 35, 5484 (1996)) changes the structure, not only the thicknesses. A thin-film merit is full of local minima, because a layer half a wave thicker acts almost the same, so a better design usually needs a different layer sequence rather than other thicknesses. After each LM optimization, every candidate needle is tried:
- each material of `needle_materials` (default: the media of the varied layers);
- `needle_positions` (8) depths inside every varied layer of another material, and both ends of the stack;
- each 0.01 nm thick.

Its slope (M_needle − M)/0.01 nm, a difference estimate of Tikhonravov's needle function P, is computed across the threads. The needle with the most negative slope is inserted, splitting its host layer, and the stack is optimized again. A needle that ends thinner than `remove_below_nm` (0.5 nm unless set) is removed, and neighbors of the same medium merge. When no needle lowers the merit, gradual evolution (`grow`, on by default) adds a layer at either end: one of each material, at eighths of a half wave at the band's center, whichever leaves the lowest merit. A pass that does not lower the merit once optimized is undone, and the search stops. It also stops after `needles` (20) passes, or at `max_layers` (400). The output's `needle.passes` lists every pass.

Results:
- **Broadband AR** (420–680 nm, glass 1.52, materials 2.30 and 1.46): grown from one quarter-wave low-index layer, it reached eight layers (368 nm) and a mean R of 0.13 % at 0°. The single layer cannot go below 2.8 % (check ALG-27).
- **Pancake half mirror:** from 5 to 16 layers, the merit fell from 0.0104 to 0.0045 in 0.5 s, less than half the best of any population search.
- **48-layer birefringent reflective polarizer:** grown to 60 layers, the merit fell from 0.375 to 0.260 and the mean blocked-p reflectance rose from 0.578 to 0.656 (s transmission stays 1.0). Its derivatives come from differences, so this took 3 minutes on four threads.

The analytic derivatives are checked against central differences for every quantity (ALG-26, largest relative difference 6·10⁻⁹).

### 13.5 Stock-lens matching

The generic catalog is built by formula:

- **Singlets:** plano-convex, equi-biconvex, and plano-concave N-BK7.
- **Achromats:** N-BK7 + N-SF11 cemented achromats, using the thin-lens achromatic condition at F and C.
- **Sizes:** diameters of 6, 12.7, 25.4 and 50.8 mm. Radii are rounded to 0.01 mm, and center thickness is set from a 1.5 mm edge (2 mm for doublets).

`stock_match` keeps candidates within ±tolerance (25 %) of the element's paraxial focal length that are at least as large as its clear aperture. The nearest 10 are tried in both orientations; the air spaces are re-optimized for RMS spot with the EFL held, and the results are ranked by final RMS. Catalog entries from Zemax files can be added.

### 13.6 Design assistant

`design_start` builds one of four starting forms:

- **Best-form singlet:** Coddington shape factor K = 2(n² − 1)/(n + 2) for an object at infinity.
- **Cemented achromat:** thin-lens powers

```latex
\varphi_a = \frac{\varphi V_1}{V_1-V_2},\qquad \varphi_b = -\frac{\varphi V_2}{V_1-V_2}
```

- **Cooke triplet:** the classic SK16/F2 design, scaled to the focal length.
- **Paraboloidal mirror.**

Thicknesses follow an edge rule: edge ≥ max(1 mm, 4 % of the diameter) and center ≥ max(1 mm, 3 % of the diameter). Curvatures and the image distance are then optimized for polychromatic RMS with the EFL held. Apertures are set from the paraxial marginal and chief ray heights, and the image is refocused.

`design_review` reports findings, each with a severity and, where possible, a one-click fix. It checks focus, f-number, and diffraction limit, vignetting, the dominant Seidel term against the Airy radius, field curvature against the depth of focus ±2λN², edge and center thickness, intersecting surfaces, oversize apertures, and uncoated surfaces reflecting more than 1 %.

### 13.7 Output polarization state and pose variables

The operand `state_error` {target t (Stokes s₁ s₂ s₃), value v (default 0), weight w} drives every ray's output state toward a point on the Poincaré sphere. The ray's input state (the request's polarization, linear x if none) is carried by its cumulative polarization ray-tracing matrix P; the output field is projected on the transverse basis of the exit direction, giving s; the residual per ray is

```latex
r = w\,\max\!\big(0,\ \arccos(\hat s\cdot\hat t) - v\big)\,/\sqrt{N}
```

in degrees on the sphere (so v is a tolerance cone), and `state_err_mean_deg` is reported. New variables: `tilt` (term 0–2, degrees about x, y, z; scale 0.1), `decenter` (term 0–1, mm; scale 0.01) and `crystal_euler` (term 0–2, the crystal's Euler angles; scale 1).

Check: SYN-14, a bare metal fold mirror (n = 1.4 + 7.6i) with 45° linear input and the tilt free from 45°, aimed at the analytic Fresnel state for 50° incidence: the tilt converges to 50.000° and the state error from 3.0° to below 1e-6°.

### 13.8 Requirements and design comparison (`metrics`, `compare`)

`metrics` gathers the numbers a design is judged by from existing analyses, the spots over every wavelength of the request (`monochromatic: true`: at `wl` only) and the rest at `wl`: EFL, BFL, working f-number EFL/(2r) for a collimated beam of radius r, total track Σ|t|, RMS spot (mean and worst field, at the image plane and refocused), best-focus shift, Airy radius 0.61λ/NA, worst RMS/Airy, transmission (rays through / launched), distortion of the chief ray against EFL·tan θ (worst field), and from each field's Jones pupil the RMS wavefront and Strehl (of the first field and of the worst) and, with `polarization`, the peak retardance and diattenuation over all fields. `mtf` is the lowest polychromatic diffraction MTF at one spatial frequency (`mtf_nu`, or a requirement's own `nu`, in cycles/mm) over the fields and the tangential and sagittal directions. A field that loses every ray leaves the worst-field values empty, so a requirement on them fails.

A requirement is {metric, op, value} with op ≤, <, ≥, >, or = with `tol`, or {metric, min, max} with either limit or both. Its margin is signed so that ≥ 0 passes: target − value for upper limits, value − target for lower ones, tol − |value − target| for equality, and the distance to the nearer bound for a range (strict ops need a margin above 0). `compare` computes the metrics and requirements of two prescriptions, each metric's Δ and Δ %, and every prescription value that differs, row by row and then for the whole system (ambient medium, stop, temperature) (numbers equal within 1e-12 relative count as equal).

In the app, requirements and comments are stored in the design (so they travel in saved files and share links), requirements are re-checked after every edit (status bar), and the design report has Requirements and Comments sections.

Checks: REQ-1 a plano-convex singlet's f-number = EFL/(2r) and the signed margins of three requirements (one failing), REQ-2 a comparison against the same lens 0.5 mm thicker reporting one change with ΔEFL = 0 and ΔBFL = −Δt/n, REQ-3 the MTF of an f/10 paraboloid against the diffraction limit of a circular pupil, REQ-4 the polychromatic spot against the `spots` command.

## 14. Tolerancing

### 14.1 Criterion and ray set

The default criterion is the polychromatic RMS spot radius (µm), averaged over fields, each field about its own centroid. It is evaluated at the best common focus (`compensator: "focus"`) or with the image left in place. The pupil rays (an n × n grid over 99 % of the pupil) are launched once from the nominal system and reused. This fixes the entrance pupil in object space, as on a real bench, and keeps rays off the aperture edges. Alternative criteria are the worst field's RMS spot, the worst field's RMS wavefront (primary wavelength), the lowest polychromatic MTF at one frequency over fields and directions, RMS retardance, mean diattenuation, mean cross-polarized leak, and mean transmission. For MTF and transmission a fall counts as worse, and the Monte Carlo figure to read is the 10 % value. Wavefront and MTF trace a pupil per field for every build, so they run slower. A nominal MTF below 0.1 gives a warning: it has no room left to fall. A system that vignettes more than half of any field's rays is reported as lost.

### 14.2 Perturbations, sensitivities, and RSS

Per row, the perturbations are:

- radius R → R(1 ± f\_R) (flats excluded);
- thickness ±t;
- decenter x and y ±d;
- tilt about x and y ±θ;
- index ±Δn, at all wavelengths;
- coating thickness scaled by 1 ± f\_c;
- uniform stress birefringence ±σ nm/cm, with the slow axis at ±45°.

Per glass element (a cemented group counts as one; off by default):

- decenter x and y of the whole element;
- tilt of the whole element about x and y through its front vertex. Each surface takes the decenter and tilt of the rigid motion, and its small axial shift goes into the thickness before it.

A single row or element can have its own tolerance (`per_row`), and unknown tolerance names are errors.

Each is applied with both signs. The table lists both changes and the worse of the two, Δᵢ. The combined estimate is

```latex
\Delta_{\text{RSS}} = \sqrt{\sum_i \Delta_i^2}
```

### 14.3 Monte Carlo and compensators

Each trial draws every perturbation at once, uniformly in ±tolerance or normally with σ = tolerance/2. In the Monte Carlo the stress axis azimuth is drawn uniformly. Trial k uses its own generator, mulberry32(item\_seed(seed, k)), so the results do not depend on thread count or order (section 15). Statistics reported are the mean, standard deviation, minimum, p50, p90, p98, and maximum.

Compensators are variables re-optimized after every perturbation (DLS, 5 iterations by default, on a 7 × 7 ray grid). A compensator with a `step` simulates assembly shims: after optimization it is snapped to x₀ + round((x − x₀)/step)·step, and the build is then evaluated.

### 14.4 Cost-aware allocation

The linear sensitivity is sᵢ = max(Δᵢ, 0)/tᵢ⁰. A reciprocal cost law c(t) = c₀t₀/t is minimized subject to an RSS budget B. By Lagrange multipliers:

```latex
\min_t \sum_i \frac{b_i}{t_i}\;\;\text{s.t.}\;\sqrt{\sum_i (s_i t_i)^2}=B \;\Rightarrow\; t_i=\kappa\left(\frac{b_i}{s_i^2}\right)^{1/3},\quad \kappa = B\Big/\sqrt{\textstyle\sum_i s_i^2 (b_i/s_i^2)^{2/3}}
```

Here bᵢ = c₀t₀. Tolerances that hit their manufacturable limits \[t\_min, t\_max\] are fixed there, and the rest are re-solved with the remaining budget (an active set) until none moves. Insensitive items get t\_max. A Monte Carlo of the allocation then gives the yield, the fraction of builds within nominal + B (at or above nominal − B for MTF and transmission).

### 14.5 STOP analysis

FEA surface displacements (x, y, dz) are fitted with Fringe or standard Zernike terms by modified Gram–Schmidt QR. Piston and tilt (and optionally power) are fitted, reported, and removed. Load cases combine Zernike sag, rigid-body decenter, tilt, and dz, and an optional uniform temperature soak (dn/dT and expansion, section 2).

For each case the analysis reports the RMS spot, boresight shift, best-focus shift and RMS at best focus, RMS wavefront, and Strehl.

### 14.6 Thermal sweep (`thermal_sweep`)

At each soak temperature T the prescription's `thermal` block is set (T, reference t\_ref, mount expansion α\_m) and the design is rebuilt as in section 2.3: glasses with thermal data take the Schott dn/dT model and expand with their own α (radii, thicknesses, aspheres), air spaces grow with the mount. Two loads scale with ΔT = T − t\_ref:

- `mount_stress` per row: radial stress birefringence b = c·|ΔT| (nm/cm at the semi-diameter, r² profile), with c (nm/cm/K) from a mount model or a measurement;
- `gradient` per row: an edge-to-center temperature difference g·ΔT, turned into stress birefringence as in section 7.4.

Reported per temperature: EFL, BFL, best-focus shift from the nominal image plane (least squares over all fields) and its change from t\_ref, RMS spot at the fixed image plane and refocused, and with any stress (or `polarization`) the RMS and peak retardance and RMS wavefront over the first field's pupil. Summary: least-squares slopes d ln f/dT (ppm/K) and focus drift (µm/K), the largest focus change, the depth of focus ±λ/(2NA²) and `athermal` when the focus stays within it.

```latex
\frac{1}{f}\frac{df}{dT} = \alpha_g - \frac{dn/dT}{n-1}
```

Checks: TSW-1 the EFL slope of a thin N-BK7 singlet against this thin-lens formula (4.437 vs 4.419 ppm/K, the 0.4 % from thickness), TSW-2 the same lens in a mount whose α\_m equals that slope holding focus (0.0016 µm/K against −1.915 in aluminum), TSW-3 mount stress on a 5 mm window giving 360°·b·t/λ at the rim.

### 14.7 Laser ghost focus (`ghost_focus`)

The beam is a Gaussian of 1/e² radius w and quality M² with its waist `waist_z` before the first surface; the system is taken on axis (centered and refracting). The reduced complex beam parameter q̂ = q/n, 1/q = 1/R − iM²λ/(πnw²), is carried by reduced ABCD matrices: transfer \[\[1, d/n\], \[0, 1\]\], refraction \[\[1, 0\], \[−(n₂ − n₁)c, 1\]\], and an unfolded reflection \[\[1, 0\], \[2nc·s, 1\]\] with s = ±1 the direction of travel.

A ghost (i, j) runs to surface j, reflects, returns to i, reflects, and runs to the image. On each segment the waist is where Re q = 0, z\* = −n Re q̂, with w₀² = −M²λ/(π Im(1/q̂)); otherwise the smaller end. The smallest beam on the path gives the concentration C = (w\_in/w\_min)² and the ghost's peak fluence

```latex
F_{\text{ghost}} = R_i R_j\,\Big(\frac{w_{\text{in}}}{w_{\min}}\Big)^2 F_{\text{in}}, \qquad F_{\text{in}} = \frac{2E}{\pi w_{\text{in}}^2}
```

(irradiance 2P/(πw²) for CW). Reflectances are each row's coating at normal incidence, else uncoated Fresnel ((n₁ − n₂)/(n₁ + n₂))², or given; the image surface reflects only when given one. Transmission losses are neglected (conservative). Output per ghost: the waist, where it falls (segment, medium, distance to the nearest surface, inside glass), peak fluence and damage margin LIDT/F, ghosts sorted by relative peak fluence, with warnings for a margin below 2 and for a ghost focusing inside glass.

Checks: GF-1 a plano-convex N-BK7 lens (rear R = 10 mm, 8 mm thick): the rear ↔ front ghost's waist 5.000 mm from the rear face, w₀ = 2.248 µm, against physical q with 1/q′ = 1/q − 2/R; GF-2 its peak fluence and damage margin for a 10 mJ pulse.

### 14.8 Element designer (Elements tab)

The Elements tab turns each optical element into a solid of revolution. An element is a lens (a row whose material differs from the ambient medium, together with the next row) or a mirror (a mirror row plus a substrate). Its closed half-profile (r, z) runs from the axis (or a bore) along the front surface to its clear aperture, outward over the face outside it (flat annulus, or the surface continued), through an optional mounting step and the front chamfer, down the edge cylinder, through the back chamfer and step, and back along the rear surface. For mirrors the substrate sits on the side away from the incoming light, found from the layout, with a flat or contoured back.

Surface sags are evaluated analytically for standard, conic, and even-asphere surfaces. Freeform kinds use the meridional cut that the `layout` command returns, so the revolved part is an approximation. Mechanical features live in `rows[front].mech`, which holds only the keys the user changed. Defaults are: diameter = 2 · max clear aperture plus max(2 mm, 8 %), rounded up to 0.5 mm; chamfers 0.2/0.3/0.5 mm at 45° (D < 10, < 50, ≥ 50 mm); mirror thickness max(3, D/6). Being part of the state, the features are saved, undone, shared in links, and kept in project files.

**Derived quantities.** CT is the axial distance at the bore radius (or the axis). ET is measured between the outer face heights inside the chamfers. Volume uses Pappus over the closed polygon, V = (π/3) |Σ Δz (r₁² + r₁r₂ + r₂²)|, and mass is V × density (a built-in glass table, or the substrate's).

**Checks** flag:

- surfaces that cross, or meet before the edge (an error, so no solid is built);
- ET below max(1 mm, 4 % of D);
- D/t above 12 for lenses or 10 for mirrors;
- less than 0.5 mm between the clear aperture and the edge;
- a surface slope above 55° at the clear aperture;
- chamfers that had to be reduced to fit;
- bores under 1 mm.

**Rendering.** WebGL, with per-vertex normals that are smoothed only across faces with the same tag. *Glass* draws transparent back faces, then front faces, without writing depth, with Fresnel rim brightening and frosted ground faces. *Opaque* is solid Lambert-plus-specular shading, and *Wireframe* draws meridians. Overlays: feature edges (circles at profile corners and silhouettes), clear-aperture circles, a ground grid with its pitch, and an axis triad. The section view revolves 270° and caps both cut planes with an ear-clipped triangulation of the profile. Assembly mode places each part with the global frame of its front surface (X, Y from the layout's profile directions, Z = X × Y, axis sign from the thickness direction), draws the traced rays, and explodes parts along their own axes.

**Drawing and exports.** The drawing is a dimensioned full section (CT, ET, Ø, bore, chamfer callout, clear-aperture ticks) with a data table, and a measure tool that snaps to profile vertices. Exports: the element or all elements through the CAD exporter (§14.10), the profile as DXF (LINE entities on PROFILE and CENTER layers, X = z, Y = r), and the drawing as SVG.

### 14.9 Housing: barrel, spacers, sleeves, and retainer

The **Housing** button on the Elements tab builds the mechanical parts around the coaxial lenses, in a coordinate u along the axis of the first lens. A lens whose frame is tilted or decentered relative to that axis, or a mirror, is left out, with a note.

- **Loading direction.** Bores may not grow toward the closed end, so the bore at lens i is the largest lens radius from i to the closed end, plus the radial clearance. *Automatic* picks the end with fewer lenses narrower than their bore.
- **Centering sleeves.** A lens more than 0.25 mm narrower than its bore gets a centering sleeve. Below that, the app suggests a shim or an RTV bead.
- **Contact radius.** Each lens is touched at rc = min(CA + margin, R − chamfer − 0.1 mm). If there is no room, it is touched at the clear-aperture edge and the app warns.
- **Spacers.** A spacer's ends start at the contact radius of the lens on each side. They follow the glass, offset by 0.1 mm, wherever the glass bulges past the contact plane. These ends come from where each lens's closed (r, u) profile crosses each radius. If the two contact radii differ, the spacer bore is stepped halfway along.
- **Stop diaphragm.** An aperture-stop row in the air gap adds a 0.5 mm diaphragm lip, whose inner radius is the stop semi-diameter.
- **Bore steps.** The barrel steps 0.05 mm in front of the edge of the narrower lens.
- **Cemented pairs** (one lens's back row is the next one's front row) go in as one unit, with no spacer.
- **Closed and open ends.** The closed end has a shoulder lip that rests on the last lens at its contact radius. The open end has a retaining ring (a fine thread is suggested) resting on the first lens.

Parts are listed with their diameters, length, and mass (choice of six materials). Checks flag:

- spacers shorter than 0.3 mm;
- spacer walls under 0.4 mm;
- lenses that touch at the contact radius;
- lenses that overlap at the edge.

The drawing panel shows an assembly half-section with the overall length and Ø. Exports: a housing STL, the assembly SVG, and STEP of the lenses with the housing.

### 14.10 CAD export (File → Export CAD)

**STEP solids.**

Each element and housing part is written as a MANIFOLD\_SOLID\_BREP in an AP214 file: millimeters, global coordinates, and colors as styled items. One face is made per run of the half-profile: an edge belongs to the feature named at its end point.

- **Straight runs** become a PLANE (constant z), a CYLINDRICAL\_SURFACE (constant r) or a CONICAL\_SURFACE (semi-angle atan |Δr/Δz|, with the axis chosen so the radius grows along it).
- **Spherical optical surfaces** become exact SPHERICAL\_SURFACEs, centered on the axis at the vertex + R.
- **Aspheres, conics, and freeform cuts** become a SURFACE\_OF\_REVOLUTION of a clamped cubic B-spline through the sampled profile.

Faces meet at shared circular edges, one vertex each. Each loop's orientation is chosen so the face lies to the left of the edge, seen along the outward normal. same\_sense compares the surface's natural normal with the outward normal of the profile. Faces of revolution carry their profile curve as a seam edge, used once in each direction, with a vertex at the pole where they reach the axis.

The output was checked with Open CASCADE: every solid is valid, and each volume equals the Pappus volume of the profile (for example, a triplet lens at 684.20 mm³, and an aspheric singlet and two Cassegrain mirrors to the printed digits). The engine's own STEP (`cad_export` with `format: "step"`) writes the coaxial elements from their optical surfaces in the same way.

In the engine's own STEP writer an aspheric face is a SURFACE\_OF\_REVOLUTION bounded by its rim circle and by its profile curve as a seam edge (apex to rim, used once each way), which CAD kernels need to close the face.

**Flat-faced prisms** are built as convex polyhedra from their optical planes. Three cases qualify: flat faces joined by total internal reflection (a right-angle prism, a Fresnel rhomb), a pair of flat faces that meet inside the outline (each half of a beamsplitter cube), and a flat pair with a rectangular outline (a plate, a wedge). Each optical plane bounds the solid on its glass side: the side the axis arrives from, or for the first face the side it leaves into. The side walls are the convex hull of the two end faces for a reflection run (each end face its aperture rectangle, a round aperture its circumscribed square), and otherwise the outline of the face square to the axis, drawn along that axis. The corners are the intersections of every three planes that satisfy all the others; faces are ordered anticlockwise from outside, and the export stops unless every edge is used once in each direction. The same solid is written as exact PLANE faces in STEP and as triangles in the meshes. A `chamfers` entry adds one bevel plane per edge, on the bisector of the two face normals and cutting the given width on each face. The right-angle prism (20 mm legs) is 4000 mm³ and the rhomb 20·20·(2L₁ + D·cos(180° − 2θ)), exactly (validation CAD-7).

Every other element (tilted or decentered lenses, cylindrical lenses, freeforms, curved prisms) is written as a solid with B-spline or plane faces:

- **Faces.** Each optical surface is sampled on a net in the element's frame: over a rectangular aperture from 32 cells along the longer side, or 128 angles × 24 radii over a round one. A flat net becomes an exact PLANE (also when the face is tilted); a curved one becomes a bicubic B\_SPLINE\_SURFACE that interpolates the samples (uniform parameters u = i/(n − 1), averaged knots (j + 1)/(n − 1), a pivoted solve along each direction). The B-spline is then sampled at the center of every cell and compared with the true surface along the axis; while the largest departure exceeds 10 nm the net is doubled (to 128 cells, or 96 radii). The export reports it as `spline_fit` (the examples' freeform mirror, cylindrical lens, and grating faces are within 0.4 nm at the first net). A round face beyond its clear aperture continues as a ruled annulus to the edge.
- **Walls.** A rectangular outline gets four planar walls; a corner where the two faces meet shares one vertex, and a wall of zero height is dropped. A round outline gets a cylinder with a seam line.
- **Check.** Faces that cross inside the outline, or a coaxial lens whose faces meet before its edge, cannot make a solid, so the STEP export stops with an error; the mesh formats warn.

**Assembly.** The file is an AP214 assembly: one PRODUCT per element, named after its rows, with its solid in its own shape representation, placed in the top assembly by a NEXT\_ASSEMBLY\_USAGE\_OCCURRENCE at the identity (the solids are in global coordinates), and its glass as a MATERIAL\_DESIGNATION. Open CASCADE reads it as an assembly of named components.

**Volume.** A coaxial round element's volume is integrated from its profile, V = 2π∫ r·t(r) dr by Simpson's rule (256 intervals between each kink at the clear apertures): it matches the closed form to 1e-9 (validation CAD-8). Other elements use a fine mesh (1024 × 64), within 0.005 % of Open CASCADE's volume of the STEP solid for every example.

Checked with Open CASCADE, every solid the engine writes for the 46 examples is valid, with and without chamfers: the two halves of a 24 mm cube are 6912.000000 mm³ each, a 10×12 mm wedge 1200.000000 mm³, and a 20×16 mm cylindrical lens (R 40 mm, 5 mm thick) 1514.147184 mm³, the value of its analytic integral. The app writes coaxial lenses from their edge profile, as above, and asks the engine for the rest, passing the Elements tab's chamfer for prisms.

**Mesh formats.** STL (binary or text), 3MF, and OBJ come from one exporter in the engine, so the app, Python, and the CLI write the same files. Every part is a separate closed body: one `solid` block per body in STL, a named object in 3MF and OBJ. Each body is checked for its signed volume and wound outward.

- **Round elements** are revolved from the edge profile of the Elements tab (chamfers, bores, flats) when the app exports them, or built by the engine from the two surfaces: a polar grid on each face out to the clear aperture, a flat annulus to the edge, and a cylindrical wall.
- **Rectangular elements** (prisms, cubes) use a grid over the aperture rectangle on each face. The second face is found along the axis of the element's square face, so a 45° hypotenuse closes against its neighbor: the two halves of a 24 mm cube are 6912 mm³ each, half of 24³.
- **Extras:** the housing parts (revolved), the traced rays as 8-sided tubes (0.2 mm), a stop plate (an annulus from the stop semi-diameter outward) and a detector plate at the image surface.
- **Options:** mesh quality (segments and rings, or a chord tolerance), millimeters or inches, global coordinates, or each part in its own frame, and one file or a zip with a file per part. 3MF stores the unit in the file; the other formats are unitless.

**Zemax export** (File → Export Zemax) writes a sequential .zmx: the wavelengths and primary, the fields and entrance pupil from the ray source, and per surface the type (STANDARD, EVENASPH, FZERNSAG or SZERNSAG, XPOLYNOM, BINARY\_2, DGRATING), curvature, conic, terms, semi-diameter or a rectangular (SQAP) or elliptical (ELAP) aperture, stop, glass (catalog name with n_d and V_d, or a model glass) and coating name. Shapes a .zmx has no type for are fitted: a Q-con or an asphere with terms past r¹⁶ to EVENASPH (r⁴…r¹⁶, least squares over 48 radii), a cylinder, biconic, or freeform to XPOLYNOM (even monomials to degree 14 over a 25 × 25 grid); the largest deviation on a finer grid is in the warnings. A radial diffractive phase becomes BINARY\_2 (the same ρ²ⁱ series in radians) and a ruled grating DGRATING (lines per µm and order, turned by coordinate breaks when its lines do not run along x). The ambient medium is the object surface's glass; a global placement becomes a dummy surface and coordinate breaks; a total-internal-reflection fold is written as a mirror tagged `[TIR]` in its comment, which the importer turns back into an air-backed fold. The header lists the glass catalogs used (GCAT) and names the coating file (COFN). A tilt that later surfaces follow is a coordinate break before the surface; a tilt on its own is a break, the surface, and the inverse break; a fold mirror is break, mirror, break. Exporting an aspheric doublet with a fold mirror and a tilted plate and importing it again gives the same spot centroids and RMS radii at three fields. What a .zmx cannot hold (crystals, non-sequential rows, surface deformation, stress, scatter, depolarizers, thermal gradients, coating tapers, the design temperature) is listed in the warnings. Every coating used is written to a companion coating file, `<file>_coatings.dat`, in Zemax's COATING.DAT syntax: a `MATE` table of n and k (k negative for absorbing media) for each layer and substrate material over 0.35–1.8 µm, and a `COAT` block of layers in µm. Exported with the .zmx (as a zip in the app), it lets Zemax load the coatings themselves, not just their names; a metal mirror and a multilayer survive the round trip to 1e-9 in transmission with constant indices.

The importer reads `COAT` by name, first against the request's `coatings`, then against a coating file passed with the .zmx (`MATE` and `COAT` blocks; relative thicknesses are waves of optical thickness at the primary wavelength; ideal and table coatings are skipped with a warning). It returns the field and wavelength weights when they are unequal, for the optimizer, and warns that vignetting factors are not read (rays are clipped by the surfaces' apertures instead). It reads `MNUM` by keeping the base configuration. Exporting and importing the examples gives identical ray paths for all but the two calcite designs, whose crystals a sequential .zmx cannot hold (validation ZMX-5 checks seven designs: Q-con, cylinder, hybrid diffractive, metalens, off-axis mirror, a lens in water, and a Fresnel rhomb). The formats follow the OpticStudio manual; the files have been read back by Polartrace but not opened in OpticStudio itself.

**Release package** (File → Release package) collects into one zip: the design and its Python request, a prescription CSV, the .zmx, STEP solids (with the housing when it is on), a 3MF of every part, the coating file, an ISO 10110 drawing per element, the design report (optionally with tolerancing) and a README listing the files and any notes.

### 14.11 Working conditions

- **Units and number format** (File → Units). Lengths can be shown in mm or inches, with a decimal point or comma. Any field labeled “(mm, …)” becomes “(in, …)”, shows the value ÷ 25.4 and stores the typed value × 25.4. Tiles whose unit begins with mm are converted. So are the status bar, the surface list, the layout scale bar, and the element and assembly drawings. Designs are always stored in mm. Number fields accept either separator, and with a decimal comma CSV exports use semicolons.
- **Background runs.** Spots, ghost and stray-light searches, the analyses, tolerancing, and non-sequential Monte Carlo run in the Web Worker pool (§15.2). After 1.5 s the status bar shows the elapsed time and a **Stop** button (Ctrl+.). Stop terminates the busy workers, whose runs answer “Canceled”; fresh workers start with the next request.
- **Recent designs and drag-and-drop.** A design opened from a file or link, or one with edits, is kept (up to 12, in IndexedDB) when another design replaces it. Dropping a .ptdesign.json, .json, .zmx or shortcuts file on the page opens it.
- **Keyboard.** One registry of commands, each with up to two shortcuts: combos, two-key sequences (G then a letter), and keys that apply on one tab only. Only changes are stored. The editor detects conflicts within a scope, between global and tab keys, and with sequence prefixes. It refuses browser-reserved keys, and imports, exports, and prints the set.
- **Phones** (≤ 640 px) get a bottom bar of the four tab groups plus Search. Each opens a sheet of its tabs; dialogs fill the screen, and touch targets are at least 40 px on coarse pointers.
- **Accessibility.** There is a high-contrast theme, also applied by `prefers-contrast: more` when the theme follows the system. Motion can be reduced (system, reduce, allow). There is a skip link, and tabs have tabpanel roles. Chart canvases carry generated descriptions (axes, range, each series' extremes and where they occur), and maps carry their range. Dialogs trap and restore focus.

### 14.12 Glass map and equivalents (Materials tab)

The glass map reads every page of the embedded refractiveindex.info database that comes from a maker's optical-glass data sheet: SCHOTT, OHARA, HIKARI, CDGM, HOYA, SUMITA, and LZOS, about 1,660 glasses. For each it evaluates n at the g, F, d, and C lines (435.83, 486.13, 587.56 and 656.27 nm). From these it computes:

- nd;
- Vd = (nd − 1)/(nF − nC);
- PgF = (ng − nF)/(nF − nC).

The table is computed once (about a second) and kept in IndexedDB. PgF is plotted against the normal line PgF = 0.6438 − 0.001682 Vd, through K7 and F2, and ΔPgF is the distance from it. The design's glasses are evaluated with their own dispersion data.

**Equivalents** are ranked by d = √\[(Δnd/0.005)² + (ΔVd/1)² + (ΔPgF/0.004)²\], so a difference of 0.005 in nd counts the same as 1 in Vd or 0.004 in PgF. Using a glass on a surface adds it to the library as a database reference and is one undoable edit.

### 14.13 Footprints and vignetting (Analysis)

One `ray_table` request traces a square grid over the entrance pupil, with the source pattern `grid` and n × n rays per field and wavelength, recording positions at every surface. The analysis then:

- groups the hits by surface, in each surface's own frame;
- counts, per field, the rays whose status is `ok` at the end.

The footprint plot shows the hits colored by field, with the surface's semi-diameter as a solid circle, plus the clear aperture used by the layout (dashed) when it differs. The table gives per field: the fraction of the pupil that gets through, the footprint center and half-widths, the largest radius, and its share of the semi-diameter.

The curve shows that fraction, and the same fraction relative to the axis, against the field. This is geometric vignetting: the cos⁴ and pupil-distortion terms of relative illumination are not included.

### 14.14 ISO 10110 callouts and the cost model (Elements tab)

Three grades set defaults that any field can override:

|  | Commercial | Precision | High precision |
| --- | --- | --- | --- |
| Center thickness | ±0.1 mm | ±0.05 mm | ±0.025 mm |
| Diameter | +0/−0.1 mm | +0/−0.05 mm | +0/−0.025 mm |
| 3/ power (irregularity), fringes at 546 nm | 5 (1) | 3 (0.5) | 1 (0.25) |
| 4/ wedge | 3′ | 1′ | 0.5′ |
| 5/ surface imperfections | 5/5×0.25 | 5/3×0.16 | 5/2×0.1 |
| 0/ stress birefringence (nm/cm) | 0/20 | 0/10 | 0/6 |
| 1/ bubbles | 1/3×0.25 | 1/2×0.16 | 1/1×0.1 |
| 2/ inhomogeneity and striae | 2/1;3 | 2/2;2 | 2/3;1 |

The callouts are written into the drawing's data table and its SVG.

The cost model (2026 USD) is a rough guide for comparing options, labeled as such in the app. It adds up these items per part:

- **Blank:** a disc 1.5 mm larger in radius and 2 mm thicker than the part, priced by glass family per kg, × 1.6 for cutting waste.
- **Surfacing:** 18 × (1 + (D/25 mm)^1.3) per surface, × the grade factor (1, 1.9 or 3.6), × 0.8 for a flat, and × 8 for an asphere.
- **Centering and edging:** 12 × (1 + D/50), × the grade factor (1, 1.5 or 2.2).
- **Coating:** 10 × (1 + D/50) per coated face.
- **Set-up and tooling:** 400 per lot, plus 150 per spherical surface, 60 per flat, and 1,500 per asphere, divided over the quantity.

## 15. Numerical robustness, parallel execution, and determinism

### 15.1 Guards and clamps

- **Roots and denominators:**
  - Square roots of quantities that should be non-negative are clamped at 0: cosθ\_t at the critical angle and √(1 − L² − M²) at grazing.
  - Quadratic intersections use the cancellation-free form t = c/q, q = −½(b + sgn(b)√Δ).
  - A ray tangent to a surface gets a finite flux factor and the status `missed`, never NaN.
- **Dispersion out of range:** a formula evaluated outside its tabulated range gives a warning and the end-point extrapolation. It never returns NaN silently.
- **Degenerate eigenproblems:**
  - Uniaxial layers near the optic axis and isotropic limits of the 4 × 4 method use the near-degenerate root handling of section 6.
  - RCWA guards the Rayleigh anomalies.
- **Iterations:** every iteration (Newton surface intersection, stop aiming, POP entrance points, LM) has a fixed cap and reports when it fails to converge.
- **Rigid-motion invariance:** results are unchanged when the whole system is translated or rotated. This is checked in ROB-1…12, along with energy conservation and continuity through critical, Brewster, and grazing angles.

### 15.2 The parallel module and the auto rule

Every loop over independent items (rays, fields, wavelengths, Monte Carlo trials, stock candidates, scan points) goes through one map function. Results are always returned in item order, so a parallel run is bit-identical to a serial one; PAR-1 and PAR-2 check this. The modes are:

- `off`: always serial;
- `on`: parallel whenever there are at least two items and two threads;
- `auto` (the default): decides per loop, as follows.

In `auto` mode, the first item runs serially and is timed (t₁). With p threads and a start-up cost c\_p measured once per process, the rule is:

```latex
T_s = n\,t_1,\qquad T_p = \frac{n\,t_1}{p} + c_p,\qquad \text{parallel} \iff T_p \le 0.8\,T_s \;\text{ and }\; T_s - T_p \ge 0.2\ \text{ms}
```

A loop already running on a worker thread stays serial, because the outer loop owns the threads. Every decision is recorded and summarized in the response.

**Web app (Web Workers):** a request's size in cost units u comes from the engine's `costUnits`. Each command has a per-device learned ms-per-unit rate μ (with laptop defaults), so T\_s = uμ. Splitting over k workers, c of them cold, is predicted to take

```latex
T_k = \frac{T_s}{k} + 15k + \frac{250\,\min(c,k)}{k}\ \text{ms}
```

The best k is used when T\_k < 0.8T\_s and T\_s − T\_k > 150 ms. The partial results are merged exactly: sums of FocusSums, detector bins, and power ledgers, and concatenated trial lists.

### 15.3 Per-item random streams

Random numbers come from mulberry32 (32-bit state, the same u32 arithmetic in Rust and JavaScript). Item k of a run with seed S draws from its own stream, seeded by a splitmix-style hash:

```latex
z \leftarrow S + k\cdot\mathtt{0x9E3779B9};\quad z \leftarrow (z\oplus z{\gg}16)\cdot\mathtt{0x85EBCA6B};\quad z \leftarrow (z\oplus z{\gg}13)\cdot\mathtt{0xC2B2AE35};\quad \mathrm{seed}_k = z\oplus z{\gg}16 \pmod{2^{32}}
```

The same seed therefore gives the same Monte Carlo result whatever the thread count, the scheduling, the split between workers, or the engine.

### 15.4 Extended precision and the GPU batch tracer

`trace_batch` traces many rays through plane, conic, even-asphere, biconic, XY-polynomial, Zernike, and Q-con surfaces (geometry, refraction, reflection, apertures, and optical path, and on request the polarization through isotropic coatings). The tracer is written once over an arithmetic type and runs in five precisions:

| Precision | Representation | Unit roundoff u | Exponent range |
|---|---|---|---|
| `f32` | one f32 | 2⁻²⁴ ≈ 6·10⁻⁸ | f32 |
| `df64` | unevaluated sum of 2 f32 | 2⁻⁴⁸ ≈ 4·10⁻¹⁵ | f32 |
| `f64` | one f64 | 2⁻⁵³ ≈ 1.1·10⁻¹⁶ | f64 |
| `qf128` | unevaluated sum of 4 f32 | 2⁻⁹⁶ ≈ 1.3·10⁻²⁹ | f32 |
| `dd` | unevaluated sum of 2 f64 | 2⁻¹⁰⁶ ≈ 1.2·10⁻³² | f64 |

The multi-word types follow Hida, Li, and Bailey's quad-double library [24], with Dekker's products [25] and Thall's double-float [26]. They are built on error-free transformations: two-sum gives s = fl(a + b) and the exact error e with a + b = s + e; Dekker's product (Veltkamp split with the constant 2¹² + 1 for f32, 2²⁷ + 1 for f64) gives p = fl(ab) and e with ab = p + e exactly. Double-word addition and multiplication combine these and renormalize. The quad-float renormalizes five terms into four words: a bottom-up pass of quick-two-sums, as in [24], then a top-down pass of two-sums. The library's second pass instead branches on zero words; the two-sums are exact whatever the sizes of their operands, so the result needs no branches, which on a GPU matters more than the extra operations (every branch is copied wherever the arithmetic is inlined). Over 200 000 random operations, including near-canceling sums and chains whose inputs carry all four words, both versions give the same worst errors against dd: 1.4·10⁻²⁶ relative for one operation and 3.5·10⁻²⁵ for a chain of six, the bound of the quad-double "sloppy" addition under cancellation. Division is long division by the leading word; the square root takes Newton steps from the f32 root. Inputs (positions, curvatures, indices at the wavelength) are computed in f64 and split exactly into words. The intersection with a plane or a conic is solved in closed form (for a conic, the quadratic's roots without cancellation, and the one on the vertex sheet); an asphere's is a Newton iteration from the conic crossing, in the working precision, stopped when |Δt| ≤ 256u(1 + |t|).

Positions agree with the dd reference to about 10³u of the system's scale: on a Cooke triplet, 1.7·10⁻⁵ mm (f32), 9·10⁻¹³ mm (df64), 3·10⁻¹⁴ mm (f64) and 2·10⁻²⁷ mm (qf128). The aperture edges have the full tracer's relative tolerance of 10⁻⁹, widened to 256u where the precision cannot place a ray that finely (f32: 1.5·10⁻⁵). A ray aimed exactly at the stop edge, as the optimizer's pupil grid does, is then not decided by rounding; a ray within 1.5·10⁻⁵ outside an edge passes in f32. The f32-based types keep the f32 exponent range: a quantity below about 10⁻³⁸ loses its low words, which matters for none of the geometric quantities traced here.

**Freeform surfaces.** A biconic is solved by Newton from the vertex plane, an XY-polynomial and a Q-con surface from the conic crossing (or the vertex plane), as in the full tracer. A polynomial's powers of x and y are built by repeated products up to its highest power (at most 20) and its terms summed in order. A Zernike surface is expanded once, on the host, into the same polynomial form: R_n^m(ρ)/ρ^m is a polynomial in u² + v², and ρ^m cos mθ and ρ^m sin mθ are the real and imaginary parts of (u + iv)^m, all with integer coefficients, which are combined exactly in 128-bit integers and only then scaled by the normalization and the powers of 1/norm in double-double (orders up to 20). A Q-con surface is summed by the Jacobi three-term recurrence in the working precision; its slope uses dz/d(r²) = (2u²S + u⁴S′)/norm², which needs no division by r at the vertex. Through a doublet whose last surface is each of these shapes, the positions agree with the full tracer to 10⁻¹⁰ mm and with dd to 1.5·10⁻⁵ mm (f32), 7·10⁻¹³ mm (df64) and 10⁻²⁷ mm (qf128), on the CPU and the GPU. The monomial form of a high-order Zernike sum cancels, so f32 loses about the ratio of the monomial coefficients to the Zernike ones; the other precisions are not affected in practice.

**Deformations.** A Zernike deformation is expanded into monomials as a Zernike surface is, and added term by term (as double-doubles) to the shape's own: a plane or conic base becomes a conic plus the deformation's polynomial, a polynomial or Zernike surface keeps its conic base and gains the terms, and an even asphere's aₘr^(2m+4) is first written as monomials, r^(2n) = Σₖ C(n, k) x^(2k) y^(2n−2k) with each a·C held exactly. The deformed surface is then traced as a polynomial surface. The full tracer solves the same sum by Newton from the base intersection, and the two agree to 10⁻⁹ mm; biconic and Q-con surfaces with a deformation need the full tracer.

**Meshes.** A mesh surface is intersected by Möller–Trumbore in the working precision over the full tracer's bounding-volume hierarchy, walked in the same order (on the GPU with a fixed 64-entry stack). The boxes only cull: they are tested in f64 (f32 on the GPU) and widened by 10⁻⁴ of their size, so no hit the triangle test accepts is lost. The barycentric bounds and the comparison of distances keep the full tracer's 10⁻¹² tolerance, widened to 256u where the precision cannot do that well (f32: 1.5·10⁻⁵), and are evaluated on differences formed in the working precision (u − 1, t − t_best), because the GPU's quick comparisons see only the leading f32 word. When a ray meets a shared edge or vertex, the triangle first in the original list wins, as in the full tracer. In f32 that tolerance means a ray within about 1.5·10⁻⁵ (relative) of a facet edge can take the neighboring facet's normal; on a faceted lens of 1,800 triangles, 100k rays, one such ray lands 0.5 mm from the dd result, while df64 and above agree to 10⁻¹² mm. On a faceted lens and a faceted fold mirror, with rays on the facets' edges and vertices, positions and polarization agree with the full tracer to 10⁻⁹, and the GPU gives the CPU's deviations from dd at every precision.

**Ruled gratings.** A grating row is traced in its configured order m, by the vector grating equation of the full tracer: the grating vector's direction t (local x turned by the grating angle) is projected into the tangent plane, t_p = t − η(t·η), giving the in-plane axes g_x = t_p/|t_p| and g_y = η × g_x. The tangential wave-vector components k_x = n k·g_x + mλ|t_p|/Λ and k_y = n k·g_y are kept and k_z = √(n′² − k_x² − k_y²) is taken on the transmitted side (n′ = n for a reflection grating, which sends the ray back along −η). A ray whose order does not propagate (k_z² ≤ 0) stops as `evanescent`. The optical path gains m(λ/Λ)(x cos a + y sin a) at the local hit point, the ruling's phase. With the polarization, an ideal-model grating passes the field across the grooves with t_pass and along them with t_block, both over √(k_z′/k_z) so that the flux factor k_z′/k_z carries the change of beam cross-section: in the frame of ŵ, the groove direction made perpendicular to each ray, and p̂ = k̂ × ŵ, its PRT matrix is t_pass·p̂′p̂ᵀ + t_block·ŵ′ŵᵀ + k̂′k̂ᵀ, the matrix the full tracer builds from its bases (it needs no basis on the exit side). The RCWA model's coupled-wave solution, diffractive phase surfaces, and a grating next to an absorbing medium (where the full tracer's k_z is complex) need the full tracer. Through a transmission grating in front of a lens and through a tilted concave reflection grating, positions agree with the full tracer to 10⁻⁹ mm, and with dd at the bounds above for every precision on the CPU and the GPU.

**Gradient-index media.** A medium with a `grin` profile is crossed by the full tracer's integrator (section 7.5), run in the working precision with the same order of operations: fixed Sharma–Kumar–Ghatak steps of Δt = step/n₀ in the medium's own frame, the step that crosses the next surface shortened by 60 bisections, the optical path by Simpson's rule on each chord, and the index where the ray enters taken at its intercept. With `polarization`, the field is carried by parallel transport, the product of the smallest rotations between successive directions. On a quarter-pitch rod and a curved lens with axial and radial gradients, positions and polarization matrices agree with the full tracer to 10⁻⁹, and with the dd reference to about 10⁻⁶ (f32), 10⁻¹³ (df64) and 10⁻²⁸ (qf128), on the CPU and the GPU alike.

**Polarization.** With `polarization`, each ray also carries its polarization ray-tracing matrix P, the geometric transform Q, and the flux factor (section 5), accumulated hit by hit as in the full tracer. Each coating is solved in the working precision by the characteristic-matrix method of section 6: complex arithmetic over the type, both polarizations through one pass over the layers (their phase thicknesses are the same). The layer phases need sine, cosine, and the exponential in the working precision. They are written out rather than taken from a library, because a GPU's built-in `sin` is only specified to about 2⁻¹¹: the argument is reduced by kπ/2 (sine and cosine) or m ln 2 (exponential), with π/2 and ln 2 held as double-doubles, and the Taylor series is summed until a term falls below 10⁻²u. Against mpmath they reach 64u (f64 uses its library functions). A tapered coating scales every layer's thickness by |cos θ|^p (1 + a₂ sin²θ + a₄ sin⁴θ) at the local normal; the power is exp(p ln|cos θ|), with the logarithm started from the f64 one (on the GPU, the f32 one) and refined by two Halley steps y ← y + 2(x − eʸ)/(x + eʸ), each of which triples the correct bits. Anisotropic coatings and stress birefringence need the full tracer, and a request with them is refused. Through an AR-coated triplet the transmission, diattenuation, and retardance of every ray agree with the full tracer to 10⁻¹¹; through coated lenses, absorbing glass, and a metal mirror the PRT matrices agree with dd to 7·10⁻⁷ (f32), 4·10⁻¹⁴ (df64), 1.4·10⁻¹⁵ (f64) and 10⁻²⁸ (qf128), on the CPU and the GPU alike.

**GPU backend.** The same tracer is a WGSL compute kernel, run through wgpu on Vulkan, Metal, or Direct3D 12, in f32, df64, and qf128 (a per-precision prelude supplies the arithmetic; GPUs run f64 slowly or not at all). Error-free transformations are only exact if the compiler neither fuses a·b + c into one rounding nor reorders or factors the operations. On Vulkan the kernel is compiled to SPIR-V and every floating-point instruction is decorated `NoContraction`, which forbids both; `gpu_info` reports this as `exact: true`. On the other backends the kernel only passes its constants through a uniform the compiler cannot see, which stops most rewriting but is not a guarantee. Use `check: true` there: it compares every ray with the CPU dd reference. The polarization is a separate kernel, compiled only when asked for, so geometric traces keep the smaller one. Each value takes the words of its precision in the ray buffers (one in f32, two in df64, four in qf128). The buffers are kept between launches. All the outputs come back through one staging buffer. Packing the rays runs across the CPU's threads, and so does the read-back: a block of rays at a time is copied out of the mapping in one piece (a driver may map it uncached, where reading value by value is slow), and the records of a few rays at a time are built from its words and handed straight to the caller, which keeps only what it needs. Aiming keeps where each ray ends; the optimizer and tolerancing keep the landing point on the image surface and the polarization figures; `trace_batch` keeps each ray's fate, its spot coordinates, its figures, and its deviations from the check's reference (traced first), and the whole record only when the rays are listed. No full double-double record of every ray is stored (about 800 bytes a ray with the polarization). The CPU batch tracer hands over its rays the same way. A GPU `trace_batch` and `optimize` report `gpu_timing`, the milliseconds spent packing, uploading, in the kernel, reading back (`download`), building the records (`unpack`) and in the caller's work on them (`visit`: in `trace_batch` the polarization figures and the check's comparisons; the read-back loop's time is shared between the two by the work each did). `trace_batch`'s `ms` covers the whole trace, from the rays to these per-ray results. Loops the compiler could unroll (the asphere's Newton iteration, the series, the 3×3 products) take their bound through the same uniform, which keeps one copy of each body: the multi-word arithmetic makes each copy large.

**Large traces.** A request's rays are not held as a list. The pupil pattern is counted without being expanded (in a grid, the samples of a row that lie inside the pupil circle are consecutive columns, because x² is rounded monotonically in |x|; their ends are found by bisection with the test the list uses), and the rays of one chunk are generated, traced, and reduced before the next chunk is made, field by field, then wavelength, then sample, in the order of the list. A chunk is as many rays as the memory budget holds: half of the free memory measured when the request starts (within a container's limit), or `memory_limit_mb`; at most 2²⁰ rays on the CPU and what one launch takes on the GPU (2²² rays, or the device's largest buffer divided by the 28 bytes of a traced f32 ray). If the budget holds fewer than 256 rays the request is refused. A trace that fits one chunk takes exactly the rays and the sums it took before. Beyond one chunk, the summary is accumulated instead of computed from stored landing points, and rays aimed at the stop are aimed chunk by chunk: each chunk fits its own start map (section 4.4), so a ray lands within the aim's 10⁻¹⁰ mm of where aiming all targets together puts it, not on the same bits. Listed rays cost about 1–2.5 kB each as JSON; when the list exceeds the budget, or with `output: "file"`, the rays are written as fixed-length binary records to a `.ptrays` file (its layout is in [Large traces](large-traces.md)) and the response names the file and the reason. The request's bound is 10¹¹ rays, and `time_limit_s` ends a run after the chunk that passes it, with the sums so far.

**Several rays at once on the CPU.** The geometric trace (no polarization) of systems without gratings, gradient index or meshes runs eight rays at a time: each operation of `trace_one` is applied to the eight rays in turn before the next, so the processor overlaps eight independent chains of arithmetic instead of waiting on one. Planes and conics are intersected in the same way; an asphere's (or another iterated shape's) crossing takes a different number of Newton steps for each ray, so it is found ray by ray by `trace_one`'s own routine, and the rest of the surface (aperture, normal, refraction) is again done for all eight. Every ray goes through the same operations in the same order as it would alone (Rust never fuses a multiply and an add), so the records are bit for bit those of one ray at a time, in every precision (a test traces planes, conics, aspheres, dense glass, a tilted decentered mirror, an absorbing annulus, and rays that miss or are vignetted, both ways). A ray that stops is held where it stopped while the others go on. On a Cooke triplet this makes the f64 and f32 traces about 2.7 times faster in plaid mode, and 1.6 to 1.7 times with two aspheric surfaces; dd gains 1.2 times and qf128, whose operations are long enough already, nothing. Other systems, and every polarized trace, go one ray at a time as before.

**Plaid mode.** With `mode: "plaid"` the batch tracer keeps nothing per ray: the geometric kernel runs, and each ray goes straight into its group's sums, one group per field and wavelength: five fate counts and Σ1, Σx, Σy, Σx², Σy² of the landing points. From these the centroid is Σx/n and the RMS spot √((Σx² + Σy²)/n − x̄² − ȳ²). The second expression cancels: for a spot of radius ρ at field height h its terms agree to (ρ/h)², ten digits for 10 µm at 100 mm, and 10⁹ additions in f64 would already have lost six. The sums are therefore double-doubles (section 15.4's dd type, 106 bits), which leaves the RMS correct to f64's precision for any spot larger than 10⁻¹⁴ of its field height. On the CPU a chunk is traced in blocks of 4096 rays across the threads, each block summed on its thread and the blocks added in order, so the result does not depend on the number of threads. The blocks of all the chunk's fields and wavelengths share one parallel loop; when there are fewer blocks than four per thread, the rays of a geometric trace are traced in runs of 256 across the threads and then summed block by block, which gives the same sums. On the GPU a second compute pass follows the trace kernel in the same submission: one invocation per block of 256 rays reads the traced positions and fates from the kernel's output buffers and writes 24 words, the fate counts, the block's first landing point (x₀, y₀) and Σ(x − x₀), Σ(y − y₀), Σ(x − x₀)², Σ(y − y₀)² as double-floats built from two-sum and two-product (exact on Vulkan, where every operation is `NoContraction`). The differences are spot-sized, so 48 bits resolve them to 10⁻¹⁴ of the spot, whatever the field height. The host reads back those 96 bytes per block (0.4 bytes a ray, against 36 for the traced f32 ray) and adds them in double-double: Σx = n x₀ + Σ(x − x₀), Σx² = n x₀² + 2x₀ Σ(x − x₀) + Σ(x − x₀)². It adds runs of 1024 blocks on its threads and then the runs in order, so the result does not depend on the number of threads. The launches overlap: a chunk's commands are submitted with a request to map its read-back buffer, and only then does the host wait for the previous chunk's submission and add up its sums, while the device traces the new one. Two read-back buffers alternate, and every other buffer is shared, since the device runs the submissions in order. The optional image grid counts the rays that got through per cell of the image surface's x, y. On the CPU the cell is ⌊(x − x_min)/Δ⌋ in f64. On the GPU the reduce pass computes it in f32 and adds to the cell with an atomic increment; the grid stays on the device and is read once at the end (or before 2³² rays could overflow a cell). A ray within f32 rounding of a cell edge can therefore be counted in the neighboring cell on the GPU. Without given extents the grid is placed from pilot rays: up to 33 × 33 samples per field and wavelength, traced on the CPU in f64. The plaid summary equals the per-ray summary on the same rays to 10⁻¹¹ relative in all five precisions, and the GPU's to the CPU's at the same bound in df64 and qf128 (tests). The response gives the milliseconds and the rays per second of each phase: generating the rays, aiming, and on the GPU packing, upload, kernel (generate, trace, and reduce passes), download, and the host's sums. On the GPU the rays of a pupil grid that is not aimed at the stop are made on the device (`generate`, on by default there). A grid ray is a column i and a row j, and both launches are separable in them: a collimated beam along d̂ starting `back` before z = 0 has r = (xᵢ − d̂ₓ·back, yⱼ − d̂ᵧ·back, −d̂_z·back) and k = d̂, and a point source at p has r = p and k ∝ (xᵢ − pₓ, yⱼ − pᵧ, −p_z). The host computes one value per column and one per row of the chunk in f64, exactly as its own launch would, converts them to the kernel's words, and uploads the two tables (at most 10⁵ values) with, per row of the chunk, the index one past its last ray and the column of its first; the grid's rows inside the pupil circle are runs of consecutive columns, found by bisection when the trace starts. A compute pass before the trace kernel finds each ray's row by binary search and writes its six values into the kernel's ray buffer. For the collimated beam that is a copy, so the rays are the host's bit for bit; for the point source the pass normalizes k with the kernel's own square root and division, within one unit of the working precision of the host's correctly rounded direction (tests compare both with host generation in f32, df64, and qf128). Nothing per ray is then generated, packed, or uploaded by the host, and the request runs at the kernel's rate. A grid aimed at the stop is aimed on the device as well. Aiming inverts the map from a launch point (x, y) on z = 0 to where its ray meets the stop, f(x, y), for each stop target t (section 4.4 gives the host’s Newton iteration, to 10⁻¹⁰ mm). That inverse is smooth over the pupil, so the host aims about 450 seed targets per field and wavelength (a 23 × 23 grid in the unit disc and 32 points on its rim, scaled to the stop's half-extents), and fits a polynomial P(t) of total degree up to 10 to their launch points by least squares, as the warm start of the host's own aim does. It measures the fit on 64 further targets spread over the disc: with residual ε and half-extent s, the derivative of P is taken to be off by 100 ε/s (a polynomial's derivative is that much worse at the rim), which is the factor ρ by which one step shrinks the miss. The device then runs, for every ray, the fixed-matrix iteration x ← x + P′(t)·(t − f(x)) from x₀ = P(t). One pass of the aim kernel (`aim.wgsl`) evaluates P and P′ in f32, which only starts the iteration, and writes the trial ray into the trace kernel's ray buffer; the trace kernel runs on the system cut at the stop with its apertures removed; the next aim pass reads where the trial met the stop, in the stop's frame and in the kernel's arithmetic, accepts the trial if it came closer than the best so far, and writes the next one. The last pass writes the ray that is traced in full. The number of steps is the smallest k with max(ε, 10⁻⁷ s)·ρᵏ below the goal, plus one: at least two in f32, where the goal is what f32 resolves (6·10⁻⁸ s), and at least three in df64 and qf128, where it is the host's 10⁻¹² mm. A Cooke triplet's map fits to 10⁻⁸ mm, and the device's summary then equals the host-aimed one to 10⁻⁷ mm in f32 and 10⁻¹⁴ mm in df64 (tests, for a collimated beam and a point source, in all three precisions). A ray whose trial fails to reach the stop, or stops gaining, keeps its best point. A field whose seeds cannot all be aimed, or with ρ above 0.05, is aimed by the host chunk by chunk as before. The aiming state is 8 + 2W words a ray on the device (W words per value) and never leaves it.

**Polarized plaid mode.** With `polarization` as well, the kernel carries each ray's cumulative PRT matrix P and geometric transform Q (section 15.4's polarization kernel) and turns them into three numbers before the ray is forgotten, in the working precision. With J the 2 × 2 Jones matrix from the first hit's (s, p) to the last hit's and H = J†J, the transmission of unpolarized light is ½ tr H times the flux factor and the diattenuation D = √((H₀₀ − H₁₁)² + 4|H₀₁|²) / tr H. The retardance leaves out the geometric rotation: M = QᵀP in the first hit's basis has the polar form V·(positive), and V times a square root of the conjugate phase of det M is in SU(2). With w the conjugate of √(det M), a = wM₀₀ + (wM₁₁)\* and b = wM₀₁ − (wM₁₀)\*, the retardance is δ = 2 atan2(√(Im²a + |b|²), |Re a|), which needs no normalization and no arccosine near 1. M is first scaled by a power of two, which is exact, so a dim ray's determinant stays inside f32's range. The device's atan2 is only the first guess; two rounds of θ ← θ + (y cos θ − x sin θ)/(x cos θ + y sin θ) bring it to the working precision. Behind a perfect polarizer (1 − D < 10⁻⁹) the retardance is undefined and the ray is left out of its mean. The sums are ΣT, ΣD and Σδ² for each group, in double-double on the host and double-float over blocks of 256 rays on the device. The image map also adds up each cell's transmission in whole units of 2⁻²⁴ (at most 3·10⁻⁸ off a ray), 64 bits wide (two 32-bit words with a carry on the device), so the sum does not depend on the order of the threads. The figures equal those of the per-ray records to 10⁻¹² at every precision on the CPU.

**In the browser (f32 only).** The workbench's Script and Notebook panels can run a `trace_batch` request on the GPU through WebGPU: `await pt.gpu.traceBatch(request, { cpu: true })`, and the Fast trace tab runs plaid requests the same way. The JavaScript engine's own `trace_batch` stays on the CPU. The kernel is the native backend's WGSL, the f32 prelude with the shared code, joined as the native backend joins it (a test compares the text). A small driver (`web/gpu.js`) packs the JavaScript engine's batch systems and rays into the same buffers as the native backend (a test compares every word on the conformance requests), runs the kernel in chunks that fit the adapter's largest storage buffer, and reads the records back. The engine then builds the usual answer from them. A summary without `check` is built straight from the read-back arrays, summed in the same order, so no record is made per ray: on a fast GPU building those records took ten times as long as the kernel. It adds the adapter, the milliseconds of each phase (pack, upload, kernel with a timestamp-query figure where the adapter has one, download, unpack, and the per-ray polarization figures, which are not counted in `ms`, as on the CPU), and, with `cpu: true`, the same rays traced on the CPU in f32 for comparison. With `check: true` it lists each ray whose fate differs from the dd reference, and says whether the ray grazes an aperture edge: whether its fate in dd changes when every aperture is made 10⁻⁴ larger or smaller. df64 and qf128 are not offered. Their error-free sums and products need every operation rounded as written, and WebGPU accepts only WGSL. WGSL has no `NoContraction` and no `precise`, so the browser's compiler and the driver below it may fuse a·b + c or reorder a sum. The low words would then be lost without any error. `pt.gpu.probe()` measures two-sum and two-product on the device and reports whether they came out exact. It only reports: one exact run does not guarantee the next driver or the next kernel. The kernels build NaN and infinity at run time, because the browser's compiler evaluates a constant bitcast and refuses a NaN or infinite result. On the conformance requests the browser's f32 results are as far from dd as the native f32 ones (Cooke triplet 1.3·10⁻⁵ mm, PRT 10⁻⁶), with no fate differences. Plaid mode runs in the browser with the native backend's reduce, generate, and aim passes (the same WGSL at one word per value, compared as text by the same test): the driver takes the plan from the JavaScript engine (`PTEngineJS.batch.plaid`: the batch systems, the image grid, and for a pupil grid the column and row tables and the aim maps, computed as the Rust engine computes them), launches chunk after chunk with the read-back of one overlapping the trace of the next, and adds the blocks of a launch in f64 about the launch's first reference point before they enter the double-double moments. The double-float sums of the reduce pass rest on two-sum and two-product; where a driver fuses them (`pt.gpu.probe()` reports it) a block's sum of squares falls back to f32 accuracy over its 256 rays, about 10⁻⁵ of the spot size. `node web/gpu_browser.mjs` compares the browser's plaid summaries with the JavaScript engine's f64 ones (10⁻³ mm, the f32 bound), device rays with host rays, and chunked with unchunked runs.

**In the optimizer.** With `backend` or `precision`, `optimize` (and `global_optimize`, and the compensators of `tolerance`) traces its merit with the batch tracer. Without either, it does so by default on the CPU in f64 when it can. The start is evaluated by both tracers, and the batch tracer is used only if every residual and every diagnostic (RMS spot, EFL, track, failed and traced rays, polarization figures, custom operands and their notes) agrees with the full tracer's to 10⁻⁸ relative. Otherwise, for example on a surface or coating the batch tracer cannot trace, the full tracer is used. `backend: "full"` forces the full tracer, and the output's `backend` says which ran. On the Cooke triplet benchmark (8 variables, 32 × 32 rays per field, 15 iterations) this took the optimizer from 1.33 s to 0.52 s, with the same merit to 10 digits. The residuals are those of section 13; the landing point on the image surface is taken relative to the image vertex before it is rounded to f64, so the low words of a dd or qf128 position count. Each Jacobian evaluates all its points (one per variable, two with central differences, times the configurations) in one call: on the GPU, one launch for every perturbed system and every ray, each ray looking up its system's table. The finite-difference step is max(10⁻⁶, √u) in the scaled variables, so the step stays above the rounding noise (f32: 2.4·10⁻⁴). On a Cooke triplet the optimizer reaches the full tracer's merit to 10 digits in f64, dd, and qf128, to 7 in df64; f32 ends a few percent higher. Polarization operands (retardance, diattenuation, leak, transmission, state error) are traced with the polarization as above; the starting merit of an AR-coated triplet with all of them agrees with the full tracer to 10⁻¹³ (f64) and 10⁻¹¹ (df64). Such a merit is flat, so runs drift apart by about 10³ per iteration from one rounding.

**In tolerancing.** With `backend` or `precision`, `tolerance` evaluates its figures with the batch tracer as well: the compensated nominal, both signs of every perturbation, and every Monte Carlo trial are built first (the compensators re-optimized as above), then all of them, every field and wavelength, are traced in one call, on the GPU in one launch. The landing points are taken relative to the image vertex before rounding, as in the optimizer. On a triplet with AR coatings the nominal value, every sensitivity, and every trial agree with the full tracer to 10⁻⁹ relative in f64 and qf128.

**Huygens PSF.** `huygens_psf` uses the Jones pupil's rays without its reference sphere. A sample with end point r, direction k, optical path W and Jones matrix J (flux included) contributes E(x) = [x̂′ ŷ′]·J·e·exp(i2π/λ·[W − W\_chief + n′k·(x − r)]) at the image point x, and the vectors are summed, longitudinal part included. The plane is the image surface's, with its tilt, moved by `defocus` along its normal; the grid is free. Samples weigh alike, as in `psf_matrix`. The intensity is divided by (Σ|E|)², the peak of waves all in phase and parallel; unpolarized light is the mean of two orthogonal states. Since a wave's phase is linear in x, it factors into one step along each axis, so the cost is (pupil samples) × (image points) additions with no trigonometry inside. The pupil grid repeats the pattern at λ/(n′Δα), Δα being the direction-cosine step between samples, and a warning says when the image grid passes half of that. Validation HUY-1 to HUY-3 compares an f/10 paraboloid with the Airy pattern and its defocus.

**In the pupil commands.** With `backend` or `precision`, every command built on the Jones pupil (`jones_pupil`, `psf_matrix`, `pupil_fit`, `mtf`, `image_sim`, `pupil_decompose`, `field_map`, `nodal_aberrations`, `pulse`, `partial_coherence`) traces the chief ray, the perturbed chief ray that places the exit pupil and every pupil sample through the batch tracer in one call (aimed at the stop in one lockstep solve, on the GPU in df64 with `backend: "gpu"`). Each sample's Jones matrix is built from its cumulative PRT matrix and flux factor as in the full tracer. Its OPD is taken from the optical paths as high and low parts: the large common part of sample and chief ray cancels exactly before the low parts are added, so the OPD keeps the working precision instead of f64's. On a triplet's off-axis pupil, f64 reproduces the full tracer exactly; qf128 and dd agree with each other to below 10⁻¹⁵ waves and differ from f64 by 6·10⁻¹¹ waves, the f64 tracer's own error; df64 is within 1.2·10⁻⁹ waves and f32 within 0.03 waves. Depolarizers need the full tracer, since their component chains follow each traced path.

## 16. Verification

### 16.1 The physics validation suite

`pt validate` runs 490 cases in 69 groups, all passing in this build ([how the physics is checked](validation.md) explains the kinds of evidence and the known gaps). Each case compares the engine with an independent answer:

- a closed form (Fresnel, Airy, Seidel sums, the Strehl ratio of pure defocus);
- a published value (Born & Wolf, Welford, Macleod, Chipman, Moharam);
- a second algorithm inside the engine (for example, anisotropic RCWA against the anisotropic thin-film solver);
- an implementation written separately in the validation code (a characteristic-matrix thin-film code);
- a physical law checked on seeded random inputs (energy conservation, reciprocity, symmetry, scale invariance).

Sweeps compare the closed form at every sample of a fine scan through the special points (Brewster and critical angles, a flat surface, the paraboloid), so a jump or a wrong branch between single test points cannot pass.

Every case states its tolerance and the reason for it.

| Group(s) | Cases | What is checked |
| --- | --- | --- |
| TRC, RAY, AST, GO, FF | 36 | real-ray tracing, first-order data, stop aiming, freeforms |
| MAT, RII, AGF, THM, CRF | 31 | dispersion formulas, catalog and database data, thermal model |
| FRE, ISO, ANI, COR | 40 | Fresnel, isotropic and anisotropic thin films, the coherent/incoherent environment |
| PRT, POL, DEC, DEP, POI, PAU | 49 | PRT calculus, Lu–Chipman decomposition, depolarization, Poincaré sphere |
| BIR, STR, ACT | 20 | crystals, stress birefringence, optical activity |
| GRT, DOE, SLM | 16 | RCWA energy balance, efficiencies against literature, diffractive and phase surfaces |
| ANA, PSF, ZRN, IMG, PCI | 34 | fans, Seidel, PSF, MTF, Strehl, Zernike fits, image simulation, partial coherence |
| GB, POP, FC, PUL, SEN | 18 | Gaussian beams, POP, fiber coupling, pulses, sensors |
| NSC, SPL, SCT, LUM, ILL, COL | 26 | non-sequential power balance, scatter, photometry, illumination design, color |
| OPT, CDS, TOL, COST, ASM, STOP, CF, ZMX, CAD, EYE | 34 | optimizer, coating designer, tolerancing and allocation, shims, STOP, import and export |
| ROB, CLS, PAR, MODE | 27 | robustness at domain edges, literature classics, parallel = serial, auto-mode choice |
| SWP | 23 | continuity sweeps against closed forms: Fresnel (dielectric, internal, metal) and Airy over every angle or wavelength sample, Sellmeier glasses over their full range, conic mirrors through the paraboloid, lens bending through a flat surface, real rays converging onto third-order theory |
| XIM | 8 | thin films against a separately written characteristic-matrix code, through both the isotropic and the anisotropic solver, on 300 random stacks |
| INV | 12 | seeded random checks of energy, passivity, reciprocity, Lu–Chipman uniqueness, rotational symmetry, and scale invariance |
| SYN | 10 | polarization synthesis: element conventions, textbook waveplate settings, Q-H-Q and LCVR Euler universality, geometric phase, Pancharatnam achromat, fold-mirror compensator |
| ABS, GRIN, NAT, NUL, HSG | 14 | bulk absorption against Beer–Lambert, GRIN rod pitch and focal length against the closed forms, nodal aberration fits against the Seidel W222 and W131 and a rigid tilt, null-test departure against the paraboloid closed form with a traced residual, housing stray light against a view factor |

### 16.2 Two-engine conformance

`web/conformance.mjs` sends the same JSON requests to the Rust engine and the JavaScript port and compares every number in the responses. The current run gives 817/817 requests in agreement, with a worst relative deviation of 6.8 × 10⁻⁹. Optimizer outputs are compared at 10⁻⁴ (worst 8.1 × 10⁻⁵), because an iteration-count tie can end one step apart. The app's Verify tab replays 457 of these cases on the user's own device.

### 16.3 What each check guarantees

- **Validation shows the physics is right:** the algorithms reproduce independent results within the stated tolerances.
- **Conformance shows the two engines are the same program:** the shipped app's numbers are the validated engine's numbers.
- **On-device replay shows the user's browser runs it correctly.**
- **PAR-1/2 and the per-item streams show that parallel runs change only speed, never results.**

None of these checks shows that a model fits a particular physical situation. Section 17 lists where the models stop.

## 17. Assumptions and limitations

| Area | Assumption or limitation | Consequence / what to do |
| --- | --- | --- |
| Ray model | Geometrical optics between surfaces; diffraction only in the wave-optics analyses (PSF, MTF, POP, RCWA) | Features near λ in size need POP or RCWA |
| Media | Gradient index as a polynomial in r² and z with the base glass's dispersion; no wavelength-dependent gradient terms | Fit a wavelength-dependent profile at each wavelength as separate prescriptions |
| Absorption | Bulk absorption follows the material's κ; the built-in Sellmeier glasses carry κ = 0 | Load a Zemax catalog or n,k data to get a glass's internal transmittance |
| Temperature | Glass dn/dT (Schott model) and expansion are temperature dependent; the ambient air index is not | Air-spaced designs over large temperature ranges are slightly optimistic |
| Coatings | Locally plane-parallel stacks; thickness may taper across a lens by the stated deposition model; thick substrates incoherent through the environment model | Measure the real taper on a witness part and enter it as the profile |
| Gratings | Blazed, sinusoidal, and slanted profiles are staircases of lamellar slices (isotropic media only); diffractive surfaces use the locally periodic approximation | Raise `slices` until the efficiencies settle; very fast diffractive zones lose accuracy |
| Scatter | BSDF models keep the specular Jones matrix; depolarization is a single fraction per surface, not a full Mueller BSDF | Use a depolarizing surface where a measured Mueller BSDF matters |
| Seidel sums | Coaxial systems only (no tilts or decenters) | Use `nodal_aberrations` (fitted from real-ray wavefronts) for tilted and decentered systems |
| Nodal fit | Third-order field dependence (astigmatism ∝ H², coma ∝ H) fitted over the sampled field; higher-order field terms land in the fit residual | Sample fields inside the region of interest |
| Null test design | Rotationally symmetric concave mirrors; one on-axis CGH in double pass with an ideal first-order phase | Add CGH substrate errors, alignment zones, and fabrication error separately |
| Housing stray light | Housing parts are revolved meshes with Lambertian scatter of one reflectance; no threads, vane edges, or measured BRDFs | Enter vanes as extra non-sequential parts |
| POP | Coaxial systems; scalar field with normal-incidence coating transmittance; far-zone stationary-phase error \~1/(k\|s\|) | Watch `far_zone_error_est`; raise `near` for fast beams |
| Gaussian beams | ABCD from rays next to the central ray (paraxial about it) | Strongly aberrated beams need POP |
| Image simulation | Isoplanatic over the patch (one MPSF), or a bilinear field blend of a grid of MPSFs | Use a finer field grid when the PSF changes quickly |
| Partial coherence | One-dimensional objects, scalar pupil | Use image\_sim for 2D polarized imaging (coherent per point) |
| Stress birefringence | Uniform or the stated stress model; slow axis fixed per element | Use FEA STOP cases for detailed stress maps |
| Tolerancing | RSS assumes independent, small, linear changes; Monte Carlo has no such assumption | Trust the Monte Carlo for yield; RSS for ranking |
| Cost model | Reciprocal cost law with generic commercial tolerances | Replace c₀, t₀, and limits with your vendor's numbers |
| Stock lenses | Generic formula-built catalog, not any vendor's data | Import vendor Zemax files as a user catalog before ordering |
| Optimizer | Local methods (damped least squares, trust region, Nelder–Mead) use finite-difference Jacobians for lenses (coatings: exact derivatives); the global searches (multi-start, differential evolution, gorilla troops, particle swarm, CMA-ES, basin hopping, simulated annealing, glass substitution) are stochastic, not exhaustive | Run several seeds; inspect the starts list |
| Engines | The browser runs the JavaScript port or the WebAssembly build of the Rust engine; both are checked against the native engine | Numbers agree to \~10⁻⁸ relative |
| Polarization synthesis | Ideal elements: pure retarders and rotators (no diattenuation, no depolarization, no reflections between plates); zero-order or order-m plates scale as 1/λ unless a crystal Δn(λ) is given; rotators achromatic; compensate uses the chief ray only | Check the chosen stack in the full system (Poincaré sphere, Jones pupil) with real plate models; the pupil residual shows what one uniform compensator cannot remove |

## 18. References

1. M. Born & E. Wolf, *Principles of Optics*, 7th ed., Cambridge University Press (1999): Fresnel equations, crystal optics, diffraction.
2. R. A. Chipman, W. S. T. Lam & G. Young, *Polarized Light and Optical Systems*, CRC Press (2018): PRT matrices, Q-matrix, Jones pupil, ARM, MPSF, OTM, Pauli–Zernike.
3. G. Yun, K. Crabtree & R. A. Chipman, "Three-dimensional polarization ray-tracing calculus I & II," Appl. Opt. 50, 2855 and 2866 (2011).
4. J. P. McGuire & R. A. Chipman, "Polarization aberrations. 1 & 2," Appl. Opt. 33, 5080 and 5101 (1994).
5. S.-Y. Lu & R. A. Chipman, "Interpretation of Mueller matrices based on polar decomposition," J. Opt. Soc. Am. A 13, 1106 (1996).
6. H. A. Macleod, *Thin-Film Optical Filters*, 4th ed., CRC Press (2010): characteristic matrices, admittance.
7. M. Mansuripur, "Analysis of multilayer thin-film structures containing magneto-optic and anisotropic media at oblique incidence using 2×2 matrices," J. Appl. Phys. 67, 6466 (1990); and the 4×4 formulation used for anisotropic stacks.
8. M. G. Moharam, E. B. Grann, D. A. Pommet & T. K. Gaylord, "Formulation for stable and efficient implementation of the rigorous coupled-wave analysis of binary gratings," J. Opt. Soc. Am. A 12, 1068 (1995).
9. L. Li, "Use of Fourier series in the analysis of discontinuous periodic structures," J. Opt. Soc. Am. A 13, 1870 (1996).
10. W. T. Welford, *Aberrations of Optical Systems*, Adam Hilger (1986): Seidel sums, chs. 7–8.
11. G. W. Forbes, "Shape specification for axially symmetric optical surfaces" (Q-con), Opt. Express 15, 5218 (2007).
12. J. J. Gil & E. Bernabeu, "Depolarization and polarization indices of an optical system," Opt. Acta 33, 185 (1986).
13. Z. Bor, "Distortion of femtosecond laser pulses in lenses and lens systems," J. Mod. Opt. 35, 1907 (1988).
14. H. H. Hopkins, "On the diffraction theory of optical images," Proc. R. Soc. A 217, 408 (1953).
15. C. S. McCamy, "Correlated color temperature as an explicit function of chromaticity coordinates," Color Res. Appl. 17, 142 (1992).
16. CIE 015:2018, *Colorimetry*; IEC 61966-2-1 (sRGB); IES LM-63-2002; EULUMDAT.
17. M. N. Polyanskiy, refractiveindex.info database (dispersion formulas 1–9), Sci. Data 11, 94 (2024).
18. Schott AG, *TIE-19: Temperature coefficient of the refractive index* (2016).
19. A. E. Siegman, *Lasers*, University Science Books (1986): q-parameter, ABCD, M².
20. J. W. Goodman, *Introduction to Fourier Optics*, 3rd ed. (2005): angular spectrum, Fraunhofer and Fresnel transforms.
21. W. H. Press et al., *Numerical Recipes*, 3rd ed. (2007): Bessel J₁, QR and LU routines.
22. K. Levenberg (1944) and D. W. Marquardt, "An algorithm for least-squares estimation of nonlinear parameters," SIAM J. Appl. Math. 11, 431 (1963).
23. J. E. Harvey, "Light-scattering characteristics of optical surfaces," PhD thesis, University of Arizona (1976): Harvey BSDF.
24. Y. Hida, X. S. Li & D. H. Bailey, "Algorithms for quad-double precision floating point arithmetic," Proc. 15th IEEE Symposium on Computer Arithmetic, 155 (2001): quad-word renormalization, addition, multiplication, division.
25. T. J. Dekker, "A floating-point technique for extending the available precision," Numer. Math. 18, 224 (1971): split and exact product.
26. A. Thall, "Extended-precision floating-point numbers for GPU computation," ACM SIGGRAPH Research Posters (2006): double-float arithmetic on GPUs.
