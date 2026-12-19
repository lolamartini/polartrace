# Roadmap

What is planned next. Everything in [agent-spec.md](agent-spec.md) works today;
this page lists only what does not yet.

## CAD
* **STEP and IGES import** through a B-rep kernel, with exact NURBS ray
  intersection. Today an STL mesh can be read as a lens surface.
* **Housing features in stray light.** The barrel, spacers and retainers are
  traced as black walls; threads, knife-edge baffles and measured paint BRDFs
  are not modelled yet.
* **Chamfers on curved and tilted parts.** Edge chamfers are cut on round
  coaxial lenses (in the app) and on flat-faced prisms; tilted, decentred and
  freeform parts are written without them, with a warning.

## Zemax interchange
* Read multi-configuration data (`MNUM` and its operands); today the base
  configuration is imported and the others are reported.
* Read ideal, table and encoded coatings from a coating file; today the
  importer skips them with a warning.
* Write biconic, Q-type and high-order surfaces in their own Zemax types;
  today they are fitted to EVENASPH or XPOLYNOM, with the deviation reported.
* Write mesh surfaces, crystals (calcite polarizers), polarization elements and
  non-sequential components, which the exporter reports as not written.
* Check the files in OpticStudio itself; today they are read back by Polartrace.
* Read merit functions.

## Performance
* Extend the GPU batch tracer (`trace_batch`) to meshes and gradient-index
  media, to the polarization through gratings, and to anisotropic and tapered
  coatings.
* Run MTF and PSF ray fans through the batch tracer, so they can use the GPU
  and the extended precisions (spots, the optimiser and tolerancing already can).
* GPU tracing in the browser workbench (WebGPU). The Monte Carlo tracer
  already samples one scatter direction per hit; a run is limited to 2 million
  rays.
