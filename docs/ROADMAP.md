# Roadmap

## Done in milestone 1
Engine core, Macleod and Mansuripur thin-film solvers, sequential tracer with
full per-surface polarization record, STL mesh import, RefractiveIndex.info
loader, CLI, validation report.

## Milestone 2 — geometry and UI shell
* STEP import through a B-rep kernel (candidates: `truck`, OpenCascade bindings);
  exact NURBS ray intersection; tessellated fallback already works via STL.
* Desktop UI (candidate: `egui`/`wgpu`): lens data editor, 3-D layout with ray
  paths, coating editor with live R/T plots, per-ray inspector showing every
  tracked quantity at each surface.
* Lean tracing mode (skip Mueller/record allocation) for bulk ray counts; SIMD/GPU.

## Milestone 3 — non-sequential and anisotropic bulk
* Ray splitting at every interface with per-branch PRT; ghost enumeration.
* Uniaxial/biaxial bulk media (double refraction, e-ray walk-off), stress birefringence.
* Scatter models (the "non-scattering mode" switch already implied by the design).

## Milestone 4 — design tools
* Wavefront/OPD including coating phase, PSF/MTF, polarization aberration fits.
* Optimization and tolerancing; Zemax `.zmx`/`.agf` import.
* Python bindings.
