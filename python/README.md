# polartrace-studio (Python)

A Python interface to the Polartrace polarization ray tracer. The Rust
engine is linked into Python (`polartrace._native`, built with pyo3 from
`crates/pt-py`), so requests go straight to the engine with no process and the
GIL released while it runs; without the native module the package starts the
`pt api` executable once and exchanges one JSON line per request. Either way
every analysis of the engine — tracing, first-order data, spot diagrams, Jones
pupils, Mueller PSFs, image simulation, ghosts, gratings, coatings, the
optimizers and tolerancing — is available from scripts and notebooks, at the
engine's native speed. No dependencies; NumPy is optional (`polartrace.arrays`).

## Install

From a clone of the repository (the build needs a Rust toolchain; pip fetches maturin itself):

```bash
pip install ./python             # or `pip install -e python` to work on the package
```

The distribution is named **`polartrace-studio`**, after [polartrace.studio](https://polartrace.studio), and is
imported as `polartrace`. It is not on PyPI yet. The package called `polartrace` on PyPI is unrelated software,
so `pip install polartrace` does not install this.

`pt.Engine()` uses the native module; `pt.Engine(backend="process")` (or
`binary=...`) uses the executable instead, which `cargo build --release` puts in
`target/release/pt`. `eng.backend` says which is in use. The executable is
looked for in this order: `Engine(binary=...)`, `$POLARTRACE_PT`,
`polartrace/bin/pt` (copy the binary there to make a self-contained wheel),
the repository's `target/release/pt`, then `pt` on `$PATH`.

## Use

```python
import polartrace as pt

lens = pt.prescription([
    pt.row(61.47, 6.0, pt.catalog("N-BK7"), 12.7),
    pt.row(-44.64, 2.5, pt.catalog("N-SF11"), 12.7),
    pt.row(-129.94, 95.0, pt.AIR, 12.7),
    pt.row(None, 0.0, pt.AIR)], name="achromat", stop=0)

with pt.Engine() as eng:
    print(eng.first_order(prescription=lens, wl=0.5876)["efl"])          # 118.745 mm
    spots = eng.spots(prescription=lens, wl=0.5876, source=pt.collimated(10, fields=[(0, 0), (0, 2)]))
    # many requests at once (pipelined, answers in order)
    efl = [r["efl"] for r in eng.call_many(
        {"cmd": "first_order", "prescription": lens, "wl": w} for w in (0.4861, 0.5876, 0.6563))]
```

* Materials `{"RiiDb": {"page": "main/SiO2/Malitson"}}` from the
  embedded refractiveindex.info database (`eng.rii_catalog(query=...)`,
  `eng.rii_page(page=...)`), `eng.design_start(kind="achromat", efl=100, fno=5)`
  and `eng.design_review(...)`; every request accepts `parallel="auto"|"on"|"off"`
  and `threads=n` (CPU threads in the native engine; results are identical in
  every mode).
* `eng.pulse(...)` (GDD, TOD, pulse-front delay, focal pulse),
  `eng.partial_coherence(...)`, `eng.sensor(...)` (noise and polarization
  camera), `eng.fit_deformation(...)` and `eng.stop_analysis(...)`,
  `eng.tolerance_cost(...)`, `eng.stock_catalog()` and `eng.stock_match(...)`;
  the validation suite gains robustness and literature (classics) groups.
* `eng.colour(...)` and `eng.coating_colour(...)` (CIE color of
  spectra and coatings), `eng.eye_rows(...)` and `eng.eyebox(...)` (Navarro
  schematic eye and eye-box analysis), `eng.parse_ies(...)` /
  `eng.parse_ldt(...)` / `eng.parse_rays(...)` with `luminaire` and `rays`
  sources in `nsc_trace`, a `phase` profile on gratings (diffractive lenses,
  metasurfaces) and `eng.illum_design(...)` (freeform lens or reflector for a
  target irradiance).
* `pt.report(eng, request, "report.html")` (printable HTML design
  report), `eng.nsc_trace(...)` (non-sequential Monte Carlo with sources and
  detectors), `eng.pop(...)` (physical optics propagation),
  `eng.coating_field(...)` (standing-wave E-field and laser damage),
  `environment` in `coating_scan`, and custom operands in
  `operands={"custom": [...]}` for `optimize`; see
  `examples/stray_light_and_report.py`.
* `eng.gaussian_beam(...)`, `eng.fiber_coupling(...)`,
  `eng.global_optimize(...)`, `eng.drawing(...)` (SVG in `["svg"]`) and
  `eng.cad_export(format="step" | "stl" | "stl_binary" | "3mf" | "obj", ...)` and
  `eng.export_zmx(...)`; save either with `polartrace.write_file(result, path)` (a Zemax export also writes its coating file beside it, under the name the .zmx refers to)
  (text in `["text"]`, binary formats base64 in `["data"]`); see
  `examples/fibre_and_cad.py`.
* Every engine command is a method: `eng.<cmd>(**fields)` sends
  `{"cmd": "<cmd>", **fields}`. A field whose name is a Python keyword (`from`)
  goes in a dict passed first: `eng.coating_scan({"from": 0.4, "to": 0.7}, coating=c, ...)`.
* Errors from the engine raise `polartrace.PolartraceError`; the process keeps running.
* Builders return the engine's own JSON as dicts: `constant`, `catalog`,
  `sellmeier`, `cauchy`, `layer`, `repeat`, `coating`, `row`, `prescription`,
  `collimated`, `point_source`, `linear`, `circular`. Any other engine field
  can be added as a keyword (`pt.row(..., stress={...}, grating={...})`) or by
  editing the dicts.
* Designs from the browser workbench: **File → Export for Python/CLI** saves a
  `.request.json`; `pt.load_request(path)` gives a dict with `prescription`,
  `wl`, `wavelengths`, `source`, and `polarization` for any command:
  `eng.pupil_decompose(**pt.load_request("lens.request.json"), n=21)`.
* `polartrace.arrays` (NumPy): `image(result)` → 2-D image and extent of an
  `image_sim` result, `stokes_images`, `mueller_psf(result)` → (4, 4, n, n),
  `jones(z)` → complex arrays, `read_rays(path)` → the rays of a `.ptrays`
  file as a memory-mapped structured array.
* Many rays (over a billion a second on a laptop's RTX 5070): `eng.trace_batch(..., mode="plaid")` returns fates, spots and an
  optional image grid for 10⁸–10¹⁰ rays without keeping one; `output="file"`
  writes every ray to disk. See `docs/large-traces.md`.

The request and response fields of each command are described in the
repository README and in the doc comments of `crates/pt-api/src`.

## For AI agents

`polartrace.agent` adds what an agent needs on top of the engine: designs held by name, checked edits
with undo, optimizer results written back, requirements stored with each design, compact answers and
the reference served a section at a time. Use it from Python (`from polartrace.agent import Workspace`)
or as an MCP server for Claude Code, Claude Desktop, and other agents:

```bash
python -m polartrace.mcp --root designs      # or: polartrace-mcp --root designs
```

Set-up and the tool list: [docs/agents/README.md](../docs/agents/README.md).

## Examples

* `examples/overcoat_sweep.py` — retardance of an overcoated silver fold
  mirror against overcoat thickness (parameter sweep, matplotlib plot).
* `examples/image_contrast.py` — polarized image simulation: bar-target
  contrast through an aluminum Cassegrain with and without crossed
  polarizers, and the cross-polarized image of a Siemens star.
* `examples/tolerance_mc.py` — Monte Carlo of a coated achromat on RMS
  retardance with stress-birefringence and coating-thickness tolerances.
* `examples/stray_light_and_report.py` — ghost light on a detector behind a
  window (non-sequential Monte Carlo), focus held by a custom operand, the
  field inside a laser mirror with its damage threshold, and a design report.

## Tests

```bash
python -m pytest python/tests
```
