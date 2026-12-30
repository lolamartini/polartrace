# Roadmap

What is planned next. Everything in [agent-spec.md](agent-spec.md) works today;
this page lists only what does not yet.

## CAD
* **STEP and IGES import** through a B-rep kernel, with exact NURBS ray
  intersection. Today an STL mesh can be read as a lens surface.
* **Housing features in stray light.** The barrel, spacers, and retainers are
  traced as black walls; threads, knife-edge baffles, and measured paint BRDFs
  are not modeled yet.
* **Chamfers on curved and tilted parts.** Edge chamfers are cut on round
  coaxial lenses (in the app) and on flat-faced prisms; tilted, decentered and
  freeform parts are written without them, with a warning.

## Zemax interchange
* Read multi-configuration data (`MNUM` and its operands); today the base
  configuration is imported and the others are reported.
* Read ideal, table, and encoded coatings from a coating file; today the
  importer skips them with a warning.
* Write biconic, Q-type, and high-order surfaces in their own Zemax types;
  today they are fitted to EVENASPH or XPOLYNOM, with the deviation reported.
* Write mesh surfaces, crystals (calcite polarizers), polarization elements and
  non-sequential components, which the exporter reports as not written.
* Check the files in OpticStudio itself; today they are read back by Polartrace.
* Read merit functions.

## Performance
* Extend the GPU batch tracer (`trace_batch`) to the polarization through RCWA
  gratings, to anisotropic coatings, and to crystals.
* The workbench's own analyses on the browser GPU. Today WebGPU
  drives the Fast trace tab and scripts (`pt.gpu`), in single precision.
* Larger non-sequential Monte Carlo runs in the browser; today one run is
  limited to 2 million rays.
