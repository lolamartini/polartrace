# Roadmap

What is planned next. Everything in [agent-spec.md](agent-spec.md) works today;
this page lists only what does not yet.

## CAD
* **Exact STEP for every part.** STEP solids cover round lenses and mirrors on
  one axis. Tilted or decentred parts, prisms, cubes and freeform surfaces are
  exported as meshes (STL, 3MF, OBJ) for now; the goal is exact B-spline faces
  for them too.
* **STEP and IGES import** through a B-rep kernel, with exact NURBS ray
  intersection. Today an STL mesh can be read as a lens surface.
* **Stray light from the mechanics.** The housing (barrel, spacers, retainers)
  is drawn and exported but not traced; tracing it with scatter models would
  cover light that bounces off the barrel walls.

## Zemax interchange
* Read multi-configuration data (`MNUM` and its operands); today the base
  configuration is imported and the others are reported.
* Read and write coating definitions (`COATING.DAT`). Coatings are written by
  name, and read by name against the request's `coatings`.
* Write biconic, Q-type and mesh surfaces, and non-sequential components, which
  the exporter reports as not written.
* Read merit functions.

## Performance
* A lean tracing mode that skips the per-surface polarization record, and SIMD
  or GPU tracing, for very large ray counts.
