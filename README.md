# Polartrace

A Rust engine for 3-D polarization ray tracing: every ray carries its position,
propagation vector and wavelength, and every surface interaction records the
polarization ray tracing (PRT) matrix, Jones and Mueller matrices and their
cumulative products.

It comes with a browser workbench (`web/`, built to one offline HTML file), a command-line tool, a Python
package (`python/`) and a physics validation suite.

![The workbench: a Cooke triplet traced at three field angles](site/img/layout.webp)

**Over a billion rays a second.** In plaid mode the graphics card makes the rays, traces them, and adds them
up, and only the totals come back: ten billion rays through a Cooke triplet in 9.1 s, start to finish, on a
laptop's GeForce RTX 5070 (geometry only, single precision). The Fast trace tab runs it in the browser through WebGPU.
[How it works, how it was measured and its limits](docs/large-traces.md).

**Try it** at [polartrace.studio](https://polartrace.studio): it runs in the browser, with nothing to install.

**AI agents** can drive the engine through an MCP server (`python -m polartrace.mcp`): give an agent a
lens-design brief and it designs, optimizes, tolerances, and reports, with no need to read this
repository. Set-up and tools: [docs/agents/README.md](docs/agents/README.md). Agents working *on* the
code: [AGENTS.md](AGENTS.md).

## Quick start

```sh
cargo test --release                 # engine tests; `pt validate` runs the physics validation suite (490 cases; see docs/validation.md)
cargo run --release --bin pt -- validate --out report.html
cargo run --release --example pancake
cargo run --release --bin pt -- coating examples/reflective_polarizer.json --wl 0.55 --aoi 20 --n-in 1.57 --n-out 1.57
cargo run --release --bin pt -- trace examples/singlet.json --ray 0,5,-10,0,0,1 --wl 0.5876
```

From Python (see `python/README.md`):

```sh
pip install -e python && python python/examples/image_contrast.py
```

The Python distribution is called `polartrace-studio` and is imported as `polartrace`. It is installed from this
repository; the package named `polartrace` on PyPI is unrelated software.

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
  ray traveling along the surface's local +z). Back-side hits reverse the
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

The whole refractiveindex.info database (catalog-nk.yml: 3 576 pages,
CC0) is embedded in both engines: a material `{"RiiDb": {"page": "main/SiO2/Malitson"}}`
needs no files (technical reference, section 2.4). Single YAML files can still be read:

```rust
use pt_core::material::{Catalog, Material};
let sio2 = Material::from_rii_file("database/data/main/SiO2/nk/Malitson.yml")?;
let mut cat = Catalog::new();
cat.load_rii_dir("database/data")?;          // whole database, keyed by relative path
```

## Workbench UI (browser, tablet-friendly)

`web/dist/index.html` is a single self-contained file: open it in Chrome on an
Android tablet (or any desktop browser). Tabs: Lens (3-D layout, surface
editor, per-ray inspector), Spots, Fast trace (millions to billions of rays on the graphics card, totals, and an image map only), Rays (ray data table and CSV), Analysis, Optimize, Tolerance, Coatings, Gratings (stack editor with R/T plots),
Polarization (pupil maps, spot diagram), Materials, Verify.

```sh
python3 web/build.py            # assemble web/dist/index.html
node web/conformance.mjs        # JS engine vs Rust engine (needs target/release/pt)
```

The UI talks to the engine through one JSON API (`crates/pt-api`, also
available as `pt api` on the command line). Two interchangeable back ends:

* **JavaScript port** (`web/engine.js`) — what the shipped file uses. It is
  checked against the Rust engine by `web/conformance.mjs` (817 requests, worst
  relative deviation ~7e-9; optimizer runs compared at 1e-4), and the app's Verify tab replays 490 of those
  cases on the device.
* **WebAssembly engine** — the Rust code itself, compiled for the browser. The
  shipped file leaves it out to stay small (14 MB instead of 27 MB); to build it:

  ```sh
  rustup target add wasm32-unknown-unknown
  cargo build --release -p pt-api --target wasm32-unknown-unknown
  cp target/wasm32-unknown-unknown/release/pt_api.wasm web/
  python3 web/build.py          # embeds the wasm; the app then reports "Rust (WebAssembly)"
  ```
  With it, the Verify tab runs the same cases on the Rust engine. Plain WebAssembly
  has no threads or clock, so runs are serial and timings read 0 ms. CI builds this
  target and checks that it answers.

## Documentation

* On the website: [tutorials](https://polartrace.studio/docs/), [technical reference](https://polartrace.studio/docs/technical-reference/) and [validation](https://polartrace.studio/docs/validation/), built from the files below.
* [Workflow tutorials](docs/tutorials/README.md): ten step-by-step jobs, from a specification to a released design, and the release checklist.
* [Technical reference](docs/technical-reference.md): every algorithm and assumption, with formulas, validation cases, and references.
* [Large traces](docs/large-traces.md): plaid mode for 10⁸–10¹⁰ rays, what the limits are, how memory is kept safe, and the binary ray file.
* [Agent spec](docs/agent-spec.md): the request format and every command, compactly.
* [Polartrace for AI agents](docs/agents/README.md): the MCP server, the Python workspace, and the [lens-design playbook](docs/agents/lens-design-playbook.md).
* [Python package](python/README.md).

## Website

`site/` holds the polartrace.studio website; see [site/README.md](site/README.md).

## License

Copyright (c) 2026 Lola Rosa Martinez.

Polartrace is licensed under either of

* the Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE)), or
* the MIT license ([LICENSE-MIT](LICENSE-MIT)),

at your option. Both allow commercial and research use, modification, and redistribution.

Unless you explicitly state otherwise, any contribution you intentionally submit for inclusion in
this work, as defined in the Apache-2.0 license, is dual licensed as above, without any additional
terms or conditions.

Bundled third-party material keeps its own license: the embedded refractiveindex.info material
database is CC0 1.0 (public domain), and the IBM Plex fonts in `web/fonts/` are under the SIL Open
Font License 1.1 ([web/fonts/OFL-IBM-Plex.txt](web/fonts/OFL-IBM-Plex.txt)).
