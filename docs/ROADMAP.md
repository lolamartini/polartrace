# Roadmap

What is planned next. Everything in [agent-spec.md](agent-spec.md) works today;
this page lists only what does not yet.

## CAD
* **STEP and IGES import** through a B-rep kernel, with exact NURBS ray
  intersection. Today an STL mesh can be read as a lens surface.
* **Stray light from the mechanics.** The housing (barrel, spacers, retainers)
  is drawn and exported but not traced; tracing it with scatter models would
  cover light that bounces off the barrel walls.

## Zemax interchange
* Read multi-configuration data (`MNUM` and its operands); today the base
  configuration is imported and the others are reported.
* Read ideal, table and encoded coatings from a coating file; today the
  importer skips them with a warning.
* Write biconic, Q-type and mesh surfaces, and non-sequential components, which
  the exporter reports as not written.
* Read merit functions.

## Performance
* A lean tracing mode that skips the per-surface polarization record, and SIMD
  or GPU tracing, for very large ray counts.
